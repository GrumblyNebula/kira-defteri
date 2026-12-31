"""Herkese açık verileri toplar:
  veri/enflasyon.json  enflasyon, ülke geneli ev fiyatı, IMF tahmini
  veri/piyasa.json     TCMB kira ve konut fiyat endeksleri (bütün bölgeler), TL mevduat faizi, ülke geneli kira endeksi
  veri/kira-sa.json    Güney Avustralya kira raporu (bütün suburb'lar)
  veri/ev-sa.json      Adelaide ev satış fiyatları (bütün suburb'lar)
  veri/zillow/334.json Zillow ev değeri ve kira endeksi (ABD'nin bütün ZIP'leri, ilk üç rakama göre dosyalara bölünür)
Merkez Bankası verisi için depoda EVDS_API_KEY adlı GitHub Secret gerekir; yoksa o bölüm atlanır. Anahtar hiçbir yere yazılmaz.
Yalnız Python'un kendi kütüphanesi kullanılır. Bir kaynak gelmezse eski verisi kalır ve durumu "ok: false" yazılır."""
import csv
import datetime as dt
import io
import json
import os
import pathlib
import re
import ssl
import struct
import time
import urllib.error
import urllib.parse
import urllib.request

OUT = pathlib.Path(__file__).resolve().parent.parent / 'veri' / 'enflasyon.json'
AY = ['ocak', 'şubat', 'mart', 'nisan', 'mayıs', 'haziran', 'temmuz', 'ağustos', 'eylül', 'ekim', 'kasım', 'aralık']


def get(url, extra=None):
    req = urllib.request.Request(url, headers={'User-Agent': 'mulk-defteri-veri/1.0 (+github actions)', 'Accept': '*/*', 'Accept-Language': 'tr', **(extra or {})})
    with urllib.request.urlopen(req, timeout=40) as r:
        return r.read().decode('utf-8', 'replace')


def patient_get():
    """Çok parçalı kaynaklar için: "yavaş ol" (429) ya da geçici sunucu hatasında bekleyip yeniden dener; toplam bekleme en çok 8 dakika"""
    left = [480]

    def fetch(url):
        for n in range(8):
            try:
                return get(url)
            except urllib.error.HTTPError as e:
                if e.code not in (429, 500, 502, 503, 504):
                    raise
                asked = str((e.headers or {}).get('Retry-After') or '')
                wait = min(int(asked) + 1 if asked.isdigit() else 15 * 2**n, 300)
                if n == 7 or wait > left[0]:
                    raise
                left[0] -= wait
                print(f'  {e.code}: {wait} sn bekleniyor')
                time.sleep(wait)

    return fetch


def idx(k):
    return int(k[:4]) * 12 + int(k[5:7]) - 1


def key(i):
    return f'{i // 12}-{i % 12 + 1:02d}'


def ok_pct(v):
    return isinstance(v, (int, float)) and -50 < v < 100


# ---------- Ayrıştırıcılar (ağdan bağımsız, sınanabilir) ----------
def parse_feed(text):
    """github.com/mertbakir/inflation-data: endeks düzeyleri → aylık değişim"""
    ids = {'tuik-cpi': ('tuik', '2005-02'), 'enag-cpi': ('enag', '2020-01'), 'ito-istanbul-cpi': ('ito', '2024-02'), 'us-cpi': ('bls', '2005-02')}
    out = {}
    for s in json.loads(text)['series']:
        if s.get('id') not in ids:
            continue
        name, first = ids[s['id']]
        filled = {int(i) for i, u in (s.get('observation_sources') or {}).items() if 'tuik' in u.lower()} if name != 'tuik' else set()
        v = [None if x is None else float(x) for x in s['values']]
        start, months, prev = idx(s['start_month']), {}, None
        for i, x in enumerate(v):
            if x is None:
                continue
            if prev is not None:
                j, y = prev
                r = ((x / y) ** (1 / (i - j)) - 1) * 100
                for g in range(j + 1, i + 1):
                    k = key(start + g)
                    if k >= first and g not in filled and ok_pct(r):
                        months[k] = round(r, 2)
            prev = (i, x)
        if months:
            out[name] = {'months': dict(sorted(months.items()))}
    if not {'tuik', 'enag'} <= set(out):
        raise ValueError('biçim değişmiş')
    return out


def parse_tcmb(html):
    """TCMB "Tüketici Fiyatları" tablosu: Ay-Yıl | yıllık | aylık"""
    text = re.sub(r'<[^>]+>', ' ', html).replace('&nbsp;', ' ')
    text = re.sub(r'\s+', ' ', text)
    months = {}
    for m, y, _yearly, monthly in re.findall(r'\b(0[1-9]|1[0-2])-(20\d{2})\s*\|?\s*(-?\d+[.,]\d+)\s*\|?\s*(-?\d+[.,]\d+)', text):
        v = float(monthly.replace(',', '.'))
        if ok_pct(v):
            months[f'{y}-{m}'] = v
    if len(months) < 100:
        raise ValueError(f'tablo bulunamadı ({len(months)} satır)')
    return {'months': dict(sorted(months.items()))}


def parse_webtufe(html, today):
    """webtufe.com sayfa başlığı. Ayın rakamı 24'ünde kesinleşir; öncesinde alınmaz"""
    m = re.search(r'([A-Za-zÇĞİÖŞÜçğıöşü]+)\s+(20\d{2})[^%]{0,40}yıllık(?:\s+enflasyon)?\s*%\s*(-?\d+[.,]\d+)[^%]{0,40}aylık(?:\s+enflasyon)?\s*%\s*(-?\d+[.,]\d+)', html)
    if not m:
        raise ValueError('başlık okunamadı')
    name = m.group(1).replace('İ', 'i').replace('I', 'ı').lower()
    if name not in AY:
        raise ValueError('ay okunamadı')
    k = f'{m.group(2)}-{AY.index(name) + 1:02d}'
    if k == today.strftime('%Y-%m') and today.day < 25:
        return {}
    return {k: float(m.group(4).replace(',', '.'))}


def parse_fred(text):
    """FRED csv (BIS üç aylık ev fiyatı endeksi)"""
    rows = [(r[0][:7], float(r[1])) for r in csv.reader(io.StringIO(text)) if len(r) > 1 and re.match(r'\d{4}-\d{2}', r[0]) and re.match(r'^\d', r[1])]
    rows = [r for r in rows if r[0] >= '2010-01']
    if len(rows) < 40 or any(idx(b[0]) - idx(a[0]) != 3 for a, b in zip(rows, rows[1:])):
        raise ValueError('seri eksik')
    return {'start': rows[0][0], 'v': [r[1] for r in rows]}


def parse_imf(text, year):
    v = json.loads(text)['values']['PCPIPCH']
    out = {}
    for code, c in {'TUR': 'TR', 'USA': 'US', 'AUS': 'AU'}.items():
        t = {y: round(float(x), 2) for y, x in v[code].items() if int(y) >= year and x is not None}
        if t:
            out[c] = t
    if len(out) != 3:
        raise ValueError('ülke eksik')
    return out


def parse_monthly(text, minimum=40):
    """FRED csv → {'YYYY-MM': değer}, 2010'dan beri"""
    out = {r[0][:7]: float(r[1]) for r in csv.reader(io.StringIO(text)) if len(r) > 1 and re.match(r'\d{4}-\d{2}', r[0]) and re.match(r'^\d', r[1])}
    out = {k: v for k, v in out.items() if k >= '2010-01' and v > 0}
    if len(out) < minimum:
        raise ValueError(f'seri eksik ({len(out)} satır)')
    return out


# ---------- KKTC İstatistik Kurumu ----------
KKTC = 'https://istatistik.gov.ct.tr'
KKTC_PAGE = KKTC + '/TEMEL-İSTATİSTİKLER/TÜKETİCİ-FİYAT-ENDEKSİ/Tablolar-MS-EXCEL'


def xls_stream(raw):
    """Eski .xls dosyası (OLE2 kabı) içinden çalışma kitabı akışı. Paket kurulmasın diye elle okunur"""
    if raw[:8] != b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1':
        raise ValueError('xls dosyası değil')
    size = 1 << struct.unpack_from('<H', raw, 30)[0]
    nfat, first_dir = struct.unpack_from('<I', raw, 44)[0], struct.unpack_from('<I', raw, 48)[0]
    if nfat > 109 or size not in (512, 4096):
        raise ValueError('xls yapısı beklenenden farklı')
    sector = lambda n: raw[size * (n + 1) : size * (n + 2)]
    fat = [x for n in struct.unpack_from(f'<{nfat}I', raw, 76) for x in struct.unpack(f'<{size // 4}I', sector(n))]

    def chain(n):
        out, seen = [], set()
        while n < 0xFFFFFFFA:
            if n in seen or n >= len(fat):
                raise ValueError('xls bozuk')
            seen.add(n)
            out.append(sector(n))
            n = fat[n]
        return b''.join(out)

    folder = chain(first_dir)
    for i in range(0, len(folder), 128):
        e = folder[i : i + 128]
        name = e[: max(0, struct.unpack_from('<H', e, 64)[0] - 2)].decode('utf-16-le', 'replace')
        if name in ('Workbook', 'Book'):
            return chain(struct.unpack_from('<I', e, 116)[0])[: struct.unpack_from('<I', e, 120)[0]]
    raise ValueError('xls içinde çalışma kitabı yok')


def xls_numbers(raw):
    """{sayfa adı: {(satır, sütun): sayı}}; yalnız sayı hücreleri (BIFF8)"""
    s, sheets, out = xls_stream(raw), [], {}

    def records(at):
        while at + 4 <= len(s):
            kind, n = struct.unpack_from('<HH', s, at)
            yield kind, s[at + 4 : at + 4 + n]
            if kind == 0x0A:  # EOF
                return
            at += 4 + n

    def rk(v):
        x = float(struct.unpack('<i', struct.pack('<I', v))[0] >> 2) if v & 2 else struct.unpack('<d', struct.pack('<Q', (v & 0xFFFFFFFC) << 32))[0]
        return x / 100 if v & 1 else x

    for kind, d in records(0):
        if kind == 0x85:  # BOUNDSHEET
            sheets.append((struct.unpack_from('<I', d)[0], d[8:].decode('utf-16-le' if d[7] & 1 else 'latin-1', 'replace')))
    for at, name in sheets:
        cells = out[name.strip()] = {}
        for kind, d in records(at):
            if kind == 0x203:  # NUMBER
                r, c, _, v = struct.unpack_from('<HHHd', d)
                cells[r, c] = v
            elif kind == 0x27E:  # RK
                r, c, _, v = struct.unpack_from('<HHHI', d)
                cells[r, c] = rk(v)
            elif kind == 0xBD:  # MULRK
                r, c = struct.unpack_from('<HH', d)
                for i in range((len(d) - 6) // 6):
                    cells[r, c + i] = rk(struct.unpack_from('<I', d, 6 + 6 * i)[0])
            elif kind == 0x06 and d[12:14] != b'\xff\xff':  # FORMULA, sayı sonucu
                r, c, _, v = struct.unpack_from('<HHHd', d)
                cells[r, c] = v
    return out


def parse_kktc(raw):
    """TÜFE arşivi: "Bir önceki aya göre" sayfası → aylık değişim. Yıllık sayfayla sağlaması yapılır"""

    def table(cells):
        for r in sorted({r for r, _ in cells}):
            years = {c: int(v) for (q, c), v in cells.items() if q == r and v == int(v) and 1970 < v < 2100}
            if len(years) >= 20:
                return {f'{y}-{m + 1:02d}': cells[r + 1 + m, c] for c, y in years.items() for m in range(12) if (r + 1 + m, c) in cells}
        raise ValueError('KKTC tablosu bulunamadı')

    pages = {k.lower().replace('i̇', 'i'): v for k, v in xls_numbers(raw).items()}
    pick = lambda start: table(next((v for k, v in pages.items() if k.startswith(start)), {}))
    monthly, yearly = pick('bir önceki aya'), pick('bir önceki yılın aynı')
    last = max(monthly)
    chain = 1
    for i in range(12):
        chain *= 1 + monthly.get(key(idx(last) - i), 999) / 100
    if abs((chain - 1) * 100 - yearly.get(last, 999)) > 0.5:
        raise ValueError('KKTC aylık ve yıllık rakamları birbirini tutmuyor')
    months = {k: round(v, 2) for k, v in sorted(monthly.items()) if k >= '2005-02' and ok_pct(v)}
    if len(months) < 200 or len(months) != idx(last) - idx('2005-02') + 1:
        raise ValueError(f'KKTC serisi eksik ({len(months)} ay)')
    return {'months': months}


def kktc_context():
    """Site kendi ara sertifikasını göndermiyor. Zincir Let's Encrypt'in resmi sayfasından tamamlanır; doğrulama AÇIK kalır,
    güven yine sistemdeki köklere dayanır (PARTIAL_CHAIN kapalı: ara sertifika tek başına yetmez)"""
    ctx = ssl.create_default_context()
    ctx.verify_flags &= ~getattr(ssl, 'VERIFY_X509_PARTIAL_CHAIN', 0)
    got = 0
    for name in ['root-yr-by-x1', 'root-ye-by-x2', 'int-yr1', 'int-yr2', 'int-yr3', 'int-ye1', 'int-ye2', 'int-ye3']:
        try:
            ctx.load_verify_locations(cadata=get(f'https://letsencrypt.org/certs/gen-y/{name}.pem'))
            got += 1
        except (OSError, ValueError):  # biri yoksa ötekiler yeter
            continue
    if not got:
        raise ValueError('ara sertifikalar alınamadı')
    return ctx


def kktc_get(url, box={}):
    """Önce olağan yoldan; yalnız sertifika zinciri eksikse tamamlanmış zincirle"""
    url = urllib.parse.quote(url, safe=':/%?=&')
    req = urllib.request.Request(url, headers={'User-Agent': 'mulk-defteri-veri/1.0 (+github actions)', 'Accept': '*/*'})
    try:
        with urllib.request.urlopen(req, timeout=40, context=box.get('ctx')) as r:
            return r.read()
    except urllib.error.URLError as e:
        if box.get('ctx') or not isinstance(e.reason, ssl.SSLCertVerificationError):
            raise
    box['ctx'] = kktc_context()
    with urllib.request.urlopen(req, timeout=40, context=box['ctx']) as r:
        return r.read()


def kktc_link(html):
    """Arşiv dosyasının adı her ay değişir; sayfadaki bağlantıdan bulunur"""
    m = re.search(r'href="([^"]*/TUFE_ARSIV_YUZDE[^"]*\.xls)"', html, re.I)
    if not m:
        raise ValueError('KKTC arşiv bağlantısı bulunamadı')
    url = urllib.parse.urljoin(KKTC + '/', m.group(1).replace('&amp;', '&'))
    if not url.startswith(KKTC + '/'):
        raise ValueError('KKTC arşiv bağlantısı başka siteye gidiyor')
    return url


def kktc(fetch=kktc_get):
    return parse_kktc(fetch(kktc_link(fetch(KKTC_PAGE).decode('utf-8', 'replace'))))


REGIONS = ['TR', 'TR10', 'TR21', 'TR22', 'TR31', 'TR32', 'TR33', 'TR41', 'TR42', 'TR51', 'TR52', 'TR61', 'TR62', 'TR63', 'TR7', 'TR8', 'TR9', 'TRA', 'TRB', 'TRC']


def parse_evds(text, prefix=''):
    """EVDS yanıtı: {items: [{Tarih: '2019-01' | '2019-1' | '2019', TP_YKKE_TR31: '13,16' …}]} → {seri: {ay: değer}}"""
    items = json.loads(text).get('items')
    if not items:
        raise ValueError('yanıt boş')
    out = {}
    for it in items:
        m = re.match(r'^(\d{4})(?:-(\d{1,2}))?$', str(it.get('Tarih', '')).strip())
        if not m:
            continue
        k = f'{m.group(1)}-{int(m.group(2)):02d}' if m.group(2) else m.group(1)
        for name, v in it.items():
            if not name.startswith('TP') or v in (None, '', 'ND'):
                continue
            s = str(v).strip()
            s = s.replace('.', '').replace(',', '.') if ',' in s else s
            try:
                x = float(s)
            except ValueError:
                continue
            if x > 0:
                out.setdefault(name.replace('_', '.'), {})[k] = x
    if not out:
        raise ValueError('biçim değişmiş')
    return {k[len(prefix):]: v for k, v in out.items() if k.startswith(prefix)}


def evds(series, start, today, more=''):
    key = os.environ.get('EVDS_API_KEY', '').strip()
    if not key:
        raise ValueError('EVDS_API_KEY yok (Settings › Secrets and variables › Actions)')
    url = f"https://evds3.tcmb.gov.tr/igmevdsms-dis/series={'-'.join(series)}&startDate={start}&endDate={today.strftime('%d-%m-%Y')}&type=json{more}"
    return get(url, {'key': key, 'Accept': 'application/json'})


def regional(code, start, today):
    out = {}
    for i in range(0, len(REGIONS), 5):
        out.update(parse_evds(evds([f'TP.{code}.{r}' for r in REGIONS[i : i + 5]], start, today), f'TP.{code}.'))
        time.sleep(1)
    out = {r: dict(sorted(v.items())) for r, v in out.items() if r in REGIONS and len(v) > 24}
    if len(out) < 15:
        raise ValueError(f'yalnız {len(out)} bölge geldi')
    return out


def sa_rows(rows):
    """[{suburb, dwelling_type, bedrooms, median_weekly_rent}] → {suburb: {h3: 540, f2: 420}}; h: müstakil, f: daire, 4 = 4 ve üstü"""
    out = {}
    for r in rows:
        t = {'Houses': 'h', 'Flats/Units': 'f'}.get(r.get('dwelling_type'))
        b = re.match(r'(\d)\+? bedroom', str(r.get('bedrooms') or ''))
        v = r.get('median_weekly_rent')
        if t and b and r.get('suburb') and isinstance(v, (int, float)) and 50 < v < 20000:
            out.setdefault(str(r['suburb'])[:60], {})[t + b.group(1)] = v
    if len(out) < 200:
        raise ValueError(f'yalnız {len(out)} suburb geldi')
    return dict(sorted(out.items()))


def quarter_of(version):
    """Raporun yayım gününden (yaklaşık 6 hafta sonra çıkar) ait olduğu çeyreğin son günü"""
    d = dt.date.fromisoformat(version) - dt.timedelta(days=20)
    m = (d.month - 1) // 3 * 3
    first = dt.date(d.year, m + 1, 1) if m else dt.date(d.year, 1, 1)
    return (first - dt.timedelta(days=1)).isoformat()


def sale_rows(result):
    """Valuer-General tablosu: başlıkta "Sales 3Q 2025", "Median 3Q 2025"… → {'2025-3': {SUBURB: [ortanca bin $, satış]}}"""
    cols = {}
    for f in result.get('fields', []):
        m = re.match(r'(sales|median)\s*(?:([1-4])\s*Q|Q\s*([1-4]))\s*(20\d{2})$', re.sub(r'\s+', ' ', str(f.get('id'))).strip(), re.I)
        if m:
            cols.setdefault(f'{m.group(4)}-{m.group(2) or m.group(3)}', {})[m.group(1).lower()] = f['id']
    out = {}

    def num(v):
        try:
            return float(re.sub(r'[$,\s]', '', str(v)))
        except ValueError:
            return 0

    for q, c in cols.items():
        if len(c) < 2:
            continue
        for row in result.get('records', []):
            name = re.sub(r'\s+', ' ', next((str(v) for k, v in row.items() if k.strip().lower() == 'suburb' and v), '')).strip().upper()
            n, v = num(row.get(c['sales'])), num(row.get(c['median']))
            if not name or not 1 <= n < 2000 or not 50000 < v < 20000000:
                continue
            old = out.setdefault(q, {}).get(name)  # iki belediyeye bölünmüş suburb: satış ağırlıklı
            out[q][name] = [(old[0] * old[1] + v * n) / (old[1] + n), old[1] + n] if old else [v, n]
    out = {q: {k: [round(v / 1000), int(n)] for k, (v, n) in x.items()} for q, x in out.items()}
    if not out or max(map(len, out.values())) < 150:
        raise ValueError('tablo okunamadı')
    return out


# Zillow'un herkese açık ZIP dosyaları. Adı değişirse veri sayfasındaki bağlantılardan aranır
ZILLOW = {
    'h': ('zhvi/Zip_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv', 100),  # bütün evler, yüz dolar
    'c': ('zhvi/Zip_zhvi_uc_condo_tier_0.33_0.67_sm_sa_month.csv', 100),  # daireler, yüz dolar
    'r': ('zori/Zip_zori_uc_sfrcondomfr_sm_month.csv', 1),  # aylık kira, dolar
}
ZILLOW_FIRST = '2016-03'


def zillow_months(cols, today):
    """Dosya küçük kalsın: son 25 ay aylık, öncesi üç ayda bir"""
    recent = key(idx(today.strftime('%Y-%m')) - 25)
    return [m for m in cols if m >= ZILLOW_FIRST and (m >= recent or m[5:] in ('03', '06', '09', '12'))]


def zillow_rows(lines, unit, today):
    """CSV satırları → {ZIP: {ay: tamsayı}}. Dosya büyük olduğu için satır satır okunur"""
    rows = csv.reader(lines)
    head = next(rows)
    at = {c[:7]: i for i, c in enumerate(head) if re.match(r'^\d{4}-\d{2}-\d{2}$', c)}
    if 'RegionName' not in head or len(at) < 24:
        raise ValueError('biçim değişmiş')
    name, months, out = head.index('RegionName'), zillow_months(sorted(at), today), {}
    for row in rows:
        z = row[name].strip().zfill(5) if len(row) == len(head) else ''
        if not re.match(r'^\d{5}$', z):
            continue
        t = {}
        for m in months:
            try:
                v = float(row[at[m]])
            except ValueError:
                continue
            if 0 < v < 1e9:
                t[m] = round(v / unit)
        if t:
            out[z] = t
    if len(out) < 1000:
        raise ValueError(f'yalnız {len(out)} ZIP geldi')
    return out


def zillow_open(path):
    base = 'https://files.zillowstatic.com/research/public_csvs/'

    def lines(url):
        req = urllib.request.Request(url, headers={'User-Agent': 'mulk-defteri-veri/1.0 (+github actions)', 'Accept': 'text/csv,*/*'})
        return io.TextIOWrapper(urllib.request.urlopen(req, timeout=60), 'utf-8', 'replace', newline='')

    try:
        return lines(base + path)
    except urllib.error.HTTPError as e:
        if e.code not in (403, 404):
            raise
        name = path.split('/')[-1].replace('.', r'\.')
        m = re.search(r'https://files\.zillowstatic\.com/[^"\'\s?]*' + name, get('https://www.zillow.com/research/data/'))
        if not m:
            raise
        return lines(m.group(0))


# ---------- Toplama ----------
def load(path):
    try:
        return json.loads(path.read_text('utf-8'))
    except (OSError, ValueError):
        return {}


def dump(path, o):
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps(o, ensure_ascii=False, separators=(',', ':')) + '\n', 'utf-8')


def runner(status, now):
    def step(name, fn):
        try:
            fn()
            status[name] = {'ok': True, 'at': now.date().isoformat()}
        except Exception as e:  # bir kaynak düşerse diğerleri sürsün
            status[name] = {'ok': False, 'at': status.get(name, {}).get('at', ''), 'msg': f'{type(e).__name__}: {e}'[:160]}
        print(name, status[name])

    return step


def market(now):
    path = OUT.with_name('piyasa.json')
    old = load(path)
    data = {k: old.get(k, {}) for k in ('rent', 'sale', 'national', 'deposit', 'status')}
    step, today = runner(data['status'], now), now.date()

    def deposit():
        got = parse_evds(evds(['TP.TRY.MT01'], '01-01-2010', today, '&frequency=8&aggregationTypes=avg'))
        t = {k[:4]: round(v, 2) for k, v in next(iter(got.values())).items()}
        if len(t) < 10:
            raise ValueError('yıl eksik')
        data['deposit'].update(t)

    step('TCMB kira endeksi', lambda: data['rent'].update(regional('YKKE', '01-01-2018', today)))
    step('TCMB konut fiyat endeksi', lambda: data['sale'].update(regional('KFE', '01-01-2010', today)))
    step('TCMB mevduat faizi', deposit)
    for c, sid in {'TR': 'TURCP040100IXOBM', 'US': 'CUUR0000SEHA', 'AU': 'AUSCP040100IXOBQ'}.items():
        step('ülke geneli kira ' + c, lambda c=c, sid=sid: data['national'].update({c: parse_monthly(get(f'https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}'))}))
    if any(s['ok'] for s in data['status'].values()):
        dump(path, {'app': 'mulk-defteri-piyasa', 'at': now.isoformat(timespec='seconds'), 'src': 'TCMB EVDS; OECD ve BLS (FRED)', **data})


def sa_rent(now, fetch_page):
    path = OUT.with_name('kira-sa.json')
    data = load(path)
    name = 'National-Digital/sa-private-rents-by-suburb'
    status = data.get('status', {})

    def fetch():
        meta = json.loads(fetch_page(f'https://huggingface.co/datasets/{name}/resolve/main/publicdata.json'))
        version = re.search(r'20\d{2}-\d{2}-\d{2}', json.dumps(meta)).group(0)
        q = quarter_of(str(meta.get('version') or version)[:10])
        if q in data.get('q', {}):
            return
        base = 'https://datasets-server.huggingface.co/'
        split = json.loads(fetch_page(base + 'splits?dataset=' + urllib.parse.quote(name, safe='')))['splits'][0]
        rows, off = [], 0
        while off < 20000:
            part = json.loads(fetch_page(base + 'rows?' + urllib.parse.urlencode({'dataset': name, 'config': split['config'], 'split': split['split'], 'offset': off, 'length': 100})))
            rows += [r['row'] for r in part['rows']]
            off += 100
            if off >= part.get('num_rows_total', 0) or not part['rows']:
                break
            time.sleep(1.5)
        data['q'] = dict(sorted({**data.get('q', {}), q: sa_rows(rows)}.items())[-24:])

    runner(status, now)('SA kira raporu', fetch)
    if data.get('q'):
        dump(path, {'app': 'mulk-defteri-kira-sa', 'at': now.isoformat(timespec='seconds'), 'src': 'South Australian Housing Trust, Government of South Australia, Private Rent Report (CC BY 4.0), publicdata.au', 'status': status, 'q': data['q']})
    return status


def sa_sales(now, fetch_page):
    """Adelaide: suburb suburb üç aylık ortanca ev satış fiyatı (2014'ten beri). İlk seferde hepsi, sonra yalnız yeni çeyrekler"""
    path = OUT.with_name('ev-sa.json')
    data = load(path)
    status, done, table = data.get('status', {}), data.get('done', []), {}
    api = 'https://data.sa.gov.au/data/api/3/action/'
    for name, x in data.get('s', {}).items():
        for q, m, n in zip(data['q'], x['m'], x['n']):
            if m:
                table.setdefault(q, {})[name] = [m, n]

    def fetch():
        pack = json.loads(fetch_page(api + 'package_show?id=metro-median-house-sales'))['result']['resources']
        todo = []
        for x in pack:
            m = re.search(r'Q([1-4])\s*(20\d{2})', str(x.get('name')))
            if m and str(x.get('datastore_active')).lower() == 'true' and x['id'] not in done:
                todo.append((m.group(2) + m.group(1), x['id']))
        errors = []
        for _, rid in sorted(todo):  # eskiden yeniye: sonraki dosyadaki düzeltilmiş rakam geçerli olur
            try:
                got = sale_rows(json.loads(fetch_page(api + 'datastore_search?' + urllib.parse.urlencode({'resource_id': rid, 'limit': 5000})))['result'])
            except Exception as e:  # bir çeyrek bozuksa diğerleri sürsün; sonraki çalışmada yeniden denenir
                errors.append(e)
                if len(errors) > 5:
                    break
                continue
            for q, rows in got.items():
                table.setdefault(q, {}).update(rows)
            done.append(rid)
            time.sleep(1)
        if errors and (len(errors) > 5 or not table):
            raise errors[0]

    runner(status, now)('Adelaide ev fiyatları', fetch)
    if len(table) >= 8:
        qs = sorted(table)
        names = sorted({k for t in table.values() for k in t})
        dump(path, {'app': 'mulk-defteri-ev-sa', 'at': now.isoformat(timespec='seconds'), 'src': 'Metro median house sales, Government of South Australia (CC BY 4.0), data.sa.gov.au', 'status': status, 'done': done, 'q': qs,
                    's': {k: {'m': [table[q].get(k, [0, 0])[0] for q in qs], 'n': [table[q].get(k, [0, 0])[1] for q in qs]} for k in names}})
    return status


def zillow(now, opener=zillow_open):
    """Zillow ayda bir yeniler. Son ay değişmediyse dosyalara dokunulmaz (depo boş yere büyümesin)"""
    folder = OUT.with_name('zillow')
    info = load(folder / 'bilgi.json')
    status, done, today = info.get('status', {}), info.get('last', {}), now.date()
    got = {}

    def fetch(t):
        path, unit = ZILLOW[t]
        with opener(path) as f:
            got[t] = zillow_rows(f, unit, today)

    step = runner(status, now)
    for t, label in {'h': 'Zillow ev değeri', 'c': 'Zillow daire değeri', 'r': 'Zillow kira'}.items():
        step(label, lambda t=t: fetch(t))
    last = {**done, **{t: max(max(x) for x in v.values()) for t, v in got.items()}}
    if got and last != done:
        # Gelmeyen dizi eski dosyalardan korunur
        for t in set(ZILLOW) - set(got):
            old = {}
            for f in folder.glob('[0-9][0-9][0-9].json'):
                j = load(f)
                for z, x in j.get('z', {}).items():
                    if t in x:
                        old[z] = {m: v for m, v in zip(j['m'], x[t]) if v}
            got[t] = old
        months = zillow_months(sorted({m for v in got.values() for x in v.values() for m in x}), today)
        parts = {}
        for t, v in got.items():
            for z, x in v.items():
                parts.setdefault(z[:3], {}).setdefault(z, {})[t] = [x.get(m, 0) for m in months]
        for p, z in sorted(parts.items()):
            folder.parent.mkdir(exist_ok=True)
            dump(folder / f'{p}.json', {'app': 'mulk-defteri-zillow', 'at': now.isoformat(timespec='seconds'), 'src': 'Zillow Research (ZHVI, ZORI)', 'm': months, 'z': dict(sorted(z.items()))})
        done = last
    folder.parent.mkdir(exist_ok=True)
    dump(folder / 'bilgi.json', {'last': done, 'status': status})
    return status


def main():
    now = dt.datetime.now(dt.timezone.utc)
    market(now)
    data = load(OUT)
    series, hpi, status = data.get('series', {}), data.get('hpi', {}), data.get('status', {})
    imf = data.get('imf', {})

    step = runner(status, now)
    step('derleme', lambda: series.update(parse_feed(get('https://raw.githubusercontent.com/mertbakir/inflation-data/master/data/inflation.json'))))
    step('tuik', lambda: series.update(tuik=parse_tcmb(get('https://www.tcmb.gov.tr/wps/wcm/connect/TR/TCMB+TR/Main+Menu/Istatistikler/Enflasyon+Verileri/Tuketici+Fiyatlari'))))

    def web():
        got = parse_webtufe(get('https://www.webtufe.com/'), now.date())
        series['web'] = {'months': dict(sorted({**series.get('web', {}).get('months', {}), **got}.items()))}

    step('web', web)
    step('KKTC TÜFE', lambda: series.update(kktc=kktc()))
    for c, sid in {'TR': 'QTRN628BIS', 'US': 'QUSN628BIS', 'AU': 'QAUN628BIS'}.items():
        step('ev fiyatı ' + c, lambda c=c, sid=sid: hpi.update({c: parse_fred(get(f'https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}'))}))
    step('imf', lambda: imf.update(parse_imf(get('https://www.imf.org/external/datamapper/api/v1/PCPIPCH/TUR/USA/AUS'), now.year)))

    if not any(s['ok'] for s in status.values()):
        raise SystemExit('Hiçbir kaynak gelmedi; dosya değiştirilmedi')
    dump(OUT, {'app': 'mulk-defteri-veri', 'at': now.isoformat(timespec='seconds'), 'status': status, 'series': series, 'hpi': hpi, 'imf': imf})
    # Büyük ve yavaş kaynaklar, diğerleri yazıldıktan sonra. Durumları uygulamada görünsün diye piyasa.json'a da eklenir
    extra = zillow(now)
    slow = patient_get()  # bekleme hakkı ikisine ortak: iş süre sınırına takılmasın
    extra.update({**sa_sales(now, slow), **sa_rent(now, slow)})
    path = OUT.with_name('piyasa.json')
    j = load(path)
    if j:
        j['status'] = {**j.get('status', {}), **extra}
        dump(path, j)


if __name__ == '__main__':
    main()
