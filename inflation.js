/* Enflasyon ve kur (v0.43)
   Geçmiş: aylık değişimler; seçili kaynakların ortalaması alınır. Öncelik: elle girilen ay > internetten gelen > uygulamadaki tablo.
   Seçili kaynağın o ayı yoksa diğer seçililer, hiçbiri yoksa TRY'de TÜİK, USD'de BLS kullanılır. AUD yıllık tablodan aya bölünür.
   Tahmin: enflasyon beklentisi ve dolar/TL için ayrı kaynak kutuları. Seçimler yalnız hesabı değiştirir, kayıtlara dokunmaz.
   Seçimler ve elle girilenler pCloud'da _veri/enflasyon.json dosyasında eşitlenir. */
'use strict';
const INFL_FEED = 'https://raw.githubusercontent.com/mertbakir/inflation-data/master/data/inflation.json';
/* Tahminlerin hazır değerleri; Yatırım › Enflasyon'dan elle değiştirilebilir. on: hedef gün, asof: ne zaman yayımlandı */
const INFL_NEXT = {
  survey: { m12: 24.11, m24: 18.58, y5: 12.32, asof: '2026-12' },
  fed: { m12: 2.4, m24: 2.2, y5: 2.0, asof: '2026-12' },
  rba: { m12: 2.7, m24: 2.4, y5: 2.5, asof: '2026-11' },
  fxs: { v: 61.89, on: '2027-12-18', asof: '2026-12' },
  banks: { v: 63.1, on: '2027-12-31', asof: '2026-12' },
  fwd: { v: 68.14, on: '2027-12-31', asof: '2026-12' },
  trend: { v: 30.7, asof: '2025-12' },
};
/* group: past (geçmiş enflasyon) · infl (enflasyon tahmini) · fx (dolar/TL tahmini, ilk yıl) */
const INFL_SRC = {
  TRY: {
    past: {
      enag: {
        name: 'ENAG',
        def: true,
        url: 'https://enagrup.org',
        who: 'Enflasyon Araştırma Grubu, bağımsız akademisyenler|Inflation Research Group, independent academics',
        what: 'Türkiye geneli tüketici fiyatları (E-TÜFE)|Consumer prices across Türkiye (E-CPI)',
        cover: 'Ocak 2020’den beri; öncesi TÜİK ile doldurulur|Since January 2020; earlier months use TurkStat',
        how: 'Hazır veri servisi yok. GitHub’daki açık derlemeden gelir, orada her ay elle eklenir|No data service. Comes from a public GitHub collection updated by hand each month',
        weak: 'Yöntemi ve ham verisi resmi bir kurumca denetlenmiyor; TÜİK’ten çok yüksek çıkıyor|Not audited by an official body; runs far above TurkStat',
      },
      tuik: {
        name: 'TÜİK',
        url: 'https://data.tuik.gov.tr',
        who: 'Türkiye İstatistik Kurumu, resmi|Turkish Statistical Institute, official',
        what: 'Türkiye geneli tüketici fiyatları (TÜFE)|Consumer prices across Türkiye (CPI)',
        cover: '2005’ten beri|Since 2005',
        how: 'Merkez Bankası’nın enflasyon sayfası; olmazsa GitHub derlemesi|Central bank inflation page; otherwise the GitHub collection',
        weak: 'Bağımsız ölçümlerden düşük olduğu tartışılıyor. Konutta yasal kira zammı tavanı buna bağlıdır|Disputed as too low. The legal rent increase cap is tied to it',
      },
      ito: {
        name: 'İTO',
        url: 'https://ististatistik.ito.org.tr',
        who: 'İstanbul Ticaret Odası|Istanbul Chamber of Commerce',
        what: 'Yalnız İstanbul’daki tüketici fiyatları|Consumer prices in Istanbul only',
        cover: 'Şubat 2024’ten beri; öncesini elle girebilirsin|Since February 2024; earlier months can be typed in',
        how: 'GitHub’daki açık derleme|Public GitHub collection',
        weak: 'Türkiye geneli değildir|Not nationwide',
      },
      kktc: {
        name: 'KKTC|N. Cyprus',
        url: 'https://istatistik.gov.ct.tr',
        who: 'KKTC İstatistik Kurumu, resmi|Statistical Institute of Northern Cyprus, official',
        what: 'Kuzey Kıbrıs’taki tüketici fiyatları, TL ile|Consumer prices in Northern Cyprus, in lira',
        cover: 'Burada 2005’ten beri|Here since 2005',
        how: 'Kurumun aylık Excel arşivi, ayda iki kez toplanır; gelmezse uygulamadaki tablo|The institute’s monthly Excel archive, collected twice a month; otherwise the built-in table',
        weak: 'Türkiye’nin değil, küçük ve ithalata bağlı bir ekonominin fiyatlarıdır|Prices of a small, import-dependent economy, not of Türkiye',
      },
      web: {
        name: 'Web TÜFE',
        url: 'https://www.webtufe.com',
        who: 'webtufe.com, bağımsız proje|webtufe.com, independent project',
        what: 'İnternet fiyatlarından günlük tüketici endeksi|Daily consumer index from online prices',
        cover: 'Elimizde birkaç ay var; eksikleri elle girebilirsin|Only a few months; missing ones can be typed in',
        how: 'Sitenin duyurduğu aylık rakam (her ayın 24’ünde kesinleşir)|Monthly figure announced on the site (final on the 24th)',
        weak: 'Resmi değildir; internette satılmayan kalemler eksik kalır|Not official; items not sold online are missing',
      },
    },
    infl: {
      survey: {
        name: 'TCMB anketi|Central bank survey',
        def: true,
        path: true,
        url: 'https://www.tcmb.gov.tr',
        who: 'Merkez Bankası Piyasa Katılımcıları Anketi|Central bank Survey of Market Participants',
        what: 'Banka ve şirketlerin 12 ay, 24 ay ve 5 yıl sonrası enflasyon beklentisi|Expected inflation 12 months, 24 months and 5 years ahead',
        cover: 'Her ay yenilenir|Updated monthly',
        how: 'Uygulamaya hazır gelir, sürümlerle güncellenir; elle değiştirebilirsin|Built in and updated with app versions; editable',
        weak: 'Beklentidir. Son yıllarda gerçekleşen çoğu kez daha yüksek çıktı|An expectation; actual inflation has often been higher',
      },
      imf: {
        name: 'IMF',
        imf: true,
        url: 'https://www.imf.org/external/datamapper/PCPIPCH@WEO',
        who: 'Uluslararası Para Fonu|International Monetary Fund',
        what: 'Yıllık ortalama enflasyon tahmini|Annual average inflation forecast',
        cover: 'Yılda iki kez yenilenir|Updated twice a year',
        how: 'Aylık veri toplama işi; gelmezse uygulamadaki tablo|Monthly collection job; otherwise the built-in table',
        weak: 'Tahmindir, resmi rakama göre yapılır|A forecast based on official figures',
      },
    },
    fx: {
      fxs: {
        name: 'TCMB anketi (kur)|Central bank survey (rate)',
        def: true,
        fx: true,
        url: 'https://www.tcmb.gov.tr',
        who: 'Merkez Bankası Piyasa Katılımcıları Anketi|Central bank Survey of Market Participants',
        what: '12 ay sonrası dolar/TL beklentisi|Expected USD/TRY 12 months ahead',
        cover: 'Her ay yenilenir|Updated monthly',
        how: 'Uygulamaya hazır gelir; elle değiştirebilirsin|Built in; editable',
        weak: 'Ani sıçramayı göstermez|Does not show sudden jumps',
      },
      banks: {
        name: 'Yabancı bankalar|Foreign banks',
        def: true,
        fx: true,
        url: '',
        who: 'JPMorgan 61,7 · Bank of America 62,6 · Deutsche Bank 65,0|JPMorgan 61.7 · Bank of America 62.6 · Deutsche Bank 65.0',
        what: '2027 sonu dolar/TL tahminlerinin ortalaması|Average USD/TRY forecast for end-2027',
        cover: 'Haberlere çıktıkça|As published in the news',
        how: 'Uygulamaya hazır gelir; elle değiştirebilirsin|Built in; editable',
        weak: 'Birkaç bankanın görüşüdür|The view of a few banks',
      },
      gap: {
        name: 'Enflasyon farkı|Inflation gap',
        url: '',
        who: 'Uygulamanın hesabı|Calculated by the app',
        what: 'Türkiye ile ABD enflasyon beklentisinin farkı kadar kur artışı|The rate rises by the gap between Turkish and US inflation forecasts',
        cover: 'İlk yıldan sonrası her zaman bununla hesaplanır|Always used after the first year',
        how: 'Yukarıdaki enflasyon kutularından|From the inflation boxes above',
        weak: 'Uzun vadede iyi, tek yılda zayıf. 2023’ten beri kur bu farkın gerisinde|Good long term, weak for one year. The rate has lagged since 2023',
      },
      fwd: {
        name: 'Vadeli kur|Forward rate',
        fx: true,
        url: '',
        who: 'Yurt dışı vadeli piyasa, iki kaynağın ortalaması (71,62 ve 64,66)|Offshore forwards, average of two sources (71.62 and 64.66)',
        what: '2027 sonu vadeli dolar/TL|USD/TRY forward for end-2027',
        cover: 'Haberlere çıktıkça|As published in the news',
        how: 'Uygulamaya hazır gelir; elle değiştirebilirsin|Built in; editable',
        weak: 'Faizi de içerir, düz tahmin değildir; genelde yüksek kalır|Includes interest, not a plain forecast; usually too high',
      },
      trend: {
        name: '10 yıllık kur deseni|10-year pattern',
        rate: true,
        url: '',
        who: 'Uygulamanın hesabı, Dünya Bankası kurlarıyla|Calculated by the app from World Bank rates',
        what: 'Doların 2015–2025 arası yıllık ortalama artış hızı|Average yearly rise of the dollar in 2015–2025',
        cover: '2015–2025',
        how: 'Uygulamaya hazır gelir; elle değiştirebilirsin|Built in; editable',
        weak: '2018 ve 2021 şoklarını içerir; geriye dönük denemede en çok yanılan yöntemdi|Contains the 2018 and 2021 shocks; it erred most when back-tested',
      },
    },
  },
  USD: {
    past: {
      bls: {
        name: 'BLS',
        def: true,
        only: true,
        url: 'https://www.bls.gov/cpi/',
        who: 'ABD Çalışma İstatistikleri Bürosu, resmi|US Bureau of Labor Statistics, official',
        what: 'ABD geneli tüketici fiyatları (CPI-U)|US consumer prices (CPI-U)',
        cover: '2005’ten beri. Ekim 2025 yayımlanmadı, iki yanından dolduruldu|Since 2005. October 2025 was not published and is interpolated',
        how: 'GitHub’daki açık derleme|Public GitHub collection',
        weak: 'Mevsim etkisi arındırılmamış; tek ay oynak olabilir|Not seasonally adjusted; single months can be volatile',
      },
    },
    infl: {
      fed: {
        name: 'Fed',
        def: true,
        path: true,
        url: 'https://www.federalreserve.gov/monetarypolicy.htm',
        who: 'ABD Merkez Bankası tahminleri (ortanca)|Federal Reserve projections (median)',
        what: 'PCE enflasyonu; CPI’dan genelde biraz düşüktür|PCE inflation; usually slightly below CPI',
        cover: 'Yılda dört kez yenilenir|Updated four times a year',
        how: 'Uygulamaya hazır gelir; elle değiştirebilirsin|Built in; editable',
        weak: 'Tahmindir|A forecast',
      },
      imf: { name: 'IMF', imf: true, url: 'https://www.imf.org/external/datamapper/PCPIPCH@WEO', who: 'Uluslararası Para Fonu|International Monetary Fund', what: 'Yıllık ortalama enflasyon tahmini|Annual average inflation forecast', cover: 'Yılda iki kez yenilenir|Updated twice a year', how: 'Aylık veri toplama işi; gelmezse uygulamadaki tablo|Monthly job; otherwise the built-in table', weak: 'Tahmindir|A forecast' },
    },
  },
  AUD: {
    past: {
      abs: {
        name: 'ABS',
        def: true,
        only: true,
        annual: true,
        url: 'https://www.abs.gov.au/statistics/economy/price-indexes-and-inflation',
        who: 'Avustralya İstatistik Bürosu, resmi|Australian Bureau of Statistics, official',
        what: 'Avustralya geneli tüketici fiyatları (yıllık ortalama)|Consumer prices across Australia (annual average)',
        cover: '2000’den beri, yıl yıl|Since 2000, by year',
        how: 'Dünya Bankası üzerinden yılda bir gelir; içinde bulunulan yıl IMF tahminidir|Yearly via the World Bank; the current year is an IMF estimate',
        weak: 'Aylık değil: yılın artışı aylara eşit bölünür|Not monthly: the yearly rise is spread evenly',
      },
    },
    infl: {
      rba: {
        name: 'RBA',
        def: true,
        path: true,
        url: 'https://www.rba.gov.au/publications/smp/',
        who: 'Avustralya Merkez Bankası, Para Politikası Raporu|Reserve Bank of Australia, Statement on Monetary Policy',
        what: 'Manşet enflasyon tahmini; 5. yıl için hedef bandın ortası|Headline inflation forecast; band midpoint for year 5',
        cover: 'Üç ayda bir yenilenir|Updated quarterly',
        how: 'Uygulamaya hazır gelir; elle değiştirebilirsin|Built in; editable',
        weak: 'Tahmindir|A forecast',
      },
      imf: { name: 'IMF', imf: true, url: 'https://www.imf.org/external/datamapper/PCPIPCH@WEO', who: 'Uluslararası Para Fonu|International Monetary Fund', what: 'Yıllık ortalama enflasyon tahmini|Annual average inflation forecast', cover: 'Yılda iki kez yenilenir|Updated twice a year', how: 'Aylık veri toplama işi; gelmezse uygulamadaki tablo|Monthly job; otherwise the built-in table', weak: 'Tahmindir|A forecast' },
    },
  },
};
const mIdx = k => +k.slice(0, 4) * 12 + +k.slice(5, 7) - 1;
const mKey = i => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
const okPct = v => typeof v === 'number' && Number.isFinite(v) && v > -50 && v < 100;
const root12 = pct => (Math.pow(1 + pct / 100, 1 / 12) - 1) * 100;

const Infl = {
  st: null, // {updatedAt, on:{TRY:{past:{},infl:{},fx:{}}}, table:{enag:{'YYYY-MM':pct}}, next:{survey:{...}}}
  feed: null, // {fetched, at, from, series, hpi, imf, status, error}
  _c: new Map(),
  async load() {
    if (this.st) return;
    this.feed = (await DB.get('meta', 'inflFeed')) || { id: 'inflFeed' };
    this.st = this.clean((await DB.get('meta', 'infl')) || {});
    this._c.clear();
  },
  clean(o) {
    const obj = x => (x && typeof x === 'object' && !Array.isArray(x) ? x : {}),
      table = {};
    for (const [id, m] of Object.entries(obj(o.table))) table[id] = Object.fromEntries(Object.entries(obj(m)).filter(([k, v]) => /^\d{4}-\d{2}$/.test(k) && okPct(v)));
    return { id: 'infl', updatedAt: Number.isFinite(o.updatedAt) ? o.updatedAt : 0, on: obj(o.on), table, next: obj(o.next) };
  },
  async save() {
    this._c.clear();
    this.st.updatedAt = Date.now();
    await DB.put('meta', this.st);
    Sync.schedule();
  },
  isOn(cur, group, id) {
    const s = INFL_SRC[cur]?.[group]?.[id];
    return !!s && (s.only || (this.st?.on?.[cur]?.[group]?.[id] ?? !!s.def));
  },
  setOn(cur, group, id, v) {
    const on = this.st.on;
    on[cur] = { ...on[cur], [group]: { ...on[cur]?.[group], [id]: v } };
    return this.save();
  },
  ids(cur, group) {
    return Object.keys(INFL_SRC[cur]?.[group] || {}).filter(id => this.isOn(cur, group, id));
  },
  memo(key, fn) {
    if (!this._c.has(key)) this._c.set(key, fn());
    return this._c.get(key);
  },

  /* ---------- Geçmiş ---------- */
  unpack(s) {
    const m = new Map();
    if (!s || typeof s !== 'object') return m;
    if (/^\d{4}-\d{2}$/.test(s.start) && Array.isArray(s.v)) s.v.forEach((v, i) => okPct(v) && m.set(mKey(mIdx(s.start) + i), v));
    for (const [k, v] of Object.entries(s.months || {})) if (/^\d{4}-\d{2}$/.test(k) && okPct(v)) m.set(k, v);
    return m;
  },
  /** Kaynağın aylık değişimleri: Map(ay → {v, from: 'base'|'feed'|'me'}) */
  series(id) {
    return this.memo('s:' + id, () => {
      const out = new Map();
      for (const [k, v] of this.unpack(INFL_BASE.series[id])) out.set(k, { v, from: 'base' });
      for (const [k, v] of this.unpack(this.feed?.series?.[id])) out.set(k, { v, from: 'feed' });
      for (const [k, v] of Object.entries(this.st?.table?.[id] || {})) out.set(k, { v, from: 'me' });
      return out;
    });
  },
  lastKey(id) {
    return [...this.series(id).keys()].sort().at(-1) || '';
  },
  /** Son ay ve 12 aylık bileşik artış (ay eksikse null) */
  annual(id) {
    const s = this.series(id),
      k = this.lastKey(id);
    if (!k) return null;
    let f = 1,
      n = 0;
    for (let i = 0; i < 12; i++) {
      const x = s.get(mKey(mIdx(k) - i));
      if (x) (f *= 1 + x.v / 100), n++;
    }
    return { k, monthly: s.get(k).v, pct: n === 12 ? (f - 1) * 100 : null };
  },
  /** O ayın enflasyonu (%), seçili kaynakların ortalaması; ids verilirse yalnız onlarla */
  rate(cur, k, ids) {
    const c = CUR_COUNTRY[cur],
      y = +k.slice(0, 4),
      man = ids ? undefined : ExtraData.manual?.cpi?.[c]?.[y];
    if (Number.isFinite(man)) return root12(man);
    const fb = cur === 'TRY' ? 'tuik' : 'bls';
    if (cur === 'AUD' || k < '2005-02') {
      const p = ExtraData.cpiPct(c, y);
      return p == null ? null : root12(p);
    }
    const v = (ids || this.ids(cur, 'past')).map(id => this.series(id).get(k)?.v).filter(Number.isFinite);
    if (v.length) return v.reduce((a, b) => a + b, 0) / v.length;
    const f = this.series(fb).get(k)?.v;
    if (f != null) return f;
    // Verinin bittiği aydan sonrası: son 12 ayın ortalaması
    const last = [...(ids || this.ids(cur, 'past')), fb].map(id => this.lastKey(id)).sort().at(-1);
    if (!last || k <= last) return null;
    return this.memo(`tail:${cur}:${ids || ''}`, () => {
      let f = 1;
      for (let i = 0; i < 12; i++) f *= 1 + (this.rate(cur, mKey(mIdx(last) - i), ids) || 0) / 100;
      return (Math.pow(f, 1 / 12) - 1) * 100;
    });
  },
  /** Fiyat düzeyi (2000-01-01 = 1); ay içinde eşit dağıtılır */
  level(cur, date, ids) {
    const lv = this.memo(`lv:${cur}:${ids || ''}`, () => [1]),
      k = date.slice(0, 7),
      n = mIdx(k) - 24000;
    if (n < 0) return null;
    while (lv.length <= n + 1) {
      const r = this.rate(cur, mKey(24000 + lv.length - 1), ids);
      if (r == null) return null;
      lv.push(lv.at(-1) * (1 + r / 100));
    }
    const days = new Date(Date.UTC(+k.slice(0, 4), +k.slice(5, 7), 0)).getUTCDate();
    return lv[n] * Math.pow(lv[n + 1] / lv[n], (+date.slice(8, 10) - 1) / days);
  },
  /** Son n yılın yıllık ortalama enflasyonu (%), son veri ayına kadar */
  mean(cur, years, ids) {
    const fb = cur === 'TRY' ? 'tuik' : 'bls',
      last = cur === 'AUD' ? todayISO().slice(0, 7) : [...(ids || this.ids(cur, 'past')), fb].map(id => this.lastKey(id)).sort().at(-1),
      end = mKey(mIdx(last) + 1) + '-01',
      a = this.level(cur, `${+end.slice(0, 4) - years}${end.slice(4)}`, ids),
      b = this.level(cur, end, ids);
    return a && b ? (Math.pow(b / a, 1 / years) - 1) * 100 : null;
  },
  /** Son 12 ay toplam artış, bütün seçili kaynaklarla */
  lastYear(cur) {
    return this.mean(cur, 1);
  },

  /* ---------- Ev fiyatı (BIS, ülke geneli) ---------- */
  hpi(country) {
    const f = this.feed?.hpi?.[country],
      b = INFL_BASE.hpi[country],
      good = x => x && /^\d{4}-\d{2}$/.test(x.start) && Array.isArray(x.v) && x.v.length > 24 && x.v.every(v => v > 0),
      end = x => mIdx(x.start) + x.v.length * 3;
    return good(f) && end(f) >= end(b) ? { ...f, from: 'feed' } : { ...b, from: 'base' };
  },
  hpiMean(country, years) {
    const h = this.hpi(country),
      n = years * 4;
    if (!h.v || h.v.length <= n) return null;
    return (Math.pow(h.v.at(-1) / h.v.at(-1 - n), 1 / years) - 1) * 100;
  },
  hpiLast(country) {
    const h = this.hpi(country),
      i = mIdx(h.start) + (h.v.length - 1) * 3;
    return `${Math.floor(i / 12)} ${L('Ç', 'Q')}${Math.floor((i % 12) / 3) + 1}`;
  },

  /* ---------- Tahmin ---------- */
  next(id) {
    return { ...INFL_NEXT[id], ...(this.st?.next?.[id] || {}) };
  },
  /** Hedef günü yaklaşmış ya da geçmiş kur tahmini kullanılmaz */
  fxLive(id) {
    const x = this.next(id);
    return x.v > 0 && isoOK(x.on) && daysBetween(todayISO(), x.on) >= 90;
  },
  /** Bir kaynağın y. yıldaki (1 = önümüzdeki 12 ay) enflasyon tahmini */
  srcInfl(cur, id, y) {
    if (INFL_SRC[cur].infl[id].imf) {
      const cal = +addDays(todayISO(), 365 * y - 183).slice(0, 4),
        t = { ...ExtraData.cpi?.imf?.[CUR_COUNTRY[cur]], ...(this.feed?.imf?.[CUR_COUNTRY[cur]] || {}) },
        ys = Object.keys(t).map(Number).filter(v => Number.isFinite(t[v])).sort((a, b) => a - b);
      return ys.length ? t[Math.min(cal, ys.at(-1))] ?? t[ys.at(-1)] : null;
    }
    const x = this.next(id);
    if (y <= 1) return x.m12;
    if (y >= 5) return x.y5;
    return x.m24 + ((x.y5 - x.m24) * (y - 2)) / 3;
  },
  nextInfl(cur, y) {
    let ids = this.ids(cur, 'infl');
    if (!ids.length) ids = Object.keys(INFL_SRC[cur].infl).slice(0, 1);
    const v = ids.map(id => this.srcInfl(cur, id, Math.max(1, Math.ceil(y)))).filter(Number.isFinite);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
  },
  /** Doların TL karşısında ilk yıldaki artışı (%). spot: bugünkü dolar/TL. infl(cur, y): kullanılan enflasyon yolu */
  fxFirst(spot, infl = (c, y) => this.nextInfl(c, y), only) {
    const gap = ((1 + infl('TRY', 1) / 100) / (1 + infl('USD', 1) / 100) - 1) * 100,
      one = id => {
        if (id === 'gap') return gap;
        if (id === 'trend') return this.next('trend').v;
        if (!this.fxLive(id) || !(spot > 0)) return null;
        const x = this.next(id);
        return (Math.pow(x.v / spot, 365 / daysBetween(todayISO(), x.on)) - 1) * 100;
      },
      v = (only || this.ids('TRY', 'fx')).map(one).filter(Number.isFinite);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : gap;
  },

  /* ---------- İnternet ---------- */
  /** Aylık işin yazdığı dosya: sitenin kendi GitHub deposundaki veri/enflasyon.json */
  ownURL() {
    const m = /^([a-z0-9-]+)\.github\.io$/i.exec(location.hostname),
      repo = location.pathname.split('/').filter(Boolean)[0];
    return m && repo ? `https://raw.githubusercontent.com/${m[1]}/${repo}/HEAD/veri/enflasyon.json` : 'veri/enflasyon.json';
  },
  async refresh(force = false) {
    await this.load();
    const today = todayISO();
    if (!force && (this._tried === today || this.feed.fetched === today)) return;
    this._tried = today;
    const get = async url => {
        const r = await fetch(url, { referrerPolicy: 'no-referrer', cache: 'no-store', signal: rateTimeout() });
        if (!r.ok) throw Error('HTTP ' + r.status);
        return r.json();
      },
      next = { id: 'inflFeed', fetched: today, series: { ...this.feed.series }, hpi: { ...this.feed.hpi }, imf: { ...this.feed.imf }, from: [], error: '', status: {} },
      put = (series, tag) => {
        for (const [id, s] of Object.entries(series || {})) if (this.unpack(s).size >= (id === 'web' ? 1 : 12)) next.series[id] = s;
        next.from.push(tag);
      };
    // Önce doğrudan açık derleme, sonra kendi aylık dosyamız (daha çok kaynak içerdiği için üstüne yazar)
    try {
      put(this.fromFeed(await get(INFL_FEED)), 'github');
    } catch (e) {
      next.error = L('Açık derleme: ', 'Public collection: ') + e.message;
    }
    try {
      const j = await get(this.ownURL());
      if (j?.app !== 'mulk-defteri-veri') throw Error(L('dosya tanınmadı', 'unknown file'));
      const keep = Object.fromEntries(Object.entries(j.series || {}).filter(([id, s]) => [...this.unpack(s).keys()].sort().at(-1) >= ([...this.unpack(next.series[id]).keys()].sort().at(-1) || '')));
      put(keep, 'own');
      next.hpi = { ...next.hpi, ...j.hpi };
      next.imf = { ...next.imf, ...j.imf };
      next.status = j.status || {};
      next.at = j.at;
    } catch (e) {
      next.own = e.message;
    }
    if (!next.from.length) {
      this.feed = { ...this.feed, id: 'inflFeed', error: next.error, own: next.own };
    } else {
      this.feed = next;
      await DB.put('meta', next);
    }
    this._c.clear();
  },
  /** github.com/mertbakir/inflation-data biçimi (endeks düzeyleri) → aylık değişimler */
  fromFeed(j) {
    const map = { 'tuik-cpi': 'tuik', 'enag-cpi': 'enag', 'ito-istanbul-cpi': 'ito', 'us-cpi': 'bls' },
      out = {};
    if (!Array.isArray(j?.series)) throw Error(L('biçim değişmiş', 'format changed'));
    for (const s of j.series) {
      const id = map[s.id];
      if (!id || !Array.isArray(s.values) || !/^\d{4}-\d{2}$/.test(s.start_month)) continue;
      const v = s.values.map(x => (x == null ? null : +x)),
        // ENAG ve İTO'nun olmadığı aylar derlemede TÜİK ile doldurulmuş: onları kendi verisi sayma
        filled = new Set(Object.entries(s.observation_sources || {}).filter(([, u]) => /tuik/i.test(u)).map(([i]) => +i)),
        from = { tuik: '2005-02', bls: '2005-02', enag: '2020-01', ito: '2024-02' }[id],
        months = {};
      let prev = null,
        gap = 0;
      for (let i = 0; i < v.length; i++) {
        if (v[i] == null) {
          gap++;
          continue;
        }
        if (prev != null) {
          const r = (Math.pow(v[i] / prev, 1 / (gap + 1)) - 1) * 100;
          for (let g = 0; g <= gap; g++) {
            const k = mKey(mIdx(s.start_month) + i - g);
            if (k >= from && !(filled.has(i - g) && id !== 'tuik') && okPct(r)) months[k] = Math.round(r * 100) / 100;
          }
        }
        prev = v[i];
        gap = 0;
      }
      out[id] = { months };
    }
    if (!out.enag && !out.tuik) throw Error(L('biçim değişmiş', 'format changed'));
    return out;
  },
  /** pCloud _veri/enflasyon.json: seçimler ve elle girilenler (yeni olan kazanır) */
  async sync(vid) {
    await this.load();
    const name = 'enflasyon.json',
      f = await PCloud.findFile(vid, name);
    let remote = null;
    if (f) {
      try {
        remote = JSON.parse(await PCloud.readText(f.fileid));
      } catch {}
    }
    if (remote?.app === 'kira-defteri-enflasyon' && (remote.updatedAt || 0) > this.st.updatedAt) {
      this.st = this.clean(remote);
      this._c.clear();
      await DB.put('meta', this.st);
      return 1;
    }
    if (this.st.updatedAt && (!remote || this.st.updatedAt > (remote.updatedAt || 0))) {
      const { id, ...o } = this.st;
      await PCloud.upload(vid, name, new Blob([JSON.stringify({ app: 'kira-defteri-enflasyon', ...o })], { type: 'application/json' }));
    }
    return 0;
  },
  /** Hesapta kullanılanların adları */
  names(cur, group) {
    return this.ids(cur, group).map(id => mt(INFL_SRC[cur][group][id].name)).join(' + ');
  },
};

/* ---------- Kaynak kartı (Yatırım › Enflasyon'un altında; ekran inflation-view.js'te) ---------- */
const pctTxt = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : '%' + v.toLocaleString(I18N.lang === 'en' ? 'en-AU' : 'tr-TR', { maximumFractionDigits: d }));
/** Kaynağın durumu: {c: ok|old|bad, text} */
function inflStatus(cur, group, id) {
  const s = INFL_SRC[cur][group][id],
    today = todayISO();
  if (group === 'past') {
    if (s.annual) return { c: 'ok', text: L('yıllık', 'yearly') };
    const k = Infl.lastKey(id),
      want = mKey(mIdx(today.slice(0, 7)) - (+today.slice(8, 10) >= 6 ? 1 : 2)),
      late = k ? mIdx(want) - mIdx(k) : 99;
    return late <= 0 ? { c: 'ok', text: L('güncel', 'up to date') } : late <= 3 ? { c: 'old', text: L(`${late} ay eksik`, `${late} months missing`) } : { c: 'bad', text: L('veri gelmiyor', 'no data') };
  }
  if (id === 'gap') return { c: 'ok', text: L('hesap', 'calculated') };
  if (s.imf) return { c: Infl.feed?.imf?.[CUR_COUNTRY[cur]] ? 'ok' : 'old', text: Infl.feed?.imf?.[CUR_COUNTRY[cur]] ? L('geldi', 'received') : L('uygulamadaki tablo', 'built-in table') };
  if (s.fx && !Infl.fxLive(id)) return { c: 'bad', text: L('süresi doldu, kullanılmıyor', 'expired, not used') };
  const x = Infl.next(id);
  if (Infl.st.next[id]) return { c: 'ok', text: L('elle girildi', 'typed in') };
  if (id === 'trend') return { c: 'ok', text: x.asof.slice(0, 4) };
  return mIdx(today.slice(0, 7)) - mIdx(x.asof) > 4 ? { c: 'old', text: L(`${monthLabel(x.asof)}, eski`, `${monthLabel(x.asof)}, old`) } : { c: 'ok', text: monthLabel(x.asof) };
}
function inflValue(cur, group, id) {
  if (group === 'past') {
    if (INFL_SRC[cur].past[id].annual) return pctTxt(ExtraData.cpiPct(CUR_COUNTRY[cur], +todayISO().slice(0, 4)));
    const a = Infl.annual(id);
    return !a ? '—' : a.pct != null ? pctTxt(a.pct) : `${L('aylık', 'monthly')} ${pctTxt(a.monthly)}`;
  }
  if (group === 'infl') return pctTxt(Infl.srcInfl(cur, id, 1));
  if (id === 'gap') return pctTxt(((1 + Infl.nextInfl('TRY', 1) / 100) / (1 + Infl.nextInfl('USD', 1) / 100) - 1) * 100, 1);
  if (id === 'trend') return pctTxt(Infl.next('trend').v, 1);
  return fmtNum(Infl.next(id).v);
}
const INFL_UI = { cur: 'TRY', open: '' };
const inTxt = v => (v == null ? '' : String(v).replace('.', I18N.lang === 'en' ? '.' : ','));
function inflRowHTML(cur, group, id) {
  const s = INFL_SRC[cur][group][id],
    st = inflStatus(cur, group, id),
    key = `${cur}|${group}|${id}`,
    x = group === 'past' || s.imf || id === 'gap' ? null : Infl.next(id),
    a = group === 'past' && !s.annual ? Infl.annual(id) : null,
    mine = Object.keys(Infl.st.table[id] || {}).length,
    line = (l, v) => (v ? `<div class="inf-doc"><b>${l}</b><span>${esc(mt(v))}</span></div>` : ''),
    inp = (k, l) => `<label class="fld"><span>${l}</span><input class="inp" data-innext="${id}|${k}" inputmode="decimal" value="${Infl.st.next[id]?.[k] != null ? inTxt(Infl.st.next[id][k]) : ''}" placeholder="${inTxt(INFL_NEXT[id][k])}"></label>`;
  return `<div class="inf-row"><label class="inf-main"><input type="checkbox" data-inon="${key}" ${Infl.isOn(cur, group, id) ? 'checked' : ''} ${s.only ? 'disabled' : ''}><span class="inf-name">${esc(mt(s.name))}</span></label><span class="inf-val">${inflValue(cur, group, id)}${a ? `<small>${monthLabel(a.k)}</small>` : ''}</span><button type="button" class="inf-st" data-inopen="${key}" aria-expanded="${INFL_UI.open === key}"><i class="${st.c}"></i>${esc(st.text)} <b>ⓘ</b></button>
    ${
      INFL_UI.open === key
        ? `<div class="inf-info">${line(L('Yayımlayan', 'Publisher'), s.who)}${line(L('Ölçtüğü', 'Measures'), s.what)}${line(L('Kapsam', 'Coverage'), s.cover)}${line(L('Nasıl geliyor', 'How it arrives'), s.how)}${line(L('Zayıf yanı', 'Weak point'), s.weak)}
        ${group === 'past' && !s.annual ? line(L('Son ay', 'Latest month'), (a ? `${monthLabel(a.k)} · ${L('aylık', 'monthly')} ${pctTxt(a.monthly)}` : '—') + (mine ? ` · ${L(`${mine} ay elle girildi`, `${mine} months typed in`)}` : '')) : ''}
        ${s.url ? `<div class="inf-doc"><b>${L('Adres', 'Link')}</b><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.url.replace(/^https:\/\/(www\.)?/, ''))}</a></div>` : ''}
        ${x ? `<div class="fields2">${s.path ? inp('m12', L('12 ay sonrası (%)', '12 months ahead (%)')) + inp('m24', L('24 ay sonrası (%)', '24 months ahead (%)')) + inp('y5', L('5 yıl sonrası (%)', '5 years ahead (%)')) : s.fx ? inp('v', L('Dolar/TL', 'USD/TRY')) + `<label class="fld"><span>${L('Hangi gün için', 'For which day')}</span><input class="inp" type="date" data-innext="${id}|on" value="${esc(x.on)}"></label>` : inp('v', L('Yıllık artış (%)', 'Yearly rise (%)'))}</div><div class="row"><button type="button" class="btn small" data-insave="${id}">${L('Kaydet', 'Save')}</button>${Infl.st.next[id] ? `<button type="button" class="btn small" data-inreset="${id}">${L('Hazır değere dön', 'Use built-in')}</button>` : ''}</div>` : ''}</div>`
        : ''
    }</div>`;
}
function inflCardHTML() {
  if (!Infl.st) return `<p class="muted">${L('Yükleniyor…', 'Loading…')}</p>`;
  const cur = INFL_UI.cur,
    f = Infl.feed || {},
    n = Infl.ids(cur, 'past').length;
  if (cur === 'XAU') return goldCardHTML();
  const src = INFL_SRC[cur],
    rows = g => Object.keys(src[g] || {}).map(id => inflRowHTML(cur, g, id)).join(''),
    spot = invRates?.r ? invRates.r.USD / invRates.r.TRY : null;
  return `<h4>${L('Geçmiş enflasyon', 'Past inflation')}</h4><p class="small muted">${L('Amortismanda "Enflasyonu dikkate al" açıkken kullanılır. Birden fazla kutu seçersen ortalaması alınır.', 'Used on the payback screen when inflation is on. Several boxes are averaged.')}</p>
    ${rows('past')}
    ${ms(`${n > 1 ? 'Seçililerin ortalaması' : 'Hesapta kullanılan'} · son 12 ay|${n > 1 ? 'Average of selected' : 'Used'} · last 12 months`, pctTxt(Infl.mean(cur, 1)))}${ms('Son 5 yıl, yıllık ortalama|Last 5 years, yearly average', pctTxt(Infl.mean(cur, 5)))}
    ${cur === 'TRY' ? `${!n ? `<p class="small late">${L('Hiç kutu seçili değil; TÜİK kullanılıyor.', 'Nothing selected; TurkStat is used.')}</p>` : ''}<p class="small muted">${L('Seçili kaynakta olmayan aylar TÜİK ile doldurulur (ENAG’da 2020 öncesi).', 'Months a selected source lacks are filled with TurkStat (before 2020 for ENAG).')}</p>` : ''}
    ${cur === 'AUD' ? '' : `<button type="button" class="btn block" id="inTable">${L('Aylık tablo · elle gir', 'Monthly table · type in')}</button>`}
    <h4>${L('Enflasyon tahmini', 'Inflation forecast')}</h4><p class="small muted">${L('Önümüzdeki 12 ay için; projeksiyonlarda kullanılır.', 'For the next 12 months; used in projections.')}</p>${rows('infl')}
    ${ms('Kullanılan yol · 1., 2. ve 5. yıl|Path used · years 1, 2 and 5', [1, 2, 5].map(y => pctTxt(Infl.nextInfl(cur, y), 1)).join(' → '))}
    ${
      src.fx
        ? `<h4>${L('Dolar/TL tahmini · ilk yıl', 'USD/TRY forecast · first year')}</h4><p class="small muted">${L('İlk yıldan sonra kur, iki ülkenin enflasyon farkı kadar artar. Piyasa ve patlama senaryoları amortisman projeksiyonunda ayrıca seçilir.', 'After the first year the rate grows by the inflation gap. Market and jump scenarios are chosen in the payback projection.')}</p>${rows('fx')}
    ${spot ? ms('Bugün → 12 ay sonra|Today → in 12 months', `${fmtNum(Math.round(spot * 100) / 100)} → ${fmtNum(Math.round(spot * (1 + Infl.fxFirst(spot) / 100) * 100) / 100)}`) : ''}`
        : `<p class="small muted">${cur === 'AUD' ? L('AUD/USD için bugünkü kur sabit tutulur; geçmişte bundan iyi tahmin eden bir yöntem bulamadık.', 'AUD/USD stays at today’s rate; no method we tested did better.') : ''}</p>`
    }
    <h4>${L('Ev fiyatı artışı', 'House price growth')}</h4>${ms('Son 5 yıl · son 1 yıl|Last 5 years · last year', `${pctTxt(Infl.hpiMean(CUR_COUNTRY[cur], 5), 1)} · ${pctTxt(Infl.hpiMean(CUR_COUNTRY[cur], 1), 1)}`)}<p class="small muted">${L(`Ülke geneli, BIS (${Infl.hpiLast(CUR_COUNTRY[cur])}). Evinin bulunduğu yer farklı olabilir.`, `Nationwide, BIS (${Infl.hpiLast(CUR_COUNTRY[cur])}). Your area may differ.`)}</p>
    <details class="more"><summary>${L('Yıllık tablo · elle düzelt', 'Yearly table · override')}</summary>${cpiTableHTML(CUR_COUNTRY[cur])}</details>
    <div class="inf-foot"><p class="small muted">${L('Son deneme', 'Last try')}: ${f.fetched ? fmtDate(f.fetched) : '—'} · ${(f.from || []).length ? f.from.map(x => (x === 'own' ? L('kendi aylık dosyan', 'your monthly file') + (f.at ? ` (${esc(fmtDate(String(f.at).slice(0, 10)))})` : '') : L('açık derleme', 'public collection'))).join(' + ') : L('uygulamadaki tablo', 'built-in table')}${f.error ? `<br><span class="late">${esc(f.error)}</span>` : ''}${f.own ? `<br>${L('Kendi aylık dosyan henüz yok ya da okunamadı', 'Your monthly file is missing or unreadable')} (${esc(f.own)})` : ''}${Object.entries(f.status || {})
      .filter(([, x]) => x && x.ok === false)
      .map(([k, x]) => `<br><span class="late">${esc(String(k))}: ${esc(String(x.msg || '').slice(0, 120))}</span>`)
      .join('')}<br>${marketStatusHTML()}</p><button type="button" class="btn" id="inRefresh">${L('Şimdi dene', 'Try now')}</button></div>`;
}
function bindInflCard() {
  const box = $('#extraCard');
  if (!box || !Infl.st) return;
  const redraw = inflRedraw; // kaynak değişince üstteki grafikler de değişir
  if (INFL_UI.cur === 'XAU') return bindGoldCard(box, redraw);
  $$('[data-inon]', box).forEach(b => (b.onchange = async () => (await Infl.setOn(...b.dataset.inon.split('|'), b.checked), redraw())));
  $$('[data-inopen]', box).forEach(b => (b.onclick = () => ((INFL_UI.open = INFL_UI.open === b.dataset.inopen ? '' : b.dataset.inopen), redraw())));
  $$('[data-insave]', box).forEach(
    b =>
      (b.onclick = async () => {
        const id = b.dataset.insave,
          o = {};
        for (const i of $$(`[data-innext^="${id}|"]`, box)) {
          const k = i.dataset.innext.split('|')[1],
            v = i.value.trim();
          if (k === 'on') {
            if (!isoOK(v)) return toast(L('Tarihi seç.', 'Pick a date.'));
            if (v !== INFL_NEXT[id].on) o.on = v;
            continue;
          }
          if (!v) continue;
          const n = parseAmount(v);
          if (!Number.isFinite(n) || n < -20 || n > 10000 || (INFL_NEXT[id].on && !(n > 0))) return toast(L('Rakamı kontrol et.', 'Check the number.'));
          o[k] = n;
        }
        if (Object.keys(o).length) Infl.st.next[id] = o;
        else delete Infl.st.next[id];
        await Infl.save();
        toast(L('Kaydedildi', 'Saved'));
        redraw();
      }),
  );
  $$('[data-inreset]', box).forEach(b => (b.onclick = async () => (delete Infl.st.next[b.dataset.inreset], await Infl.save(), redraw())));
  if ($('#inTable', box)) $('#inTable', box).onclick = () => inflTable(INFL_UI.cur, redraw);
  bindCpiTable(box, redraw);
  $('#inRefresh', box).onclick = async e => {
    e.currentTarget.disabled = true;
    await Infl.refresh(true);
    await ExtraData.refresh(true);
    redraw();
    toast(Infl.feed.error || L('Denendi, durumlar aşağıda', 'Tried; see the statuses'));
  };
}
/** Aylık tablo: satırlar aylar, sütunlar kaynaklar. Boş hücre dikkate alınmaz. Excel'den sütun yapıştırılabilir. */
function inflTable(cur, after, year) {
  const ids = Object.keys(INFL_SRC[cur].past),
    now = todayISO(),
    first = 2020,
    last = +now.slice(0, 4);
  year = year || (now.slice(5, 7) === '01' ? last - 1 : last);
  const years = [];
  for (let y = last; y >= (cur === 'TRY' ? first : 2013); y--) years.push(y);
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).filter(k => k <= now.slice(0, 7));
  openModal(
    `<h3>${L('Aylık enflasyon', 'Monthly inflation')} · ${cur}</h3><div class="mlform">
    <label class="fld"><span>${L('Yıl', 'Year')}</span><select class="sel" id="inYear">${years.map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
    <p class="small muted">${L('Bir önceki aya göre artış (%). Gri rakamlar kendiliğinden gelenler; yazdığın öne geçer ve mavi görünür. Boş hücre hesaba katılmaz. Excel’den bir sütunu kopyalayıp yapıştırabilirsin.', 'Change from the previous month (%). Grey values arrived automatically; what you type wins and turns blue. Blank cells are ignored. You can paste a column from Excel.')}</p>
    <div class="cpi-wrap"><table class="cpi-table inf-table"><thead><tr><th>${L('Ay', 'Month')}</th>${ids.map(id => `<th>${esc(mt(INFL_SRC[cur].past[id].name))}</th>`).join('')}</tr></thead><tbody>${months
      .map(
        k =>
          `<tr><th>${esc(monthLabel(k).split(' ')[0])}</th>${ids
            .map(id => {
              const me = Infl.st.table[id]?.[k],
                auto = Infl.unpack(Infl.feed?.series?.[id]).get(k) ?? Infl.unpack(INFL_BASE.series[id]).get(k);
              return `<td><input class="inp" data-cell="${id}|${k}" inputmode="decimal" autocomplete="off" aria-label="${esc(mt(INFL_SRC[cur].past[id].name))} ${k}" value="${inTxt(me)}" placeholder="${auto == null ? '' : inTxt(auto)}"></td>`;
            })
            .join('')}</tr>`,
      )
      .join('')}</tbody></table></div>
    <div class="row formfoot">${mb('exit', 'Vazgeç|Cancel') + mb('inOk', 'Kaydet|Save', 'primary')}</div></div>`,
    root => {
      const cells = $$('[data-cell]', root),
        read = () => {
          const t = {};
          for (const i of cells) {
            const v = i.value.trim();
            if (!v) continue;
            const n = parseAmount(v.replace('%', ''));
            if (!okPct(n) || n > 60) {
              i.focus();
              throw Error(L(`${i.dataset.cell.split('|')[1]}: rakamı kontrol et.`, `${i.dataset.cell.split('|')[1]}: check the number.`));
            }
            const [id, k] = i.dataset.cell.split('|');
            (t[id] = t[id] || {})[k] = n;
          }
          return t;
        },
        keep = async () => {
          const t = read();
          for (const id of ids) {
            const old = Object.fromEntries(Object.entries(Infl.st.table[id] || {}).filter(([k]) => !months.includes(k)));
            Infl.st.table[id] = { ...old, ...t[id] };
          }
          await Infl.save();
        };
      cells.forEach(
        c =>
          (c.onpaste = e => {
            const text = e.clipboardData?.getData('text') || '';
            if (!/[\n\t]/.test(text.trim())) return;
            e.preventDefault();
            const [id, k] = c.dataset.cell.split('|'),
              r0 = months.indexOf(k),
              c0 = ids.indexOf(id);
            text.replace(/\r/g, '').replace(/\n+$/, '').split('\n').forEach((line, r) =>
              line.split('\t').forEach((v, q) => {
                const t = $(`[data-cell="${ids[c0 + q]}|${months[r0 + r]}"]`, root);
                if (t) t.value = v.trim().replace('%', '');
              }),
            );
            $('#modalBody').dataset.dirty = '1';
          }),
      );
      $('#inYear', root).onchange = async e => {
        const y = +e.target.value;
        try {
          if ($('#modalBody').dataset.dirty) await keep();
          inflTable(cur, after, y);
        } catch (err) {
          e.target.value = year;
          toast(err.message);
        }
      };
      mc('exit', closeModal);
      mc('inOk', async () => {
        await keep();
        closeModal();
        toast(L('Kaydedildi', 'Saved'));
        after();
      });
    },
  );
}
