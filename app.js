/* Varlık Defteri — çekirdek uygulama + pCloud eşitleme.
   Veri cihazda IndexedDB'de durur. Her kayıtta updatedAt + deleted alanı var:
   senkronizasyonda "yenisi kazanır" birleştirmesi için. */
'use strict';

const APP_VERSION = '0.51.1';
/** Mülk türü: kiralık evler vergi raporuna girer; kendi evimiz ve arsa girmez */
const USES = { rental: 'Kiralık', own: 'Kendi evimiz', land: 'Arsa' };
const useOf = p => (p && USES[p.use] ? p.use : 'rental');
const isRental = p => useOf(p) === 'rental';
/** Üretilen cümleler için dil seçimi (TR, EN) */
const L = (tr, en) => (window.I18N && I18N.lang === 'en' ? en : tr);
/** Ülke rozeti: emoji bayraklar Windows'ta harf olarak görünüyor, bu yüzden renkli kod rozeti */
const countryBadge = code => {
  const c = Countries.normalize(code);
  return c ? `<span class="cbadge cb-${c}" title="${esc(Countries.label(c))}">${c}</span>` : esc(code || '');
};
const CURS = {
  TRY: { label: 'TL', sym: '₺' },
  USD: { label: 'USD', sym: '$' },
  AUD: { label: 'AUD', sym: 'A$' },
};
// Belge klasörleri (v0.2): [mülk]/[yıl]/{Gider Dosyaları/[ay], Gelir Dosyaları/[ay], Sözleşmeler, Kiracı Bilgileri/[kiracı]}
// ve yıla bağlı olmayanlar için [mülk]/Alış ve Tapu. Yol belgenin bilgilerinden hesaplanır (docTargetPath).
const DOC_DIRS = {
  expense: 'Gider Dosyaları',
  income: 'Gelir Dosyaları',
  contract: 'Sözleşmeler',
  tenant: 'Kiracı Bilgileri',
  purchase: 'Alış ve Tapu',
  note: 'Notlar',
};
/** Mülk içi alt ekranlar (geri tuşu bunlardan mülk sayfasına döner) */
const SUB_VIEWS = ['mortgage', 'value', 'lease', 'leaseform', 'tenants', 'notlar'];
const DOC_OLD_DIRS = ['Masraf Belgeleri', 'Kiracı Bilgileri ve Sözleşmeler'];
const DOC_EXPENSE_DIR = DOC_DIRS.expense;
const DOC_CONTRACT_DIR = DOC_DIRS.contract;
const { AYLAR, periodMonths, periodLabel } = window.KiraExport;
const homeTypeName = p => {
  const t = HomeIcons.types.find(t => t.id === p.propertyType);
  return t ? L(t.label[0], t.label[1]) : '';
};

// ---------------- Yardımcılar ----------------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s =>
  String(s ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const uid = () =>
  crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
const pad = n => String(n).padStart(2, '0');
/* ---- Saat dilimleri (v0.2.4) ----
   Her evin bir saat dilimi var (ülkeden gelir, Mülk bilgilerinden değişir).
   todayISO(p): o evin yerel tarihi. todayISO(): telefonun tarihi. */
const TZ_DEFAULT = { TR: 'Europe/Istanbul', AU: 'Australia/Adelaide', US: 'America/New_York' };
const TZ_CHOICES = [
  ['Australia/Adelaide', 'Adelaide (Güney Avustralya)|Adelaide (South Australia)'],
  ['Australia/Sydney', 'Sidney / Melbourne|Sydney / Melbourne'],
  ['Australia/Perth', 'Perth'],
  ['Europe/Istanbul', 'Türkiye|Türkiye'],
  ['America/New_York', 'ABD Doğu (Florida, New York)|US Eastern (Florida, New York)'],
  ['America/Chicago', 'ABD Orta (Florida Panhandle, Chicago)|US Central (Florida Panhandle, Chicago)'],
  ['America/Denver', 'ABD Dağ (Denver)|US Mountain (Denver)'],
  ['America/Los_Angeles', 'ABD Batı (Los Angeles)|US Pacific (Los Angeles)'],
  ['Europe/London', 'Londra|London'],
  ['Europe/Berlin', 'Orta Avrupa (Berlin)|Central Europe (Berlin)'],
  ['UTC', 'UTC'],
];
/** Saat dilimi seçenekleri; '' = varsayılan (etiketi verilir) */
function tzOptions(sel, emptyLabel) {
  const list = [...TZ_CHOICES];
  if (sel && !list.some(([v]) => v === sel)) list.push([sel, sel]);
  return (
    (emptyLabel ? `<option value="" ${!sel ? 'selected' : ''}>${esc(emptyLabel)}</option>` : '') +
    list.map(([v, l]) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(mt(l))}</option>`).join('')
  );
}
/** Mülk başlığındaki yerel saat: "şu an 22:15 · Pzt" */
setInterval(() => {
  const el = document.getElementById('propClock'),
    p = el && propById(S.propOpen || S.propId);
  if (p) el.outerHTML = propClockHTML(p) || '<span id="propClock"></span>';
}, 30000);
function propClockHTML(p) {
  const tz = propTZ(p);
  if (tz === homeTZ()) return '';
  const at = new Date(),
    day = new Intl.DateTimeFormat(I18N.locale(), { timeZone: tz, weekday: 'short' }).format(at),
    diff = zoneDate(tz, at) === zoneDate(homeTZ(), at) ? '' : zoneDate(tz, at) < zoneDate(homeTZ(), at) ? L(' · dün', ' · yesterday') : L(' · yarın', ' · tomorrow');
  return `<div class="prop-clock small muted" id="propClock" data-tz="${esc(tz)}">🕐 ${L('Yerel saat', 'Local time')} ${zoneTime(tz, at)} · ${esc(day)}${diff}</div>`;
}
const validTZ = tz => {
  try {
    return !!tz && !!new Intl.DateTimeFormat('en-US', { timeZone: tz }).format();
  } catch {
    return false;
  }
};
const deviceTZ = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Australia/Adelaide';
/** Bulunduğun saat dilimi (Ayarlar): takvim olayları bu dilimde yazılır */
const homeTZ = () => {
  const t = typeof store === 'function' ? store('homeTZ') : null;
  return validTZ(t) ? t : deviceTZ();
};
const propTZ = p => (p && validTZ(p.tz) ? p.tz : TZ_DEFAULT[p?.country] || homeTZ());
/** Bir anın verilen dilimdeki parçaları: {y,m,d,hh,mm} */
function zoneParts(tz, at = new Date()) {
  const o = {};
  for (const x of new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(at))
    o[x.type] = x.value;
  return { y: +o.year, m: +o.month, d: +o.day, hh: +o.hour % 24, mm: +o.minute };
}
const zoneDate = (tz, at = new Date()) => {
  const z = zoneParts(tz, at);
  return `${z.y}-${pad(z.m)}-${pad(z.d)}`;
};
const zoneTime = (tz, at = new Date()) => {
  const z = zoneParts(tz, at);
  return `${pad(z.hh)}:${pad(z.mm)}`;
};
/** Dilimdeki yerel tarih+saati mutlak ana çevir (yaz saati dahil) */
function zonedToDate(date, time, tz) {
  const [y, m, d] = date.split('-').map(Number),
    [hh, mm] = (time || '00:00').split(':').map(Number),
    want = Date.UTC(y, m - 1, d, hh, mm);
  let t = want;
  for (let i = 0; i < 3; i++) {
    const z = zoneParts(tz, new Date(t));
    t += want - Date.UTC(z.y, z.m - 1, z.d, z.hh, z.mm);
  }
  return new Date(t);
}
const todayISO = p => {
  if (p && typeof p === 'object') return zoneDate(propTZ(p));
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const ymKey = (y, m) => `${y}-${pad(m)}`;
const fmtNum = n =>
  n === null || n === undefined || n === '' || isNaN(n)
    ? '–'
    : Number(n).toLocaleString(I18N.locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtMoney = (n, cur) => `${fmtNum(n)}\u00a0${CURS[cur]?.sym || cur}`; // bölünmez boşluk: simge alt satıra düşmesin
const fmtDate = iso =>
  iso ? (I18N.lang === 'en' ? iso.split('-').reverse().join('/') : iso.split('-').reverse().join('.')) : '';
const parseAmount = v => {
  if (v === null || v === undefined) return null;
  let s = String(v).trim().replace(/\s/g, '');
  if (!s) return null;
  // "1.234,56" (TR) veya "1234.56" ikisini de kabul et
  // Both separators: only accept complete three-digit groups before the decimal.
  if (s.includes(',') && s.includes('.')) {
    if (/^[+-]?\d{1,3}(,\d{3})+\.\d+$/.test(s)) s = s.replace(/,/g, '');
    else if (/^[+-]?\d{1,3}(\.\d{3})+,\d+$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
    else return NaN;
  } else if (/^[+-]?\d{1,3}([.,])\d{3}(?:\1\d{3})+$/.test(s)) s = s.replace(/[.,]/g, '');
  else s = s.replace(',', '.');
  const n = Number(s);
  return isFinite(n) ? n : NaN;
};
const r2 = x => Math.round(x * 100) / 100;
/** Tutar alanında basit hesap: "1250+340-25,5" → 1564,5. Sadece + ve − (eval yok). */
const evalAmount = v => {
  const s = String(v ?? '')
    .replace(/\s/g, '')
    .replace(/−/g, '-');
  if (!s) return null;
  if (!/^[+-]?[\d.,]+([+-][\d.,]+)*$/.test(s)) return parseAmount(s);
  const parts = s.match(/[+-]?[\d.,]+/g);
  let sum = 0;
  for (const part of parts) {
    const n = parseAmount(part.replace(/^[+-]/, ''));
    if (!Number.isFinite(n)) return NaN;
    sum += part.startsWith('-') ? -n : n;
  }
  return r2(sum);
};
const lastDay = (y, m) => new Date(y, m, 0).getDate();
const safeName = s =>
  String(s)
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 50);
function store(k, v) {
  try {
    if (v === undefined) return JSON.parse(localStorage.getItem(k));
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    return undefined;
  }
}

// ---------------- IndexedDB ----------------
const DB = {
  db: null,
  stores: ['props', 'recurring', 'tx', 'docs', 'rates', 'meta', 'reminders', 'loans'],
  open() {
    return new Promise((res, rej) => {
      const rq = indexedDB.open('kiraDefteri', 3);
      rq.onupgradeneeded = () => {
        for (const s of this.stores)
          if (!rq.result.objectStoreNames.contains(s)) rq.result.createObjectStore(s, { keyPath: 'id' });
      };
      rq.onsuccess = () => {
        this.db = rq.result;
        res();
      };
      rq.onerror = () => rej(rq.error);
    });
  },
  tx(store, mode = 'readonly') {
    return this.db.transaction(store, mode).objectStore(store);
  },
  all(store) {
    return new Promise((res, rej) => {
      const r = this.tx(store).getAll();
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  },
  get(store, id) {
    return new Promise((res, rej) => {
      const r = this.tx(store).get(id);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  },
  async put(store, obj, restore = false) {
    if (store === 'tx') {
      normalizeMoney(store, obj);
      await guardEntries([obj], restore);
    }
    return new Promise((res, rej) => {
      const r = this.tx(store, 'readwrite').put(obj);
      r.onsuccess = () => res(obj);
      r.onerror = () => rej(r.error);
    });
  },
  async insertAll(store, records, { replace = false } = {}) {
    if (store === 'tx') {
      records.forEach(r => normalizeMoney(store, r));
      await guardEntries(records);
    }
    await this.insertRaw(store, records, replace);
    if (store === 'tx') FX.schedule();
    if (['tx', 'props', 'loans'].includes(store) && records.some(r => r.deleted || store === 'props'))
      await purgeOrphanDocs();
  },
  insertRaw(store, records, replace) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(store, 'readwrite');
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || new Error('Kayıtlar eklenemedi.'));
      const target = tx.objectStore(store);
      for (const record of records) {
        if (replace) target.put(record);
        else target.add(record);
      }
    });
  },
  clear(store) {
    return new Promise((res, rej) => {
      const r = this.tx(store, 'readwrite').clear();
      r.onsuccess = () => res();
      r.onerror = () => rej(r.error);
    });
  },
};
// Kayıt kaydet (zaman damgasıyla)
async function save(storeName, obj) {
  obj.updatedAt = Date.now();
  normalizeMoney(storeName, obj);
  await DB.put(storeName, obj);
  if (storeName === 'props' || (obj.deleted && !['docs', 'rates', 'meta'].includes(storeName)))
    await purgeOrphanDocs();
  await loadAll();
  if (storeName !== 'rates') {
    Sync.schedule();
    GoogleRem.schedule();
  }
  if (storeName === 'tx') FX.schedule();
  return obj;
}
const who = () => store('who') || (PCloud.conf.email ? PCloud.conf.email.split('@')[0] : 'Ben');
async function softDelete(storeName, obj) {
  return save(storeName, { ...obj, deleted: true });
}

// ---------------- Para (kuruş hassasiyeti) ----------------
/** Tutarlar kuruşa yuvarlanır, toplamlar tam sayı kuruşla yapılır: kayan nokta artığı birikmez. */
const Money = {
  cents: x => Math.round((+x || 0) * 100 + (x < 0 ? -1e-9 : 1e-9)),
  round: x => Money.cents(x) / 100,
  add: (a, b) => (Money.cents(a) + Money.cents(b)) / 100,
  sum: (list, f = x => x) => list.reduce((s, x) => s + Money.cents(f(x)), 0) / 100,
};
const MONEY_FIELDS = ['amount', 'interest', 'principal', 'closing', 'expected', 'estimate'];
function normalizeMoney(storeName, obj) {
  if (storeName !== 'tx' || !obj) return obj;
  for (const k of MONEY_FIELDS) if (typeof obj[k] === 'number' && isFinite(obj[k])) obj[k] = Money.round(obj[k]);
  return obj;
}

// Bellekteki kopya
const D = { props: [], recurring: [], tx: [], taxes: [], docs: [], reminders: [] };
/** Veri sürümü: her yüklemede artar. Pencere nasıl kapanırsa kapansın, arkadaki ekran eski veriyle çizilmişse yenilenir. */
let dataRev = 0,
  drawnRev = 0;
async function loadAll() {
  dataRev++;
  for (const s of ['props', 'recurring', 'tx', 'reminders', 'loans'])
    D[s] = (await DB.all(s)).filter(x => !x.deleted);
  const validDate = x => Mortgage.valid(x.date);
  D.invalid = D.tx.filter(x => !validDate(x));
  D.tx = D.tx.filter(validDate);
  D.taxes = D.tx.filter(x => x.type === 'foreign-tax');
  D.tx = D.tx.filter(x => x.type !== 'foreign-tax');
  // belgelerin blob'larını belleğe almıyoruz
  D.docs = (await DB.all('docs'))
    .filter(x => !x.deleted)
    .map(({ blob, ...m }) => ({ ...m, hasBlob: !!blob }));
  D.props.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name, 'tr'));
  D.recurring = leaseRules(D.props, D.recurring);
  Loans.refresh();
}
const propById = id => D.props.find(p => p.id === id);

// ---------------- Kurlar ----------------
/* Şimdilik Avrupa Merkez Bankası verisi (Frankfurter). Cloudflare Worker hazır olunca
   Ayarlar > Kur adresi doldurulur: USD→AUD için RBA, TL→AUD için TCMB×RBA çapraz. */
const rateTimeout = () => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(9000) : undefined);
const Rates = {
  async forDay(date) {
    const today = todayISO();
    const q = date;
    const cacheId = 'd:' + q;
    const cached = await DB.get('rates', cacheId);
    if (cached) return cached;
    const endpoint = PCloud.bridge();
    let rec;
    if (endpoint) {
      try {
        const r = await fetch(`${endpoint.replace(/\/$/, '')}/rates?date=${q}`, { signal: rateTimeout() });
        if (r.ok) {
          const j = await r.json();
          if (j.USD_AUD && j.TRY_AUD)
            rec = {
              id: cacheId,
              date: j.date,
              USD: j.USD_AUD,
              TRY: j.TRY_AUD,
              source: j.source || 'Kur servisi',
            };
        }
      } catch {}
    }
    if (!rec) {
      const r = await fetch(`https://api.frankfurter.dev/v1/${q}?base=USD&symbols=AUD,TRY`, { signal: rateTimeout() });
      if (!r.ok) throw new Error('Kur alınamadı (' + r.status + ')');
      const j = await r.json();
      rec = { id: cacheId, date: j.date, USD: j.rates.AUD, TRY: j.rates.AUD / j.rates.TRY, source: 'ECB' };
    }
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(rec.date) ||
      rec.date > date ||
      !Number.isFinite(rec.USD) ||
      rec.USD <= 0 ||
      !Number.isFinite(rec.TRY) ||
      rec.TRY <= 0
    )
      return null;
    if (date < today || rec.date === date) await DB.put('rates', rec);
    return rec;
  },
  /** {rate, source, rateDate} ya da null (çevrimdışı) */
  async get(currency, date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > addDays(todayISO(), 1)) return null;
    if (currency === 'AUD') return { rate: 1, source: '-', rateDate: date };
    // Bağlantı tek seferde olmazsa kısa aralıklarla iki kez daha dener
    for (const wait of [0, 700, 1800]) {
      if (wait) {
        if (navigator.onLine === false) break;
        await new Promise(r => setTimeout(r, wait));
      }
      try {
        const d = await this.forDay(date);
        if (!d || !Number.isFinite(d[currency]) || d[currency] <= 0) return null;
        return {
          rate: Number(d[currency].toFixed(6)),
          source: `${d.source} ${fmtDate(d.date)}`,
          rateDate: d.date,
        };
      } catch (e) {
        console.warn(e);
      }
    }
    this.later();
    return null;
  },
  /** Birden çok gün: aynı anda en fazla 4 istek */
  async many(currency, dates) {
    const out = new Map(),
      list = [...new Set(dates)];
    const work = async () => {
      while (list.length) {
        const d = list.shift();
        out.set(d, await this.get(currency, d));
      }
    };
    await Promise.all([work(), work(), work(), work()]);
    return out;
  },
  /** Alınamayan kurlar arka planda tamamlanır (20 sn, 1 dk, 5 dk sonra) */
  _n: 0,
  later() {
    if (this._t || this._n >= 3) return;
    this._t = setTimeout(async () => {
      this._t = null;
      this._n++;
      try {
        if (await fillMissingRates()) this._n = 0;
      } catch (e) {
        console.warn(e);
      }
    }, [20000, 60000, 300000][this._n]);
  },
};

// ---------------- Dönem ----------------
const S = {
  view: 'ozet',
  taxOwners: store('taxOwners') || {},
  period: store('period') || { kind: 'cal', year: new Date().getFullYear() },
  propId: store('lastHome') || null,
  monthIdx: null,
  ozMode: store('ozMode') || 'real',
  ozFilter: store('ozFilter') || 'all',
  propOpen: null,
};
function setPeriod(kind, year) {
  S.period = { kind, year: +year };
  store('period', S.period);
  S.monthIdx = null;
  render();
}
/** Apple takvimi gibi kaydırmalı yıl seçici: solda tür, sağda yıl çarkı */
function openPeriodPicker() {
  const y = new Date().getFullYear();
  const first = Math.min(
    y - 3,
    S.period.year,
    ...D.loans.map(l => +l.start.slice(0, 4)),
    ...D.tx.map(t => +t.date.slice(0, 4)).filter(Boolean),
  );
  let kind = S.period.kind;
  const years = [];
  for (let k = Math.max(y + 5, S.period.year); k >= Math.max(1900, first); k--) years.push(k);
  const label = k => (kind === 'fy' ? periodLabel({ kind: 'fy', year: k }) : String(k));
  openModal(
    `<div class="spread"><h3>Dönem</h3><button class="link" id="ppClose">Kapat</button></div>
    <div class="seg" id="ppKind"><button data-k="cal">Takvim yılı</button><button data-k="fy">AU mali yılı (Tem–Haz)</button></div>
    <div class="wheel-wrap"><div class="wheel" id="ppWheel" tabindex="0" role="listbox" aria-label="Yıl"></div><div class="wheel-lens" aria-hidden="true"></div></div>
    <button class="btn primary block" id="ppOk" style="margin-top:12px">Tamam</button>`,
    el => {
      const wheel = $('#ppWheel', el);
      const H = 52;
      const draw = sel => {
        wheel.innerHTML = `<div class="wheel-pad"></div>${years.map(k => `<div class="wheel-item" role="option" aria-selected="false" id="yr-${k}" data-y="${k}">${esc(label(k))}</div>`).join('')}<div class="wheel-pad"></div>`;
        $$('#ppKind button', el).forEach(b => b.classList.toggle('on', b.dataset.k === kind));
        const idx = Math.max(0, years.indexOf(sel));
        wheel.scrollTop = idx * H;
        mark();
        $$('.wheel-item', wheel).forEach(
          (it, i) => (it.onclick = () => wheel.scrollTo({ top: i * H, behavior: 'smooth' })),
        );
      };
      const current = () => years[Math.min(years.length - 1, Math.max(0, Math.round(wheel.scrollTop / H)))];
      const mark = () => {
        const c = current();
        wheel.setAttribute('aria-activedescendant', 'yr-' + c);
        $$('.wheel-item', wheel).forEach(it => {
          const distance = Math.min(2, Math.abs(years.indexOf(+it.dataset.y) - years.indexOf(c)));
          it.dataset.distance = distance;
          it.classList.toggle('is-selected', distance === 0);
          it.setAttribute('aria-selected', String(distance === 0));
        });
      };
      wheel.onscroll = () => mark();
      wheel.onkeydown = e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          wheel.scrollBy({ top: e.key === 'ArrowDown' ? H : -H });
        }
        if (e.key === 'Enter') $('#ppOk', el).click();
      };
      $$('#ppKind button', el).forEach(
        b =>
          (b.onclick = () => {
            const c = current();
            kind = b.dataset.k;
            draw(c);
          }),
      );
      draw(S.period.year);
      requestAnimationFrame(mark);
      $('#ppClose', el).onclick = closeModal;
      $('#ppOk', el).onclick = () => {
        const c = current();
        closeModal();
        setPeriod(kind, c);
      };
    },
  );
}
function buildPeriodSelect() {
  $('#periodBtn').onclick = openPeriodPicker;
  $('#periodBtn').textContent = periodLabel(S.period);
}

// ---------------- Tekrarlayan kayıtlar ----------------
/** Onay bekleyenler: vadesi gelmiş tekrarlayan aylar + tarihi gelmiş onaysız kayıtlar */
function dueItems(period = S.period) {
  const local = new Map(D.props.map(p => [p.id, todayISO(p)])),
    latest = [...local.values()].sort().at(-1) || todayISO(),
    keys = new Set(periodMonths(period).map(m => ymKey(m.y, m.m))),
    out = [];
  for (const k of keys) {
    if (k > latest.slice(0, 7)) continue;
    for (const x of plannedForMonth(k)) {
      const today = local.get(x.p.id);
      if (x.dueDate > today) continue;
      out.push({
        ...x,
        kind: 'rec',
        type: x.r.type,
        desc: x.r.desc,
        amount: x.r.amount,
        late: x.dueDate < today,
      });
    }
  }
  for (const t of D.tx) {
    const today = local.get(t.propertyId);
    if (!t.pending || t.possibleDuplicate || !today || t.date > today || !keys.has(t.date.slice(0, 7))) continue;
    const p = propById(t.propertyId);
    if (p)
      out.push({
        kind: 'tx',
        t,
        p,
        key: t.recurPeriod || t.date.slice(0, 7),
        dueDate: t.date,
        type: t.type,
        desc: t.desc,
        amount: t.amount,
        late: t.date < today,
      });
  }
  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}
function remainingInstallments(r) {
  if (!r.end) return null;
  const now = new Date();
  let y = now.getFullYear(),
    m = now.getMonth() + 1;
  let n = 0;
  let guard = 0;
  while (ymKey(y, m) <= r.end && guard++ < 1200) {
    if (recurrenceAt(r, ymKey(y, m)) && !occTaken(r, ymKey(y, m))) n++;
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
    if (n > 600) break;
  }
  return n;
}

/** Kayıtların dönem dizini: aynı ayın ikinci kez kaydedilmesini hızlıca yakalar */
let txIdx = null;
function txIndex() {
  if (txIdx && txIdx.ref === D.tx && txIdx.len === D.tx.length) return txIdx;
  const rec = new Map(),
    rent = new Map(),
    add = (m, key, t) => (m.has(key) ? m.get(key).push(t) : m.set(key, [t]));
  for (const t of D.tx) {
    if (t.recurringId && t.recurPeriod) add(rec, t.recurringId + '|' + t.recurPeriod, t);
    if (t.type === 'in' && t.category === 'Kira') add(rent, t.propertyId + '|' + (t.recurPeriod || t.date.slice(0, 7)), t);
  }
  return (txIdx = { ref: D.tx, len: D.tx.length, rec, rent });
}
/** Bu ayın kaydı zaten var mı? Kirada: o evde o aya ait kira (elle girilmiş bile olsa) varsa ikinci kira çıkmaz;
 *  yalnız aynı ayda biten/başlayan başka sözleşmenin kendi kirası sayılmaz. */
const occTaken = (r, k) => occTx(r, k).length > 0 || !!(r.leaseId && r.lease && rentMark(propById(r.propertyId), r.lease, k));
function occTx(r, k) {
  const x = txIndex(),
    own = x.rec.get(r.id + '|' + k);
  if (own) return own;
  if (!r.leaseId) return [];
  return [-1, 0, 1].flatMap(n =>
    (x.rent.get(r.propertyId + '|' + addMonthKey(k, n)) || []).filter(t => {
      // Elle girilmiş kira: yattığı güne göre hangi ayın kirasıysa o ay
      if (!t.recurringId) return (t.recurPeriod || rentKeyOfDate(r.lease, t.date)) === k;
      if (n) return false;
      const o = D.recurring.find(y => y.id === t.recurringId && y.leaseId && y.leaseId !== r.leaseId);
      return !(o && recurrenceAt(o, k));
    }),
  );
}
/** Vadesi gelmiş kalemlerin toplu/tekil kaydı buradan geçer. Kimlik "kalem + ay"dan üretilir:
 *  iki kez basılsa ya da iki cihazdan girilse bile tek kayıt oluşur. */
const recTxId = (rid, k) => ('rt_' + rid + '_' + k).slice(0, 128);
/** Kira ayı sonradan kaymış bir kayıt bu kimliği tutuyorsa üstüne yazma, sıradaki boş kimliği ver */
function freeRecTxId(rid, k) {
  for (const z of ['', '_b', '_c', '_d']) {
    const id = ('rt_' + rid + '_' + k).slice(0, 126) + z,
      x = D.tx.find(t => t.id === id);
    if (!x || (x.recurringId === rid && x.recurPeriod === k)) return id;
  }
  return uid();
}
const occSaving = new Set();
async function saveOccurrences(items, { date, early } = {}) {
  const fresh = items.filter(x => !occTaken(x.r, x.key) && !occSaving.has(x.r.id + '|' + x.key)),
    keys = fresh.map(x => x.r.id + '|' + x.key);
  keys.forEach(k => occSaving.add(k));
  try {
    const rows = [];
    for (const x of fresh) rows.push({ x, d: date || tickDate(x.p, x.dueDate) });
    const rates = new Map();
    for (const cur of new Set(rows.map(y => y.x.p.currency)))
      for (const [d, v] of await Rates.many(cur, rows.filter(y => y.x.p.currency === cur).map(y => y.d))) rates.set(cur + d, v);
    // Kur beklenirken başka yerden girilmiş olabilir: yazmadan hemen önce tekrar bak
    const recs = rows
      .filter(y => !occTaken(y.x.r, y.x.key))
      .map(({ x, d }) => {
        const r = rates.get(x.p.currency + d);
        return {
          id: freeRecTxId(x.r.id, x.key),
          type: x.r.type,
          propertyId: x.p.id,
          currency: x.p.currency,
          date: d,
          category: x.r.category,
          desc: x.r.desc,
          amount: x.r.amount,
          rate: r ? r.rate : null,
          rateSource: r ? r.source : '',
          rateDate: r ? r.rateDate : '',
          recurringId: x.r.id,
          recurPeriod: x.key,
          pending: false,
          ...(early ? { early: true } : {}),
          createdBy: who(),
          confirmedBy: who(),
          updatedAt: Date.now(),
        };
      });
    if (recs.length) {
      await guardEntries(recs);
      await DB.insertAll('tx', recs.map(r => normalizeMoney('tx', r)), { replace: true });
      await loadAll();
      Sync.schedule();
      GoogleRem.schedule();
      FX.schedule();
    }
    const noRate = recs.filter(r => !r.rate).length;
    if (noRate) Rates.later();
    return { n: recs.length, noRate, skipped: items.length - recs.length };
  } finally {
    keys.forEach(k => occSaving.delete(k));
  }
}
/** Aynı kalemin aynı ayı iki kez girilmişse fazlaları (belgesi olan ya da eski olan kalır) */
function duplicateTx() {
  const out = [];
  for (const list of txIndex().rec.values()) {
    const live = list.filter(t => !t.pending && !t.sharedId && !t.loanId && !t.part);
    if (live.length < 2) continue;
    const same = live.filter(t => t.amount === live[0].amount && t.type === live[0].type);
    if (same.length < 2) continue;
    const score = t => (D.docs.some(d => d.txId === t.id) ? 0 : 1);
    same.sort((a, b) => score(a) - score(b) || (a.updatedAt || 0) - (b.updatedAt || 0));
    out.push(...same.slice(1));
  }
  return out;
}
function duplicateAlertHTML() {
  const d = duplicateTx();
  if (!d.length) return '';
  const names = [...new Set(d.map(t => propById(t.propertyId)?.name))].filter(Boolean).join(', ');
  return `<div class="alert" id="dupAlert"><div><b>${L(`${d.length} çift kayıt var`, `${d.length} duplicate entries`)}</b> · ${esc(names)}</div><button class="btn small" id="dupClean">${L('Fazlaları sil', 'Remove extras')}</button></div>`;
}
function bindDuplicateAlert() {
  $('#dupClean') &&
    ($('#dupClean').onclick = async () => {
      const d = duplicateTx();
      if (!(await confirmBox(L(`Aynı ayın ikinci kez girilmiş ${d.length} kaydı silinsin mi? Her aydan bir tane kalır.`, `Delete ${d.length} entries recorded twice? One per month stays.`)))) return;
      await guardEntries(d);
      await DB.insertAll('tx', d.map(t => ({ ...t, deleted: true, updatedAt: Date.now() })), { replace: true });
      await loadAll();
      Sync.schedule();
      toast(L(`${d.length} çift kayıt silindi`, `${d.length} duplicates removed`));
      render();
    });
}

/** Bir ayın henüz kayda dönmemiş tekrarlayan kalemleri (planlı / bekleyen). key: 'YYYY-MM' */
function plannedForMonth(k, propId) {
  const [y, m] = k.split('-').map(Number);
  const out = [];
  for (const r of D.recurring) {
    if (r.active === false || (propId && r.propertyId !== propId)) continue;
    const p = propById(r.propertyId);
    if (!p) continue;
    if (p.archived || (r.leaseId && !isRental(p))) continue;
    // Kirada para, ait olduğu aydan önceki ya da sonraki ayda yatabilir: burada yatacağı aya bakılır
    for (const key of r.leaseId ? [addMonthKey(k, -1), k, addMonthKey(k, 1)] : [k]) {
      const occ = recurrenceAt(r, key);
      if (!occ || (r.leaseId && occ.date.slice(0, 7) !== k) || occTaken(r, key)) continue;
      out.push({ r: occ.r, p, key, dueDate: occ.date });
    }
  }
  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.r.desc.localeCompare(b.r.desc, 'tr'));
}
/** Dönemin tamamında beklenen (henüz onaylanmamış) kalemler; tahmini kurla */
function plannedInPeriod(period, propId) {
  const out = [];
  for (const mo of periodMonths(period)) {
    const k = ymKey(mo.y, mo.m);
    for (const x of plannedForMonth(k, propId)) out.push({ ...x, rate: Forecast.rate(x.p.currency, k) });
  }
  return out;
}

// ---------------- Kur tahmini ----------------
/* Son 12 ayın ECB kurlarından aylık ortalamalar; son kur, Kur ekranındaki tahminle (Scen.worth) ileriye taşınır.
   Sadece gösterim ve Excel TAHMİN sayfası içindir: kayda asla tahmini kur yazılmaz. */
const Forecast = {
  data: store('forecast') || null,
  loading: null,
  months: 12,
  fresh() {
    return this.data && this.data.fetched === todayISO();
  },
  async load() {
    if (this.fresh() || this.loading) return this.loading;
    this.loading = (async () => {
      try {
        const end = todayISO();
        const start = addDays(end, -380);
        const r = await fetch(`https://api.frankfurter.dev/v1/${start}..${end}?base=USD&symbols=AUD,TRY`);
        if (!r.ok) throw new Error(r.status);
        const j = await r.json();
        const byMonth = {};
        for (const [d, v] of Object.entries(j.rates || {})) {
          if (!(v.AUD > 0 && v.TRY > 0)) continue;
          const k = d.slice(0, 7);
          byMonth[k] ||= { USD: [], TRY: [] };
          byMonth[k].USD.push(v.AUD);
          byMonth[k].TRY.push(v.AUD / v.TRY);
        }
        const keys = Object.keys(byMonth).sort();
        if (keys.length < 3) throw new Error('az veri');
        const avg = a => a.reduce((s, x) => s + x, 0) / a.length;
        const monthly = {};
        for (const k of keys) monthly[k] = { USD: avg(byMonth[k].USD), TRY: avg(byMonth[k].TRY) };
        const lastDates = Object.keys(j.rates).sort();
        const lastDay = lastDates[lastDates.length - 1];
        const lv = j.rates[lastDay];
        this.data = {
          fetched: todayISO(),
          base: lastDay.slice(0, 7),
          last: { USD: lv.AUD, TRY: lv.AUD / lv.TRY },
          monthly,
        };
        store('forecast', this.data);
        if (['kayit', 'ozet'].includes(S.view) && $('#modal').classList.contains('hidden')) softRender();
      } catch (e) {
        console.warn('Kur tahmini alınamadı', e);
      } finally {
        this.loading = null;
      }
    })();
    return this.loading;
  },
  /** Ay için ≈ kur (AUD karşılığı). Geçmiş ay: o ayın ortalaması; gelecek: son kur, Kur ekranındaki tahmin yolunda (i: senaryo, kayıtlar için ortalama) */
  rate(currency, k, i = 1) {
    if (currency === 'AUD') return 1;
    const d = this.data;
    if (!d || !d.last?.[currency]) return null;
    if (d.monthly?.[k]?.[currency] && k < todayISO().slice(0, 7)) return d.monthly[k][currency];
    const [by, bm] = d.base.split('-').map(Number);
    const [y, m] = k.split('-').map(Number);
    const n = Math.max(0, (y - by) * 12 + (m - bm));
    return d.last[currency] * Scen.worth(currency, 'AUD', n / 12, i);
  },
  note(i = 1) {
    if (!this.data) return '';
    const pc = c => (v => `${c === 'TRY' ? 'TL' : c} ${v >= 0 ? '+' : '−'}${pctTxt(Math.abs(v), 1)}`)((Scen.worth(c, 'AUD', 1, i) - 1) * 100);
    return L(
      `≈ tahmini kur: bugünkü kur, beklenen enflasyon farkıyla ilerler (AUD karşısında yılda ${pc('USD')}, ${pc('TRY')})`,
      `≈ estimated rate: today’s rate moved by the expected inflation gap (a year against AUD: ${pc('USD')}, ${pc('TRY')})`,
    );
  },
};

// ---------------- Toplamlar ----------------
function txInPeriod(propId, period = S.period, withPending = false) {
  const keys = new Set(periodMonths(period).map(m => ymKey(m.y, m.m)));
  return D.tx.filter(
    t => (withPending || !t.pending) && (!propId || t.propertyId === propId) && keys.has(t.date.slice(0, 7)),
  );
}
function sums(list) {
  const s = { in: 0, out: 0, inA: 0, outA: 0, missingRate: 0, acq: 0 };
  for (const t of list) {
    if (t.amount === null || t.amount === undefined) continue;
    if (Categories.isAcq(t)) {
      s.acq = Money.add(s.acq, t.amount);
      continue;
    }
    s[t.type] = Money.add(s[t.type], t.amount);
    if (t.currency === 'AUD' || t.rate > 0) s[t.type + 'A'] = Money.add(s[t.type + 'A'], t.amount * (t.currency === 'AUD' ? 1 : t.rate));
    else s.missingRate++;
  }
  return s;
}

// ---------------- Arayüz altyapısı ----------------
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.add('hidden'), ms);
}
/* ---------- Standart pencere ----------
   Üstte sabit: ‹ Geri + başlık. Ortada kayan içerik. Altta sabit: Sil solda, Kaydet sağda.
   Pencereler yalnız başlık (h3), kapatma düğmesi (Kapat/Vazgeç) ve düğme satırını yazar; yerleşim burada yapılır. */
let modalBack = null,
  pendingBack = null;
/** Pencereden açılan pencerede Geri, öncekine dönsün */
const withBack = (reopen, open) => {
  pendingBack = reopen;
  try {
    return open();
  } finally {
    pendingBack = null;
  }
};
const isQuestion = body => !!$('#cNo', body);
function frameModal(body) {
  body.classList.toggle('framed', !isQuestion(body));
  if (isQuestion(body)) return;
  const h = $('h3', body),
    buttons = $$('button', body),
    foot =
      $$('.formfoot', body).at(-1) ||
      (z => (z?.matches('.row') && $('.btn.primary, .btn.danger', z) ? z : null))(body.lastElementChild) ||
      null,
    back = buttons.find(b => /^(Kapat|Vazgeç|Geri|Close|Cancel|Back)$/.test(b.textContent.trim())) || document.createElement('button'),
    head = document.createElement('div');
  if (!back.isConnected) back.onclick = () => requestCloseModal();
  head.className = 'm-head';
  back.type = 'button';
  back.className = 'back-btn m-back';
  back.textContent = '‹ ' + L('Geri', 'Back');
  const wrap = h?.parentElement?.matches('.spread') ? h.parentElement : null,
    side = wrap ? [...wrap.children].filter(x => x !== h && x !== back) : [];
  head.append(back);
  if (h) head.append(h);
  head.append(...side);
  wrap?.remove();
  body.prepend(head);
  // Kaydedilmemiş değişiklik varsa önce sorar; başka pencereden açıldıysa oraya döner
  back.addEventListener(
    'click',
    e => {
      if (body.dataset.dirty === '1' && !window.confirm(L('Kaydedilmemiş değişiklikler silinsin mi?', 'Discard unsaved changes?'))) return e.stopImmediatePropagation();
      body.dataset.dirty = '';
      if (!modalBack) return;
      e.stopImmediatePropagation();
      const f = modalBack;
      closeModal();
      f();
    },
    true,
  );
  if (!foot) return;
  foot.classList.add('m-foot');
  foot.removeAttribute('style');
  $$(':scope > span:empty', foot).forEach(x => x.remove());
  if ($('button', foot)) body.append(foot);
  else foot.remove();
}
/** Geri tuşu / kenardan kaydırma: pencere açıkken yalnız pencere kapanır */
function modalStepBack() {
  const body = $('#modalBody');
  ($('#cNo', body) || $('.m-back', body))?.click();
}
/** Klavye açıkken pencere ve alt çubuk klavyenin üstünde kalsın */
const typingIn = () => !!document.activeElement?.matches?.('input, textarea, select');
let idleSize = { w: 0, h: 0 };
/** Klavyenin kapladığı yükseklik. iPhone'da klavye açılınca innerHeight da küçülebiliyor;
    bu yüzden yazılmıyorken ölçülen boy da hesaba katılır. */
function keyboardGap(v) {
  const now = Math.max(window.innerHeight, document.documentElement.clientHeight);
  if (!typingIn() || idleSize.w !== window.innerWidth) idleSize = { w: window.innerWidth, h: now };
  return Math.max(now, idleSize.h) - v.height;
}
/** Yazılan kutu başlığın ya da alt düğmelerin arkasında kaldıysa pencerenin içinde ortaya getir */
function showFocused() {
  const el = document.activeElement,
    s = $('#modalBody');
  if (!typingIn() || !s?.contains(el)) return;
  const r = el.getBoundingClientRect(),
    b = s.getBoundingClientRect(),
    top = Math.max(b.top, $('.m-head', s)?.getBoundingClientRect().bottom ?? b.top),
    bottom = Math.min(b.bottom, $('.m-foot', s)?.getBoundingClientRect().top ?? b.bottom);
  if (r.top < top || r.bottom > bottom) s.scrollTop += (r.top + r.bottom) / 2 - (top + bottom) / 2;
}
function fitKeyboard() {
  const v = window.visualViewport,
    m = $('#modal');
  if (!v || !m) return;
  const full = Math.max(window.innerHeight, document.documentElement.clientHeight),
    kb = v.scale > 1.05 ? 0 : Math.max(0, Math.round(full - v.height - v.offsetTop)),
    gap = keyboardGap(v),
    was = m.style.height,
    on = v.scale <= 1.05 && gap > 80;
  m.classList.toggle('kb', on);
  m.style.top = on ? v.offsetTop + 'px' : '';
  m.style.height = on ? v.height + 'px' : '';
  m.style.bottom = on ? 'auto' : '';
  document.documentElement.style.setProperty('--kb', (on ? kb : 0) + 'px');
  if (on && was !== m.style.height) showFocused();
  settleBars();
}
/** iPhone: klavye kapandıktan sonra ekran kaymış kalabiliyor; sabit çubuklar da onunla yukarı kayıyor.
    Önce sayfayı bir piksel oynatıp düzelttir, yine kaymışsa çubukları kayma kadar geri indir. */
const barShift = () => {
  const v = window.visualViewport;
  if (!v || v.scale > 1.05 || (typingIn() && keyboardGap(v) > 80)) return 0;
  return v.offsetTop > 1 ? Math.round(v.offsetTop) : 0;
};
const setBars = px => {
  document.documentElement.style.setProperty('--vv', px + 'px');
  document.documentElement.classList.toggle('vv-shift', px > 0);
};
let barTimer = 0;
function settleBars(nudge = false) {
  clearTimeout(barTimer);
  if (!barShift()) setBars(0);
  barTimer = setTimeout(() => {
    if ((nudge || barShift()) && !document.body.classList.contains('modal-active') && !document.activeElement?.matches?.('input, textarea, select')) {
      const y = window.scrollY;
      window.scrollTo(0, y > 0 ? y - 1 : 1);
      window.scrollTo(0, y);
    }
    requestAnimationFrame(() => setBars(barShift()));
  }, 350);
}
window.visualViewport?.addEventListener('resize', fitKeyboard);
window.visualViewport?.addEventListener('scroll', fitKeyboard);
// iPhone bazen klavye açılırken olay göndermiyor ya da eski ölçüyle gönderiyor: açılış bitene kadar yeniden ölç
if (window.visualViewport && matchMedia('(pointer: coarse)').matches) document.addEventListener('focusin', e => e.target.matches?.('input, textarea') && [120, 350, 700, 1200].forEach(t => setTimeout(fitKeyboard, t)));
if (window.visualViewport && matchMedia('(pointer: coarse)').matches) document.addEventListener('focusout', e => e.target.matches?.('input, textarea') && settleBars(true));
function openModal(html, onMount) {
  const m = $('#modal');
  $('#modalBody').innerHTML = html;
  modalBack = pendingBack;
  pendingBack = null;
  frameModal($('#modalBody'));
  Help.modal($('#modalBody'));
  m.classList.remove('hidden');
  document.body.classList.add('modal-active');
  $('#modalBody').scrollTop = 0;
  $('#modalBody').dataset.dirty = '';
  $('#modalBody').oninput = e => {
    if (e.target.closest('.mlform') || $('.m-foot', m)) $('#modalBody').dataset.dirty = '1';
  };
  $('#modalBody').onchange = e => {
    if (e.target.closest('.mlform') || $('.m-foot', m)) $('#modalBody').dataset.dirty = '1';
  };
  m.onclick = e => {
    if (e.target === m && !$('#cNo', m)) requestCloseModal();
  };
  onMount && onMount($('#modalBody'));
}
function closeModal() {
  if (!$('#modal').classList.contains('hidden'))
    setTimeout(() => {
      if (drawnRev !== dataRev && $('#modal').classList.contains('hidden')) render();
    }, 60);
  $('#modal').classList.add('hidden');
  modalBack = null;
  document.body.classList.remove('modal-active');
  $('#modalBody').innerHTML = '';
  $('#modalBody').dataset.dirty = '';
}
function requestCloseModal() {
  if (
    $('#modalBody').dataset.dirty === '1' &&
    !window.confirm(L('Kaydedilmemiş değişiklikler silinsin mi?', 'Discard unsaved changes?'))
  )
    return false;
  closeModal();
  return true;
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('#modal').classList.contains('hidden') && !$('#cNo', $('#modal')))
    requestCloseModal();
});
function confirmBox(msg) {
  return new Promise(res => {
    openModal(
      `<h3>${esc(msg)}</h3><div class="row" style="justify-content:flex-end;margin-top:14px">
      <button class="btn" id="cNo">Vazgeç</button><button class="btn primary" id="cYes">Evet</button></div>`,
      el => {
        $('#cNo', el).onclick = () => {
          closeModal();
          res(false);
        };
        $('#cYes', el).onclick = () => {
          closeModal();
          res(true);
        };
      },
    );
  });
}
async function deliver(blob, filename) {
  const file = new File([blob], filename, { type: blob.type });
  const isIOS =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOS && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/** Sayfadaki bir kutuya yazılıyor ya da kaydırıcı tutuluyor mu */
function editingView() {
  const v = $('#view'),
    a = document.activeElement;
  return (
    (v.contains(a) && a.matches('textarea, input:not([type=range], [type=checkbox], [type=radio], [type=file], [type=button])')) ||
    !!$('input[type=range][data-hold="1"]', v)
  );
}
let softTimer = 0;
/** Arka plan işleri (eşitleme, kur) için çizim: yazılan kutuyu silmesin, klavyeyi kapatmasın; iş bitince çizer */
function softRender() {
  clearTimeout(softTimer);
  if (S.view === 'leaseform' && S.leaseDirty) return;
  if (editingView() || !$('#modal').classList.contains('hidden')) softTimer = setTimeout(softRender, 1000);
  else render();
}
function render() {
  clearTimeout(softTimer);
  drawnRev = dataRev;
  document.documentElement.dataset.countryAccent = store('countryAccent') === false ? 'off' : 'on';
  cleanupCardDrag();
  const records = ['kayit', 'tekrar', 'ortak', ...SUB_VIEWS].includes(S.view);
  const inside =
    (S.view === 'kayit' && S.propOpen) || ['tekrar', 'amort', ...SUB_VIEWS].includes(S.view);
  document.documentElement.dataset.country = inside
    ? Countries.normalize(propById(S.propOpen || S.propId)?.country) || ''
    : S.view === 'vergi'
      ? S.taxCountry || 'AU'
      : '';
  $('#periodBtn').textContent = periodLabel(S.period) + (S.period.kind === 'fy' ? '' : '');
  $$('.tabbar button').forEach(b => {
    const active = b.dataset.view === S.view || (records && b.dataset.view === 'kayit') || (S.view === 'amort' && b.dataset.view === 'yatirim');
    b.classList.toggle('active', active);
    if (active) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  const v = $('#view');
  $('.tabbar .notice-dot')?.remove();
  if (!D.props.length && S.view !== 'ayar') {
    v.innerHTML = viewWelcome();
    bindWelcome();
    return;
  }
  ({
    value: valueView,
    lease: leaseView,
    leaseform: leaseFormView,
    tenants: tenantsView,
    notlar: docsNotesView,
    yatirim: viewYatirim,
    amort: viewAmort,
    mortgage: Loans.view,
    ozet: viewOzet,
    kayit: viewKayit,
    tekrar: viewTekrar,
    ayar: viewAyar,
    ortak: viewOrtak,
    vergi: viewVergi,
    hatirlat: viewHatirlat,
  })[S.view]();
  if (S.view === 'ozet') {
    financeSummary(v);
    Simple.ozetEnd();
  }
  Simple.after();
  Help.place();
  const rem = $('[data-view="hatirlat"]');
  $('.notice-dot', rem)?.remove();
  rem.insertAdjacentHTML('beforeend', noticeBadge(actionNotices().length));
  v.focus({ preventScroll: true });
}

// ---------------- Hoş geldin ----------------
function viewWelcome() {
  return `<section class="card arrival">
    <div class="arrival-art"><img src="${esc($('.brand img').getAttribute('src'))}" alt="" width="40" height="40"><h2>${L('Hoş geldin','Welcome')}</h2></div>
    <div class="arrival-path"><h3>${L('Portföyünü oluştur', 'Set up your portfolio')}</h3>
    <p>${L('İlk mülkünü ekle veya mevcut kayıtlarını kurulum ya da yedek dosyandan içe aktar.', 'Add your first property or import your records from a setup file or backup.')}</p>
    <div class="row"><button class="btn primary" id="wAdd">${L('Mülk ekle','Add property')}</button>
      <button class="btn" id="wPick">${L('Dosyadan içe aktar','Import from file')}</button>
      <input type="file" id="wImport" accept="application/json,.json" hidden>
    </div></div></section><p class="credit">Varlık Defteri v${APP_VERSION}</p>`;
}
function bindWelcome() {
  $('#wPick').onclick = () => $('#wImport').click();
  $('#wAdd').onclick = () => propForm();
  $('#wImport').onchange = e => importJSON(e.target.files[0]);
}

// ---------------- ÖZET ----------------
const USE_ORDER = { rental: 0, land: 1, own: 2 };
const byUse = list =>
  [...list].sort((a, b) => USE_ORDER[useOf(a)] - USE_ORDER[useOf(b)] || (a.order ?? 0) - (b.order ?? 0));
/** Özet filtresi kapsamındaki mülkler: varsayılan kiralıklar */
function ozScope() {
  const f = S.ozFilter || 'all';
  if (f.startsWith('p:')) {
    const p = propById(f.slice(2));
    if (p) return [p];
  }
  if (f.startsWith('c:'))
    return D.props.filter(p => isRental(p) && Countries.normalize(p.country) === f.slice(2));
  return f === 'portfolio' ? D.props : D.props.filter(isRental);
}
/** Seçili mod için kalemler. real: onaylı kayıtlar. proj: + onay bekleyenler + tüm tekrarlayan aylar yatmış kabul (≈ kur) */
function ozEntries(props, mode = S.ozMode || 'real', period = S.period) {
  const ids = new Set(props.map(p => p.id));
  const out = [];
  for (const t of txInPeriod(null, period, mode === 'proj')) {
    if (!ids.has(t.propertyId) || (t.pending && t.possibleDuplicate)) continue;
    const rate = t.currency === 'AUD' ? 1 : t.rate || (t.pending ? Forecast.rate(t.currency, t.date.slice(0, 7), Scen.sel()) : null);
    out.push({
      kind: 'tx',
      t,
      p: propById(t.propertyId),
      date: t.date,
      type: t.type,
      category: t.category,
      desc: t.desc,
      amount: t.amount,
      aud: rate > 0 && t.amount != null ? Money.round(t.amount * rate) : null,
      est: !!(t.pending || t.rateEst),
    });
  }
  if (mode === 'proj')
    for (const mo of periodMonths(period)) {
      const k = ymKey(mo.y, mo.m);
      for (const x of plannedForMonth(k)) {
        if (!ids.has(x.p.id)) continue;
        const rate = Forecast.rate(x.p.currency, k, Scen.sel()),
          // Kredi taksiti ve tutarı önceden belli kalem olduğu gibi kalır; ileri yılların gideri senaryoyla artar
          amount = x.r.type === 'out' && x.r.amount > 0 && !x.r.steps && Categories.group(x.r.category, 'out') !== 'loan' ? Scen.cost(x.p, x.r.amount, x.dueDate) : x.r.amount;
        out.push({
          kind: 'plan',
          x,
          p: x.p,
          date: x.dueDate,
          type: x.r.type,
          category: x.r.category,
          desc: x.r.desc,
          amount,
          aud: rate > 0 && amount != null ? Money.round(amount * rate) : null,
          est: true,
        });
      }
    }
  // Sözleşmesi biten evin yeniden kiraya verilmesi, seçili senaryoya göre
  const months = mode === 'proj' ? periodMonths(period) : [];
  if (months.length)
    for (const p of props)
      for (const r of Scen.rents(p, ymKey(months[0].y, months[0].m), ymKey(months.at(-1).y, months.at(-1).m))) {
        const rate = Forecast.rate(p.currency, r.date.slice(0, 7), Scen.sel());
        out.push({ kind: 'scen', p, date: r.date, type: 'in', category: 'Kira', desc: L('Yeni sözleşme (senaryo)', 'New lease (scenario)'), amount: r.amount, aud: rate > 0 ? Money.round(r.amount * rate) : null, est: true });
      }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
function ozOperating(e) {
  return e.amount != null && !Categories.isAcq({ type: e.type, category: e.category, acqPart: e.t?.acqPart });
}
function ozSums(entries) {
  const s = { in: 0, out: 0, inA: 0, outA: 0, missing: [], est: 0, acq: 0 };
  for (const e of entries) {
    if (e.amount == null) continue;
    if (!ozOperating(e)) {
      s.acq = Money.add(s.acq, e.amount);
      continue;
    }
    s[e.type] = Money.add(s[e.type], e.amount);
    if (e.aud == null) s.missing.push(e);
    else s[e.type + 'A'] = Money.add(s[e.type + 'A'], e.aud);
    if (e.est) s.est++;
  }
  return s;
}
/** Projeksiyonun senaryo seçimi ve tek cümlelik anlatımı */
function scenBarHTML(scope) {
  const cs = [...new Set(scope.filter(isRental).map(p => Countries.normalize(p.country)).filter(Boolean))],
    says = [...new Set(cs.map(c => Scen.says(c)))];
  return `<div class="scen-bar">${Scen.seg('ozScen')}<button type="button" class="btn small" data-scset aria-label="${L('Projeksiyon ayarları', 'Projection settings')}">⚙</button></div><p class="small muted scen-say">${says.length === 1 ? says[0] : cs.map(c => `<b>${esc(Countries.label(c))}</b> · ${Scen.says(c)}`).join('<br>')}<br>${esc(Forecast.note(Scen.sel()))}</p>`;
}
function bindScenSeg(after = render) {
  $$('[data-scen]').forEach(b => (b.onclick = () => (store('scenario', +b.dataset.scen), after())));
  $$('[data-scset]').forEach(b => (b.onclick = () => scenForm({ a2: b.dataset.scset || 'all' })));
}
function viewOzet() {
  const mode = S.ozMode || 'real';
  const proj = mode === 'proj';
  if (proj && !Forecast.fresh()) Forecast.load();
  if (proj) World.refresh().then(got => got && S.view === 'ozet' && softRender(), console.warn);
  const hasRentals = D.props.some(isRental);
  if ((S.ozFilter.startsWith('p:') && !propById(S.ozFilter.slice(2))) ||
      (S.ozFilter.startsWith('c:') && !ozScope().length) || (!hasRentals && S.ozFilter === 'all')) {
    S.ozFilter = hasRentals ? 'all' : 'portfolio';
    store('ozFilter', S.ozFilter);
  }
  const scope = ozScope();
  const entries = ozEntries(scope, mode);
  const all = ozSums(entries);
  const missTx = all.missing.filter(e => e.kind === 'tx');
  const missPlan = all.missing.length - missTx.length;
  const due = dueItems().filter(d => scope.includes(d.p) && !d.p.archived);
  const pre = proj ? '≈ ' : '';
  const card = p => {
    const s = ozSums(ozEntries([p], mode));
    const rental = isRental(p);
    const net = s.in - s.out;
    return `<button type="button" class="card item" data-prop="${esc(p.id)}" data-c="${esc(Countries.normalize(p.country) || '')}">
      <div><div class="t"><span class="mini-ico">${HomeIcons.svg(p.icon)}</span>${esc(p.name)} ${countryBadge(p.country)} <span class="tag use-${useOf(p)}">${USES[useOf(p)]}</span></div>
      <div class="s">${rental || s.in ? `<span>Gelir</span> ${fmtMoney(s.in, p.currency)} · ` : ''}<span>Gider</span> ${fmtMoney(s.out, p.currency)}</div></div>
      <div class="amt"><div class="t ${net >= 0 ? 'pos' : 'neg'}">${pre}${fmtMoney(net, p.currency)}</div>
      <div class="s">${s.missing.length ? L('Eksik kur', 'Missing rate') : pre + fmtMoney(s.inA - s.outA, 'AUD')}</div></div></button>`;
  };
  // Kira şeridi: yaklaşan ve son yatan kiralar
  const local = new Map(scope.filter(p=>isRental(p) && !p.archived).map(p => [p.id, todayISO(p)]));
  const upcoming = [], months = new Set();
  for (const today of local.values())
    for (let i = 0; i < 3; i++) months.add(addMonthKey(today.slice(0, 7), i));
  for (const k of months)
    for (const x of plannedForMonth(k)) {
      const today = local.get(x.p.id);
      if (today && x.r.type === 'in' && x.r.category === 'Kira' && x.dueDate >= today)
        upcoming.push({ date: x.dueDate, p: x.p, amount: x.r.amount, desc: x.r.desc });
    }
  const rents = D.tx.filter(t => t.type === 'in' && t.category === 'Kira' && local.has(t.propertyId) && !t.possibleDuplicate);
  for (const t of rents)
    if (t.pending && t.date >= local.get(t.propertyId))
      upcoming.push({ date: t.date, p: propById(t.propertyId), amount: t.amount, desc: t.desc });
  upcoming.sort((a, b) => a.date.localeCompare(b.date));
  const recent = rents.filter(t => !t.pending && t.date <= local.get(t.propertyId))
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
  const rentRow = (d, p, amount, desc, ok) =>
    `<button type="button" data-prop="${esc(p.id)}" class="rent-row"><time datetime="${d}" title="${fmtDate(d)}" aria-label="${fmtDate(d)}">${+d.slice(-2)} ${AYLAR[+d.slice(5,7)-1].slice(0,3)}</time><span class="n" title="${esc(p.name)}">${esc(p.name)}</span><span class="a ${ok ? 'pos' : ''}">${fmtMoney(amount,p.currency)}</span></button>`;
  const f = S.ozFilter || 'all';
  const countries = [
    ...new Set(
      D.props
        .filter(isRental)
        .map(p => Countries.normalize(p.country))
        .filter(Boolean),
    ),
  ];
  const chip = (val, label) =>
    `<button class="chip ${f === val ? 'active' : ''}" aria-pressed="${f === val}" data-oz="${esc(val)}">${label}</button>`;
  const scopeName =
    f === 'portfolio'
      ? L('Tüm mülkler', 'All properties')
      : f.startsWith('p:')
        ? esc(propById(f.slice(2))?.name || '')
        : f.startsWith('c:')
          ? `${L('Kiralık', 'Rental')} · ${f.slice(2)}`
          : L('Kiralık mülkler', 'Rental properties');
  $('#view').innerHTML = `${AppIcons.firstRunHTML()}
    <div class="ozet-head"><h2>${L('Portföy özeti', 'Portfolio overview')}</h2>
      <div class="seg small-seg" id="ozMode"><button data-mode="real" class="${proj ? '' : 'on'}">Gerçek</button><button data-mode="proj" class="${proj ? 'on' : ''}">Projeksiyon</button></div></div>
    <div class="chips" id="ozFilter">${hasRentals ? chip('all', L('Kiralıklar', 'Rentals')) : ''}${chip('portfolio', L('Tüm mülkler', 'All homes'))}${countries.map(c => chip('c:' + c, c)).join('')}${byUse(
      D.props,
    )
      .map(p => chip('p:' + p.id, esc(p.name)))
      .join('')}</div>
    ${proj ? scenBarHTML(scope) : ''}${Insights.totals(all, pre)}
    <div class="cash-grid">
      <section class="card cash-panel">${Insights.cash(entries, proj)}</section>
    <div class="rent-strip">
      <div class="card"><div class="lbl">Yaklaşan kiralar</div>${
        upcoming
          .slice(0, 4)
          .map(u => rentRow(u.date, u.p, u.amount, u.desc, false))
          .join('') || '<div class="muted small">Yakında beklenen kira yok</div>'
      }</div>
      <div class="card"><div class="lbl">${L('Son yatan kiralar','Recent rent payments')}</div>${recent.map(t => rentRow(t.date, propById(t.propertyId), t.amount, t.desc, true)).join('') || '<div class="muted small">Henüz yatan kira yok</div>'}</div>
    </div>
    </div>
    ${occupancyCardHTML(scope.filter(isRental))}
    ${duplicateAlertHTML()}
    ${
      missTx.length
        ? `<div class="alert rate-alert" style="margin-top:10px"><div><b>${missTx.length} ${L('kaydın kuru eksik', missTx.length === 1 ? 'record has no rate' : 'records have no rate')}</b> · ${missTx
            .slice(0, 3)
            .map(e => `${esc(e.p.name)} · ${esc(e.desc)} · ${fmtDate(e.date)}`)
            .join(', ')}${missTx.length > 3 ? ' …' : ''}</div>
      <button class="btn small" id="fixRates">Kurları tamamla</button></div>`
        : ''
    }
    ${proj && missPlan ? `<div class="alert" style="margin-top:10px">${L('Tahmini kur alınamadı (çevrimdışı?)', 'Estimated rate unavailable (offline?)')} · ${missPlan} ${L('planlı kalem toplama girmedi', 'planned items not in totals')}</div>` : ''}
    <div class="section-title">Bekleyenler ${due.length ? `<span class="tag warn">${due.length}</span>` : ''}</div>
    ${
      due.length
        ? [...new Set(due.map(d => d.key))]
            .map(k => {
              const items = due.map((d, i) => ({ d, i })).filter(x => x.d.key === k);
              const [y, m] = k.split('-');
              return `<div class="card" style="margin-bottom:10px">
        <div class="spread"><h3 style="margin:0">${AYLAR[+m - 1]} ${y}</h3>
        <button class="btn small" data-payall="${k}">Tümünü onayla (${items.length})</button></div>
        ${items
          .map(
            ({ d, i }) => `<div class="due">
          <div><div class="t">${esc(d.p.name)} · ${esc(d.desc)}</div>
          <div class="s ${d.late ? 'late' : ''}">${fmtDate(d.dueDate)} · ${fmtMoney(d.amount, d.p.currency)}${d.late ? ' · gecikmiş' : ''}</div></div>
          <div class="acts">${d.kind === 'rec' ? `<button class="btn small" data-skip="${i}">Atla</button>` : ''}
          <button class="btn small primary" data-pay="${i}">${d.type === 'in' ? 'Yattı' : 'Ödendi'}</button></div>
        </div>`,
          )
          .join('')}</div>`;
            })
            .join('')
        : `<div class="card"><div class="empty" style="padding:12px">${L('Onay bekleyen kayıt yok','No entries awaiting confirmation')}</div></div>`
    }
    ${ozetNotesHTML()}
    <div class="section-title">${L('Seçili mülkler','Selected properties')}</div>
    <div class="list">${byUse(scope).map(card).join('')}</div>
    <p class="credit">Varlık Defteri v${APP_VERSION}</p>`;
  $$('[data-mode]').forEach(
    b =>
      (b.onclick = () => {
        S.ozMode = b.dataset.mode;
        store('ozMode', S.ozMode);
        render();
      }),
  );
  bindScenSeg();
  $$('[data-oz]').forEach(
    b =>
      (b.onclick = () => {
        S.ozFilter = b.dataset.oz;
        store('ozFilter', S.ozFilter);
        render();
      }),
  );
  const act = $('#ozFilter .active');
  if (act) {
    const rail = act.parentElement;
    rail.scrollLeft += act.getBoundingClientRect().left - rail.getBoundingClientRect().left - (rail.clientWidth - act.offsetWidth) / 2;
  }
  Insights.bindCash(entries, scopeName, proj);
  $$('[data-drill]').forEach(b => (b.onclick = () => drillDown(b.dataset.drill, entries, scopeName, proj)));
  $('#fixRates') &&
    ($('#fixRates').onclick = async e => {
      e.currentTarget.disabled = true;
      e.currentTarget.textContent = L('Alınıyor…', 'Fetching…');
      await fillMissingRates({ quiet: false });
      render();
    });
  $$('[data-pay]').forEach(b => (b.onclick = () => payDue(due[+b.dataset.pay])));
  $$('[data-payall]').forEach(
    b =>
      (b.onclick = async () => {
        const k = b.dataset.payall;
        const items = due.filter(d => d.key === k);
        if (items.some(d => d.r?.lease && d.key === leaseLastPeriod(d.r.lease) && leaseDeposit(d.p,d.r.lease).last > 0.004))
          return toast(L('Peşin alınmış son ay kirasını ayrı kontrol edin.', 'Review prepaid final rent separately.'));
        if (items.some(d => d.t?.loanId))
          return toast(
            L('Mortgage taksitlerini tek tek onaylayın.', 'Confirm mortgage payments individually.'),
          );
        if (
          !(await confirmBox(
            `${AYLAR[+k.slice(5) - 1]} ${k.slice(0, 4)}: ${items.length} ${L('kayıt onaylansın mı? Geçmiş aylarda vade tarihi, bu ayda mülkün yerel tarihi kullanılır.', 'entries to confirm. Past months use the due date, the current month uses the local date of the property. Continue?')}`,
          ))
        )
          return;
        b.disabled = true;
        b.textContent = 'Kaydediliyor…';
        let confirmed = 0;
        try {
          for (const d of items) if (d.kind === 'tx' && await confirmTx(d.t, {silent:true})) confirmed++;
          const { n, noRate } = await saveOccurrences(items.filter(d => d.kind !== 'tx'));
          confirmed += n;
          toast(`${confirmed} ${L('kayıt onaylandı','entries confirmed')}${noRate ? ' · '+noRate+' '+L('kur eksik','missing rates') : ''}`);
        } catch (error) {
          toast(`${confirmed} ${L('kayıt onaylandı','entries confirmed')} · ${error.message}`,5000);
          await loadAll();
        }
        render();
      }),
  );
  $$('[data-skip]').forEach(
    b =>
      (b.onclick = async () => {
        const d = due[+b.dataset.skip];
        if (!(await confirmBox(`${d.p.name} · ${d.r.desc} (${d.key}) atlansın mı?`))) return;
        // Keep the underlying base amount, not the amount of this month's step.
        const rule = await DB.get('recurring',d.r.id) || D.recurring.find(r=>r.id===d.r.id);
        if (!rule || rule.deleted) return render();
        const {lease, ...base} = rule;
        await save('recurring', {...base, skips:[...new Set([...(rule.skips || []),d.key])]});
        render();
      }),
  );
  $$('[data-prop]').forEach(c => (c.onclick = () => openProperty(c.dataset.prop)));
  $('#remAll').onclick = () => {
    S.view = 'hatirlat';
    render();
  };
  $$('[data-rem]').forEach(x => (x.onclick = () => openReminder(x.dataset.rem)));
  bindOzetNotes();
  Simple.ozet(all, due, scopeName, proj);
  bindDuplicateAlert();
  AppIcons.bindFirstRun();
}

/** Gelir / Gider / Net detayı: mülke ve kategoriye göre dağılım, sonra tek tek kayıtlar */
function drillDown(kind, entries, scopeName, proj) {
  const list = entries.filter(e => ozOperating(e) && (kind === 'net' || e.type === kind));
  const pre = proj ? '≈ ' : '';
  const sign = e => (kind === 'net' && e.type === 'out' ? -1 : 1);
  const group = keyFn => {
    const m = new Map();
    for (const e of list) {
      const k = keyFn(e);
      const g = m.get(k) || { aud: 0, n: 0, miss: 0 };
      if (e.aud == null) g.miss++;
      else g.aud = Money.add(g.aud, sign(e) * e.aud);
      g.n++;
      m.set(k, g);
    }
    return [...m.entries()].sort((a, b) => Math.abs(b[1].aud) - Math.abs(a[1].aud));
  };
  const title = kind === 'in' ? 'Gelir' : kind === 'out' ? 'Gider' : 'Net';
  const byProp = group(e => e.p.id);
  const byCat = kind === 'net' ? group(e => e.type) : group(e => e.category || 'Diğer');
  const total = Money.sum(list, e => sign(e) * (e.aud ?? 0));
  const row = (label, g) =>
    `<div class="spread drill-row"><span>${label} <span class="small muted">(${g.n})</span></span><strong>${pre}${fmtMoney(g.aud, 'AUD')}${g.miss ? ` <span class="tag warn">${g.miss} kur yok</span>` : ''}</strong></div>`;
  openModal(
    `<div class="spread"><h3>${title} · ${esc(periodLabel(S.period))}</h3><button class="link" id="ddClose">Kapat</button></div>
    <p class="muted small" style="margin-top:0">${scopeName} · ${L('Toplam', 'Total')} <b>${pre}${fmtMoney(total, 'AUD')}</b></p>
    <div class="section-title">Mülklere göre</div><div class="card list">${byProp.map(([id, g]) => row(esc(propById(id)?.name || '?'), g)).join('') || '<div class="muted small">Kayıt yok</div>'}</div>
    <div class="section-title">${kind === 'net' ? 'Gelir / gider' : 'Kategorilere göre'}</div><div class="card list">${byCat.map(([c, g]) => row(kind === 'net' ? (c === 'in' ? 'Gelir' : 'Gider') : esc(c), g)).join('') || '<div class="muted small">Kayıt yok</div>'}</div>
    <div class="section-title">Kayıtlar</div><div class="card list drill-list">${
      list
        .slice()
        .reverse()
        .slice(0, 300)
        .map(
          (e, i) => `
      <div class="spread drill-row ${e.kind === 'tx' ? 'clickable' : ''}" ${e.kind === 'tx' ? `data-ddtx="${esc(e.t.id)}"` : ''}>
        <span><span class="small muted">${fmtDate(e.date)}</span> ${esc(e.p.name)} · ${esc(e.desc)}${e.kind === 'plan' ? ' <span class="tag">planlı</span>' : e.kind === 'scen' ? ` <span class="tag">${L('senaryo', 'scenario')}</span>` : e.t?.pending ? ' <span class="tag warn">bekleyen</span>' : ''}</span>
        <span class="num ${e.type === 'in' ? 'pos' : 'neg'}">${fmtMoney(e.amount, e.p.currency)}<span class="small muted" style="display:block">${e.aud == null ? 'kur yok' : (e.est ? '≈ ' : '') + fmtMoney(e.aud, 'AUD')}</span></span></div>`,
        )
        .join('') || '<div class="muted small">Kayıt yok</div>'
    }</div>`,
    el => {
      $('#ddClose', el).onclick = closeModal;
      $$('[data-ddtx]', el).forEach(
        r =>
          (r.onclick = () => {
            const t = D.tx.find(x => x.id === r.dataset.ddtx);
            if (t) withBack(() => drillDown(kind, entries, scopeName, proj), () => txForm(t));
          }),
      );
    },
  );
}

/** Onay bekleyen kaydı onayla: tarih = işaretlendiği gün, kur = o günün gerçek kuru */
/** İşaretlenen kaydın tarihi: vadesi içinde bulunulan aydan önceyse vade tarihi (geçmişi giriyorsun),
 *  bu ay ya da sonrasıysa işaretlenen gün (para bugün yattı). */
function tickDate(p, due) {
  const today = todayISO(p);
  return due && Mortgage.valid(due) && due.slice(0, 7) < today.slice(0, 7) ? due : today;
}
/** Vadesi gelmemiş kayıt işaretlendi: hangi tarihle işlensin? 'today' | 'due' | null (vazgeçildi) */
function earlyBox({ name, amount, due, today }) {
  const month = d => `${AYLAR[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`,
    opt = (id, title, note) => `<button type="button" class="btn block early-opt" id="${id}"><b>${title}</b><small>${note}</small></button>`;
  return new Promise(res => {
    openModal(
      `<h3>${L('Vadesi gelmemiş kayıt', 'Entry not yet due')}</h3>
      <p class="small"><b data-no-i18n>${esc(name)}</b> · ${amount}</p>
      <p>${L(`Bu kaydın vadesi <b>${fmtDate(due)}</b>. Hangi tarihle muhasebeleştirilsin?`, `This entry is due on <b>${fmtDate(due)}</b>. Which date should it be booked under?`)}</p>
      <div class="early-opts">${opt('eToday', L(`Bugünün tarihiyle · ${fmtDate(today)}`, `Today’s date · ${fmtDate(today)}`), L(`${month(today)} kayıtlarında yer alır.`, `Appears under ${month(today)}.`))}${opt('eDue', L(`Vade tarihiyle · ${fmtDate(due)}`, `Due date · ${fmtDate(due)}`), L(`${month(due)} kayıtlarında yer alır. Kuru o güne kadar tahminidir.`, `Appears under ${month(due)}. Its rate is an estimate until that day.`))}</div>
      <div class="row" style="justify-content:flex-end;margin-top:14px"><button type="button" class="btn" id="cNo">${L('Vazgeç', 'Cancel')}</button></div>`,
      el => {
        for (const [id, v] of [['eToday', 'today'], ['eDue', 'due'], ['cNo', null]])
          $('#' + id, el).onclick = () => {
            closeModal();
            res(v);
          };
      },
    );
  });
}
/** Vade tarihi ileride olan onaylı kayıt "early" taşır: açılıştaki "ileri tarihli kayıt bekler" kuralı ona dokunmaz */
async function earlyDate(p, name, amount, due) {
  const today = todayISO(p);
  if (!(due > today)) return { date: tickDate(p, due) };
  const pick = await earlyBox({ name, amount: fmtMoney(amount, p.currency), due, today });
  return pick ? { date: pick === 'due' ? due : today, early: pick === 'due' } : null;
}
async function confirmTx(t, { silent = false } = {}) {
  if (!t) return false;
  if (t.loanId) return Loans.pay(t);
  const cur = await DB.get('tx', t.id);
  if (!cur || !cur.pending || cur.deleted) return false;
  const home = propById(cur.propertyId),
    pick = silent ? { date: tickDate(home, cur.date) } : await earlyDate(home, cur.desc, cur.amount, cur.date);
  if (!pick) {
    render();
    return false;
  }
  const { date } = pick;
  const r = isManualRate(cur) ? null : await Rates.get(cur.currency, date);
  // Pencere açıkken kayıt eşitlemeyle değişmiş ya da başka yerden onaylanmış olabilir
  const now = await DB.get('tx', t.id);
  if (!now || !now.pending || now.deleted || now.date !== cur.date || now.currency !== cur.currency) {
    render();
    return false;
  }
  await save('tx', {
    ...now,
    pending: false,
    date,
    ...(pick.early ? { early: true } : {}),
    confirmedBy: who(),
    ...(isManualRate(cur)
      ? {}
      : {
          rate: r ? r.rate : null,
          rateEst: false,
          rateSource: r ? r.source : '',
          rateDate: r ? r.rateDate : '',
        }),
  });
  if (!silent) {
    toast(
      L(
        `${cur.desc}: ${cur.type === 'in' ? 'yattı' : 'ödendi'} olarak onaylandı (${fmtDate(date)})`,
        `${cur.desc}: confirmed as ${cur.type === 'in' ? 'received' : 'paid'} (${fmtDate(date)})`,
      ),
      4000,
    );
    render();
  }
  return true;
}
/** Planlı/bekleyen kalemi onayla: tarih = işaretlendiği gün (geçmiş aylarda vade günü), kur = o günün kuru */
async function confirmPlanned(x) {
  const pick = await earlyDate(x.p, x.r.leaseId ? rentLabel(x.key) : x.r.desc, x.r.amount, x.dueDate);
  if (!pick) return render();
  const { date } = pick;
  const z = await saveOccurrences([x], pick);
  if (!z.n) return render();
  toast(
    `${x.r.desc}: ${x.r.type === 'in' ? 'yattı' : 'ödendi'} olarak kaydedildi (${fmtDate(date)})${z.noRate ? ' · kur eksik' : ''}`,
    4000,
  );
  render();
}

function payDue(d) {
  if (d.kind === 'tx') return confirmTx(d.t);
  const lease = d.r.lease;
  if (lease && d.key === leaseLastPeriod(lease) && leaseDeposit(d.p,lease).last > 0.004)
    return rentForm(d.p,lease,d.key);
  const t = todayISO(d.p);
  // Geçmiş aylar için vade tarihi, bu ay için bugün öneriliyor (formda değiştirilebilir)
  const date = d.dueDate.slice(0, 7) < t.slice(0, 7) ? d.dueDate : d.dueDate > t ? d.dueDate : t;
  txForm(
    {
      type: d.r.type,
      propertyId: d.p.id,
      category: d.r.category,
      desc: d.r.desc,
      amount: d.r.amount,
      date,
      recurringId: d.r.id,
      recurPeriod: d.key,
    },
    { title: `${d.r.type === 'in' ? 'Yattı' : 'Ödendi'} · ${d.r.leaseId ? rentLabel(d.key) : d.key}` },
  );
}

// ---------------- Gezinme (geri tuşu / kenardan kaydırma) ----------------
/*
 * Tarayıcı geçmişi uygulamanın ekran yığınıyla bire bir tutulur:
 *   [taban] → [sekme kökü] → [mülk] → [mortgage / değer / kiracı]
 * Her derine iniş bir kayıt ekler; geri (‹, kenardan kaydırma, iOS geri hareketi) hep history.back() ile
 * bir adım döner. Tabana kadar geri gelinirse uygulamadan çıkılmaz, bulunulan sekmenin köküne dönülür.
 */
const Nav = {
  pops: 0,
  pendingTab: null,
  level() {
    return history.state?.app ? history.state.depth || 1 : 1;
  },
  state(extra = {}) {
    return { app: 1, depth: this.level(), view: S.view, prop: S.propOpen || null, ...(['yatirim', 'amort'].includes(S.view) ? { it: S.invTab || '', ic: S.invC || '' } : {}), ...extra };
  },
  init() {
    try {
      history.replaceState({ app: 1, base: true, depth: 0 }, '');
      history.pushState(
        { app: 1, depth: 1, prop: null, view: [...SUB_VIEWS, 'tekrar'].includes(S.view) ? 'kayit' : S.view === 'amort' ? 'yatirim' : S.view },
        '',
      );
    } catch {}
  },
  push() {
    try {
      history.pushState(this.state({ depth: this.level() + 1 }), '');
    } catch {}
  },
  replace() {
    try {
      history.replaceState(this.state(), '');
    } catch {}
  },
  /** Sekme değişimi: derindeysen yığını sekme köküne kadar geri sar, sonra yeni sekmeyi kök yap. */
  tab(view) {
    const d = this.level();
    if (d > 1) {
      this.pendingTab = view;
      history.go(-(d - 1));
      return false;
    }
    S.view = view;
    S.propOpen = null;
    try {
      history.replaceState({ app: 1, depth: 1, view, prop: null }, '');
    } catch {}
    return true;
  },
};

// ---------------- KAYITLAR ----------------
/** Bir mülkün sayfasını aç (klasöre girer gibi). Geri: ‹ düğmesi, kenardan kaydırma veya tarayıcı geri. */
function openProperty(id) {
  if (!propById(id)) return;
  S.view = 'kayit';
  S.propId = id;
  S.propOpen = id;
  S.sorting = false;
  store('lastHome', id);
  Nav.push();
  render();
  window.scrollTo(0, 0);
}
function closeProperty() {
  // Yığında önceki ekran varsa bir adım geri; popstate o ekranı geri getirir
  if (history.state?.app && history.state.prop) {
    history.back();
    return;
  }
  if (SUB_VIEWS.includes(S.view)) {
    S.view = 'kayit';
    Nav.replace();
    render();
    return;
  }
  S.propOpen = null;
  Nav.replace();
  render();
  window.scrollTo(0, 0);
}
function viewKayit() {
  if (S.propOpen && !propById(S.propOpen)) S.propOpen = null;
  return S.propOpen ? viewProperty() : viewRecordsRoot();
}
/** Kök: mülk kartları (klasörler) */
function viewRecordsRoot() {
  const keys = new Set(periodMonths(S.period).map(m => ymKey(m.y, m.m))),
    alerts = actionNotices(),
    visible = D.props.filter(p => !!p.archived === !!S.showArchived);
  $('#view').innerHTML =
    '<div class="record-heading compact-heading"><h2>' +
    L(S.showArchived ? 'Arşiv' : 'Kayıtlar', S.showArchived ? 'Archive' : 'Records') +
    '</h2><div class="row">' +
    (D.props.some(p => p.archived)
      ? '<button class="btn small" id="showArchive">' +
        L(S.showArchived ? 'Aktif' : 'Arşiv', S.showArchived ? 'Active' : 'Archive') +
        '</button>'
      : '') +
    (visible.length > 1 && !S.showArchived
      ? '<button class="btn small" id="sortBtn">' +
        L(S.sorting ? 'Bitti' : 'Sırala', S.sorting ? 'Done' : 'Sort') +
        '</button>'
      : '') +
    (!S.sorting && !S.showArchived
      ? '<button class="btn primary add-home" id="addHome" aria-label="' +
        L('Mülk ekle', 'Add property') +
        '">+</button>'
      : '') +
    '</div></div><div class="home-cards compact-cards' +
    (S.sorting ? ' sorting' : '') +
    '" id="homeCards">' +
    visible
      .map(home => {
        const totals = sums(
            D.tx.filter(
              t =>
                !t.pending &&
                (!t.loanId || t.date <= todayISO()) &&
                t.propertyId === home.id &&
                keys.has(t.date.slice(0, 7)),
            ),
          ),
          waiting = alerts.filter(x => x.p.id === home.id).length;
        return (
          '<button class="home-card" data-p="' +
          esc(home.id) +
          '" data-c="' +
          esc(Countries.normalize(home.country) || '') +
          '"><span class="home-card-top"><span class="home-symbol" aria-hidden="true">' +
          HomeIcons.svg(home.icon) +
          '</span><strong>' +
          esc(home.name) +
          '</strong>' +
          countryBadge(home.country) +
          '</span><span class="small home-meta"><span class="tag use-' +
          useOf(home) +
          '">' +
          USES[useOf(home)] +
          '</span></span><span class="small home-net ' +
          (totals.in - totals.out >= 0 ? 'pos' : 'neg') +
          '">' +
          fmtMoney(totals.in - totals.out, home.currency) +
          '</span>' +
          (S.sorting ? '<span class="sort-handle" aria-hidden="true">⠿</span>' : noticeBadge(waiting)) +
          '</button>'
        );
      })
      .join('') +
    '</div>' +
    (!visible.length ? '<div class="card empty">' + L('Mülk yok', 'No properties') + '</div>' : '');
  if ($('#showArchive'))
    $('#showArchive').onclick = () => {
      S.showArchived = !S.showArchived;
      S.sorting = false;
      render();
    };
  if ($('#addHome')) $('#addHome').onclick = () => propForm();
  if ($('#sortBtn'))
    $('#sortBtn').onclick = () => {
      S.sorting = !S.sorting;
      render();
    };
  if (S.sorting) enableCardSorting($('#homeCards'));
  $$('[data-p]').forEach(b => {
    b.onclick = () => {
      if (!S.sorting) openProperty(b.dataset.p);
    };
    b.ondragover = e => {
      if (!S.sorting && Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault();
    };
    b.ondrop = e => {
      e.preventDefault();
      if (!S.sorting && e.dataTransfer.files[0])
        propertyDocumentForm(todayISO(), b.dataset.p, e.dataTransfer.files[0]);
    };
  });
}
/** Mülk sayfası: aylar, gelir/gider, belgeler; ülke rengi tüm ekranda */
function viewProperty() {
  S.propId = S.propOpen;
  const months = periodMonths(S.period);
  if (S.monthIdx === null) {
    const saved = store('lastMonth');
    S.monthIdx =
      saved?.period === periodLabel(S.period) && Number.isInteger(saved.index) && months[saved.index]
        ? saved.index
        : -1;
    // İçinde bulunulan dönemde bu ay, geçmiş dönemde yılın Özet'i açılır
    if (S.monthIdx < 0) {
      const now = todayISO(propById(S.propId)).slice(0, 7),
        i = months.findIndex(m => ymKey(m.y, m.m) === now);
      S.monthIdx = saved?.period === periodLabel(S.period) && saved.index === -1 ? -1 : i;
    }
  }
  const yearMode = S.monthIdx < 0;
  const mo = months[yearMode ? 0 : S.monthIdx];
  const p = propById(S.propId);
  const k = ymKey(mo.y, mo.m);
  const list = D.tx
    .filter(t => t.propertyId === p.id && t.date.startsWith(k))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.ek || 'zz').localeCompare(b.ek || 'zz'));
  const curKey = todayISO(p).slice(0, 7);
  const planned = plannedForMonth(k, p.id);
  const plannedRows = type =>
    planned
      .filter(x => x.r.type === type)
      .map(x => {
        const est = Forecast.rate(p.currency, k);
        const state = k > curKey ? 'planlı' : x.dueDate < todayISO(p) ? 'gecikti' : 'bekleyen';
        return `<tr class="planned">
      <td><label class="tick"><input type="checkbox" data-tick="${esc(x.r.id)}" data-key="${x.key}" aria-label="${type === 'in' ? 'Yattı' : 'Ödendi'}">
        <span><span class="pdesc">${x.r.leaseId ? rentLabel(x.key) : esc(x.r.desc)}</span> <span class="tag ${state === 'gecikti' ? 'warn' : ''}">${state}</span>
        <span class="small muted" style="display:block">${fmtDate(x.dueDate)} · ${esc(x.r.category || '')} <button class="link cal-mini" data-calplan="${esc(x.r.id)}" data-key="${x.key}" aria-label="${L('Takvime ekle', 'Add to calendar')}">📅</button>${x.r.leaseId && x.dueDate <= todayISO(p) ? ` <button class="link" data-rentst="${esc(x.r.leaseId)}|${x.key}">${L('Kısmen / yatmadı', 'Partly / not paid')}</button>` : ''}</span></span></label></td>
      <td class="num">${fmtMoney(x.r.amount, p.currency)}<div class="small muted">${est ? '≈ ' + fmtMoney(x.r.amount * est, 'AUD') : ''}</div></td></tr>`;
      })
      .join('');
  const txRow = t =>
    t.pending
      ? `
        <tr class="planned pending-row">
          <td><label class="tick"><input type="checkbox" data-tickx="${esc(t.id)}" aria-label="${t.type === 'in' ? 'Yattı' : 'Ödendi'}" ${t.date > todayISO(p) ? '' : ''}>
            <span><span class="pdesc clickable" data-tx="${t.id}">${rentMonthOf(t) ? rentLabel(rentMonthOf(t)) : esc(t.desc)}</span> <span class="tag ${t.date < todayISO(p) ? 'warn' : ''}">${t.date < todayISO(p) ? 'gecikti' : 'bekleyen'}</span>
            <span class="small muted" style="display:block">${fmtDate(t.date)} · ${esc(t.category || '')}${t.createdBy ? ' · ' + esc(t.createdBy) : ''} <button class="link cal-mini" data-caltx="${esc(t.id)}" aria-label="${L('Takvime ekle', 'Add to calendar')}">📅</button></span></span></label></td>
          <td class="num clickable" data-tx="${t.id}">${fmtMoney(t.amount, p.currency)}<div class="small muted">${t.rate ? '≈ ' + fmtMoney(t.amount * t.rate, 'AUD') : 'kur yok'}</div></td></tr>`
      : `
        <tr class="clickable" data-tx="${t.id}">
          <td><div>${rentMonthOf(t) ? rentLabel(rentMonthOf(t)) + (['Kira', 'Rent'].includes(t.desc) ? '' : ' · ' + esc(t.desc)) : esc(t.desc)}${t.ek ? `<span class="tag">${esc(t.ek)}</span>` : ''}${t.sharedId ? '<span class="tag">ortak</span>' : ''}</div>
          <div class="small muted">${t.monthOnly ? esc(t.date.slice(0, 7)) + ' · gün belirsiz' : fmtDate(t.date)} · ${esc(t.category || '')}${t.createdBy ? ' · ' + esc(t.createdBy) : ''}${t.previousDesc ? ' · ' + L('eski', 'was') + ': ' + esc(t.previousDesc) : ''}</div></td>
          <td class="num">${t.amount === null ? '<span class="tag warn">tutar yok</span>' : fmtMoney(t.amount, p.currency)}
          <div class="small muted">${t.rate ? (t.rateEst ? '≈ ' : '') + fmtMoney(t.amount * t.rate, 'AUD') : 'kur yok'}</div></td></tr>`;
  const table = type => {
    const rows = list.filter(t => t.type === type && !Categories.isAcq(t));
    const s = sums(rows.filter(t => !t.pending));
    const pr = plannedRows(type);
    return `<div class="card sec-${type}"><h3>${type === 'in' ? 'GELİR' : 'GİDER'}</h3>
      ${
        rows.length || pr
          ? `<table class="ledger"><tbody>${pr}${rows.map(txRow).join('')}
        <tr class="total"><td>TOPLAM</td><td class="num">${fmtMoney(s[type], p.currency)}<div class="small muted">${fmtMoney(s[type + 'A'], 'AUD')}</div></td></tr>
      </tbody></table>`
          : '<div class="empty" style="padding:10px">Kayıt yok</div>'
      }</div>`;
  };
  if ((planned.length || list.some(t => t.pending)) && !Forecast.fresh()) Forecast.load();
  $('#view').innerHTML = `
    <div class="prop-head"><button class="back-btn" id="backRoot" aria-label="Geri">‹ <span>Kayıtlar</span></button>
      <div class="ph-title"><span class="home-symbol" aria-hidden="true">${HomeIcons.svg(p.icon)}</span><h2>${esc(p.name)}</h2>${countryBadge(p.country)} <span class="tag use-${useOf(p)}">${USES[useOf(p)]}</span></div>${propClockHTML(p)}</div>
    <div class="property-nav">${isRental(p) ? `<button id="lease" class="btn">${L('Sözleşmeler', 'Leases')}</button><button id="tenants" class="btn">${L('Kiracı bilgileri', 'Tenants')}</button>` : ''}<button id="openRecurring" class="btn">${L('Tekrarlayan', 'Recurring')}</button><button id="mortgage" class="btn">Mortgage</button><button id="finance" class="btn">${L('Değer', 'Value')}</button><button id="openAmort" class="btn">${L('Amortisman', 'Payback')}</button><button id="propertyEdit" class="btn">${L('Mülk bilgileri', 'Property details')}</button><button id="openNotes" class="btn">${L('Belgeler ve Notlar', 'Documents & Notes')}${liveNotes(p).length ? ` <span class="count">${liveNotes(p).length}</span>` : ''}</button><button id="propAddEntry" class="btn primary">+ ${L('Kayıt', 'Entry')}</button></div>
    ${duplicateAlertHTML()}
    <div class="chips" id="monthChips"><button class="chip ${yearMode ? 'active' : ''}" data-m="-1">${L('Özet', 'Summary')}</button>${months.map((m, i) => `<button class="chip ${i === S.monthIdx ? 'active' : ''}" data-m="${i}">${m.name.slice(0, 3)} ${String(m.y).slice(2)}</button>`).join('')}</div>
    <div class="record-heading"><h3 class="month-title">${yearMode ? `${esc(periodLabel(S.period))} ${L('özeti', 'summary')}` : `${esc(mo.name)} ${mo.y}`}</h3>
</div>
    ${yearMode ? yearSummaryHTML(p) : `<div class="grid two">${isRental(p) || list.some(t => t.type === 'in') || planned.some(x => x.r.type === 'in') ? table('in') : ''}${table('out')}</div>
    ${(acqRows => (acqRows.length ? `<div class="card sec-acq"><h3>${L('ALIŞ', 'PURCHASE')} <span class="muted small">· ${L('yıllık gidere dahil değil', 'not in yearly expenses')}</span></h3><table class="ledger"><tbody>${acqRows.map(txRow).join('')}<tr class="total"><td>${L('TOPLAM', 'TOTAL')}</td><td class="num">${fmtMoney(Money.sum(acqRows, t => t.amount), p.currency)}</td></tr></tbody></table></div>` : ''))(list.filter(t => Categories.isAcq(t)))}
    ${depositMonthHTML(p, k)}
    ${planned.length || list.some(t => t.pending) ? `<p class="muted small">☐ İşaretleyince kayıt, işaretlediğin günün tarihi ve kuruyla oluşur; o ayın anımsatıcısı da iptal olur.${Forecast.data ? ' ' + esc(Forecast.note()) + '.' : ''}</p>` : ''}
    ${(() => {
      const documents = D.docs.filter(
        doc =>
          !doc.tenantId &&
          !doc.noteId &&
          doc.propertyId === p.id &&
          (doc.date?.startsWith(k) ||
            doc.path?.startsWith(`${p.folder}/${mo.y}/${DOC_DIRS.expense}/${pad(mo.m)}`) ||
            doc.path?.startsWith(`${p.folder}/${mo.y}/${DOC_DIRS.income}/${pad(mo.m)}`)),
      );
      return documents.length
        ? `<div class="section-title">Belgeler</div><div class="card list">${documents
            .map(
              doc =>
                `<div class="spread doc-row"><span class="document-name">${esc(doc.filename)}</span><span class="row" style="gap:6px;flex-wrap:nowrap"><span class="tag ${doc.status === 'cloud' ? 'in' : 'warn'}">${doc.status === 'cloud' ? 'Eşitlendi' : doc.status === 'error' ? 'Yüklenemedi' : doc.status === 'done' ? 'Arşivlendi' : 'Yükleme bekliyor'}</span>
          <button class="btn small" data-docmenu="${esc(doc.id)}" aria-label="Belge işlemleri">⋯</button></span></div>`,
            )
            .join('')}</div>`
        : '';
    })()}`}
    <button class="fab" id="fab" aria-label="Kayıt ekle">+</button>`;
  bindDuplicateAlert();
  Insights.propertyIcons();
  $('#backRoot').onclick = closeProperty;
  bindDepositMonth(p);
  $$('[data-rentst]').forEach(
    b =>
      (b.onclick = e => {
        e.preventDefault();
        const [id, key] = b.dataset.rentst.split('|');
        rentForm(p, leasesOf(p).find(c => c.id === id), key);
      }),
  );
  $$('[data-calplan]').forEach(
    b =>
      (b.onclick = e => {
        e.preventDefault();
        e.stopPropagation();
        const x = planned.find(y => y.r.id === b.dataset.calplan && y.key === b.dataset.key);
        x && calendarDialog(plannedEvent(p, x));
      }),
  );
  $$('[data-caltx]').forEach(
    b =>
      (b.onclick = e => {
        e.preventDefault();
        e.stopPropagation();
        const t = D.tx.find(y => y.id === b.dataset.caltx);
        t && calendarDialog(pendingTxEvent(p, t));
      }),
  );
  $('#mortgage').onclick = () => {
    S.view = 'mortgage';
    Nav.push();
    render();
    window.scrollTo(0, 0);
  };
  $('#finance').onclick = () => openSub('value');
  $('#openNotes').onclick = () => openSub('notlar');
  $('#openAmort').onclick = () => openAmort(p.id);
  if ($('#lease')) $('#lease').onclick = () => openSub('lease');
  if ($('#tenants')) $('#tenants').onclick = () => openSub('tenants');
  $('#propertyEdit').onclick = () => propForm(p);
  $('#propAddEntry').onclick = () => $('#fab').click();
  $('#openRecurring').onclick = () => {
    S.propId = p.id;
    S.view = 'tekrar';
    Nav.push();
    render();
    window.scrollTo(0, 0);
  };
  $$('[data-m]').forEach(
    b =>
      (b.onclick = () => {
        S.monthIdx = +b.dataset.m;
        store('lastMonth', { period: periodLabel(S.period), index: S.monthIdx });
        render();
      }),
  );
  const act = $('#monthChips .active');
  act && act.scrollIntoView({ inline: 'center', block: 'nearest' });
  $$('[data-tx]').forEach(
    r =>
      (r.onclick = e => {
        if (e.target.closest('input')) return;
        txForm(D.tx.find(t => t.id === r.dataset.tx));
      }),
  );
  $$('[data-docmenu]').forEach(
    b => (b.onclick = () => docMenu(D.docs.find(d => d.id === b.dataset.docmenu))),
  );
  $$('[data-tick]').forEach(
    c =>
      (c.onchange = async () => {
        const x = planned.find(it => it.r.id === c.dataset.tick && it.key === c.dataset.key);
        if (!x) return;
        // Son ayın kirası peşin alındıysa ikinci kez gelir yazılmasın: ay penceresi açılır
        const lease = x.r.leaseId && leaseData(p).leases.find(z => z.id === x.r.leaseId);
        if (lease && x.key === leaseLastPeriod(lease) && leaseDeposit(p, lease).last > 0.004) {
          c.checked = false;
          return rentForm(p, lease, x.key);
        }
        c.disabled = true;
        await confirmPlanned(x);
      }),
  );
  $$('[data-tickx]').forEach(
    c =>
      (c.onchange = async () => {
        c.disabled = true;
        await confirmTx(D.tx.find(t => t.id === c.dataset.tickx));
      }),
  );
  $('#fab').hidden = true;
  Simple.property(
    p,
    yearMode,
    sums(D.tx.filter(t => t.propertyId === p.id && !t.pending && t.amount != null && !Categories.isAcq(t) && (yearMode ? months.some(m => t.date.startsWith(ymKey(m.y, m.m))) : t.date.startsWith(k)))),
    planned.filter(x => x.dueDate <= todayISO(p)).length + list.filter(t => t.pending && t.date <= todayISO(p)).length,
    mo,
  );
  $('#fab').onclick = () => {
    const t = todayISO(p);
    const date = yearMode || t.startsWith(k) ? t : `${k}-01`;
    txForm({ type: 'out', propertyId: p.id, date });
  };
}

/** Sıralama modu: kartları parmakla / fareyle sürükle. Sıra props.order olarak kaydedilir ve eşitlenir. */
let activeSortCleanup = null;
function cleanupCardDrag() {
  if (activeSortCleanup) {
    activeSortCleanup();
    activeSortCleanup = null;
  }
  document.querySelectorAll('.drag-ghost').forEach(x => x.remove());
  document.querySelectorAll('.dragging').forEach(x => x.classList.remove('dragging'));
}
function enableCardSorting(box) {
  let drag = null,
    scrollFrame = 0,
    saving = false;
  const cards = () => $$('.home-card[data-p]', box);
  const stop = () => {
    if (scrollFrame) cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
    if (!drag) return;
    const d = drag;
    drag = null;
    d.ghost.remove();
    d.card.classList.remove('dragging');
    try {
      if (box.hasPointerCapture(d.id)) box.releasePointerCapture(d.id);
    } catch {}
  };
  const cleanup = () => {
    stop();
    window.removeEventListener('blur', stop);
    document.removeEventListener('visibilitychange', hidden);
    box.onpointerdown =
      box.onpointermove =
      box.onpointerup =
      box.onpointercancel =
      box.onlostpointercapture =
        null;
  };
  const hidden = () => {
    if (document.hidden) stop();
  };
  activeSortCleanup = cleanup;
  window.addEventListener('blur', stop);
  document.addEventListener('visibilitychange', hidden);
  function move(x, y) {
    if (!drag) return;
    drag.x = x;
    drag.y = y;
    drag.ghost.style.left = Math.min(innerWidth - drag.w, Math.max(0, x - drag.dx)) + 'px';
    drag.ghost.style.top = Math.min(innerHeight - drag.h, Math.max(0, y - drag.dy)) + 'px';
    const over = cards().find(c => {
      if (c === drag.card) return false;
      const r = c.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    });
    if (over) {
      const a = cards();
      box.insertBefore(drag.card, a.indexOf(over) > a.indexOf(drag.card) ? over.nextSibling : over);
    }
  }
  function scroll() {
    if (!drag) return;
    const y = drag.y,
      step = y < 85 ? -9 : y > innerHeight - 105 ? 9 : 0;
    if (step) {
      window.scrollBy(0, step);
      move(drag.x, drag.y);
    }
    scrollFrame = requestAnimationFrame(scroll);
  }
  box.onpointerdown = e => {
    const card = e.target.closest('.home-card[data-p]');
    if (!card || drag || saving || e.button !== 0) return;
    e.preventDefault();
    const r = card.getBoundingClientRect(),
      ghost = card.cloneNode(true);
    ghost.classList.add('drag-ghost');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.style.cssText =
      'position:fixed;left:' +
      r.left +
      'px;top:' +
      r.top +
      'px;width:' +
      r.width +
      'px;height:' +
      r.height +
      'px;pointer-events:none;z-index:1000';
    document.body.append(ghost);
    card.classList.add('dragging');
    drag = {
      card,
      ghost,
      id: e.pointerId,
      dx: e.clientX - r.left,
      dy: e.clientY - r.top,
      w: r.width,
      h: r.height,
      x: e.clientX,
      y: e.clientY,
    };
    try {
      box.setPointerCapture(e.pointerId);
    } catch {}
    scrollFrame = requestAnimationFrame(scroll);
  };
  box.onpointermove = e => {
    if (drag && e.pointerId === drag.id) {
      e.preventDefault();
      move(e.clientX, e.clientY);
    }
  };
  const end = async e => {
    if (!drag || e.pointerId !== drag.id) return;
    stop();
    saving = true;
    try {
      const ids = cards().map(c => c.dataset.p),
        changed = ids
          .map((id, i) => ({ ...propById(id), order: i, updatedAt: Date.now() }))
          .filter(p => propById(p.id).order !== p.order);
      if (changed.length) {
        await DB.insertAll('props', changed, { replace: true });
        await loadAll();
        Sync.schedule();
      }
    } catch (err) {
      toast(err.message);
      render();
    } finally {
      saving = false;
    }
  };
  box.onpointerup = end;
  box.onpointercancel = () => {
    stop();
    render();
  };
  box.onlostpointercapture = () => {
    if (drag) {
      stop();
      render();
    }
  };
}

// ---------------- Kayıt formu ----------------
function nextEk(propertyId, ym, excludeTxId) {
  let max = 0;
  for (const t of D.tx)
    if (t.propertyId === propertyId && t.date.startsWith(ym) && t.id !== excludeTxId && t.ek) {
      const n = parseInt(String(t.ek).replace(/\D/g, ''), 10);
      if (n > max) max = n;
    }
  return 'Ek' + (max + 1);
}
function docPath(p, date, kind = 'expense', tenantName = '') {
  const y = (date || todayISO()).slice(0, 4),
    m = (date || todayISO()).slice(5, 7);
  if (kind === 'purchase') return `${p.folder}/${DOC_DIRS.purchase}`;
  if (kind === 'note') return `${p.folder}/${y}/${DOC_DIRS.note}`;
  if (kind === 'contract') return `${p.folder}/${y}/${DOC_DIRS.contract}`;
  if (kind === 'tenant')
    return `${p.folder}/${y}/${DOC_DIRS.tenant}/${safeName(tenantName) || L('Kiracı', 'Tenant')}`;
  if (kind === 'income') return `${p.folder}/${y}/${DOC_DIRS.income}/${m}`;
  return `${p.folder}/${y}/${DOC_DIRS.expense}/${m}`;
}
/** Kayıtlı bir belgenin olması gereken klasörü (bilgilerinden hesaplanır). */
function docTargetPath(d) {
  const tx = d.txId ? D.tx.find(t => t.id === d.txId) : null,
    date = d.date || tx?.date || todayISO();
  if (d.sharedId) return `Ortak Giderler/${date.slice(0, 4)}/${DOC_DIRS.expense}/${date.slice(5, 7)}`;
  const p = propById(d.propertyId);
  if (!p) return d.path;
  if (d.tenantId) {
    const t = leaseData(p).tenants.find(x => x.id === d.tenantId);
    return d.docType === 'contract' || (!d.docType && d.kind === 'contract' && !t)
      ? docPath(p, date, 'contract')
      : docPath(p, date, 'tenant', t?.name || '');
  }
  const kind = tx ? (tx.type === 'in' ? 'income' : 'expense') : d.kind || 'expense';
  return docPath(p, date, kind);
}

function txForm(init, opts = {}) {
  if (init?.loanId) return Loans.pay(init);
  if (init?.id && isPeriodLocked(init.propertyId, init.date))
    return toast(L('Bu vergi dönemi kilitli.', 'This tax period is locked.'));
  const isEdit = !!init.id;
  const t = { type: 'out', category: '', desc: '', amount: null, ...init };
  const group = t.sharedId ? D.tx.filter(row => row.sharedId === t.sharedId) : [];
  const sharedEdit = group.length > 0;
  if (sharedEdit) {
    t.desc = t.sharedDesc || t.desc;
    t.amount = Number.isFinite(t.sharedTotal)
      ? t.sharedTotal
      : group.reduce((sum, row) => sum + row.amount, 0);
  }
  const p0 = propById(t.propertyId) || D.props[0];
  const existingDoc = isEdit
    ? D.docs.find(
        d =>
          d.txId === t.id ||
          (t.sharedId && (d.sharedId === t.sharedId || group.some(row => row.id === d.txId))),
      )
    : null;
  if (!isEdit && t.propertyId && (!t.date || t.date === todayISO())) t.date = todayISO(propById(t.propertyId));
  const today0 = todayISO(propById(t.propertyId));
  const dueOf = () => {
    if (t.recurringId && t.recurPeriod) {
      const r = D.recurring.find(x => x.id === t.recurringId);
      const [y, m] = t.recurPeriod.split('-').map(Number);
      if (r?.leaseId) return rentPeriod(r.lease, t.recurPeriod)?.due || null;
      if (r) return `${t.recurPeriod}-${pad(Math.min(r.day || 1, lastDay(y, m)))}`;
    }
    return t.pending ? init.date : null;
  };
  const dueDate = dueOf();
  // Kontrat kirasında ait olduğu ay seçilebilir: kendi ayı + henüz yatmamış aylar
  const rentRule = t.recurringId && t.recurPeriod ? D.recurring.find(x => x.id === t.recurringId && x.leaseId && x.lease?.from) : null,
    rentMonths = rentRule
      ? [...new Set([t.recurPeriod, ...leaseOccurrences(propById(rentRule.propertyId), rentRule.lease).filter(x => !x.taken && x.dueDate <= addDays(today0, 62)).map(x => x.key)])].sort()
      : [];
  const confirmedInit = isEdit ? !t.pending : (t.date || today0) <= today0;
  openModal(
    `
    <div class="spread"><h3>${esc(opts.title || (isEdit ? 'Kaydı düzenle' : 'Yeni kayıt'))}</h3><button class="link" id="fClose">Kapat</button></div>
    <div class="seg" id="fType">
      <button data-t="in" class="${t.type === 'in' ? 'on-in' : ''}">Gelir</button>
      <button data-t="out" class="${t.type === 'out' ? 'on-out' : ''}">Gider</button>
    </div>
    <label class="fld"><span>Mülk</span><select class="sel" id="fProp" ${isEdit && t.sharedId ? 'disabled' : ''}>
      ${D.props.map(p => `<option value="${p.id}" ${p.id === p0.id ? 'selected' : ''}>${esc(p.name)} (${CURS[p.currency].label})</option>`).join('')}</select></label>
    ${isEdit ? '' : '<div class="copy-last" id="fCopy"></div>'}
    <div class="fields2 transaction-date">
      <div class="fld"><label for="fDate">Tarih (paranın yattığı/çıktığı gün)</label><input class="inp" type="date" id="fDate" value="${t.date}"></div>
      <label class="fld"><span>Kategori</span><select class="sel" id="fCat"></select></label>
    </div><div class="quick-dates"><button type="button" class="chip" data-qd="today">Bugün</button><button type="button" class="chip" data-qd="yday">Dün</button>${dueDate ? `<button type="button" class="chip" data-qd="due">Vade günü</button>` : ''}</div><div class="small late" id="fDateWarn"></div>
    ${rentMonths.length ? `<label class="fld"><span>${L('Hangi ayın kirası', 'Rent for which month')}</span><select class="sel" id="fRentMonth">${rentMonths.map(k => `<option value="${k}" ${k === t.recurPeriod ? 'selected' : ''}>${monthLabel(k)}</option>`).join('')}</select></label>` : ''}
    <label class="fld"><span>Açıklama</span><input class="inp" id="fDesc" list="descList" value="${esc(t.desc)}" placeholder="Örn. Kira, HOA Fee, Musluk Tamiri" autocomplete="off">
      <datalist id="descList"></datalist></label>
    <label class="fld"><span id="fAmtLbl">Meblağ</span><input class="inp" id="fAmt" inputmode="decimal" value="${t.amount ?? ''}" placeholder="0,00 · 1250+340 yazabilirsin"></label>
    <div class="ratebox" id="fAmtCalc"></div>
    <label class="checks confirm-box"><label><input type="checkbox" id="fConfirmed" ${confirmedInit ? 'checked' : ''}> <span id="fConfLbl">Yattı (onaylandı)</span></label></label>
    <div class="ratebox" id="fConfInfo"></div>
    ${isEdit && rentRule && !t.pending ? `<button type="button" class="btn small" id="fRentState">${L('Kısmen yattı / yatmadı…', 'Partly paid / not paid…')}</button>` : ''}
    <details class="more" id="fMore"><summary>Ayrıntılar · <span id="fRateSum"></span></summary>
      <label class="fld"><span id="fRateLbl">Kur →AUD</span><input class="inp" id="fRate" inputmode="decimal" value="${t.rate ?? ''}"></label>
      <div class="ratebox" id="fRateInfo">${t.rateSource ? 'Kaynak: ' + esc(t.rateSource) : ''}</div>
    </details>
    ${t.monthOnly ? '<label class="checks"><span><input type="checkbox" id="fExact"> İşlemin kesin gününü doğruladım</span></label>' : ''}
    <div id="fShareBox" ${sharedEdit || (t.type === 'out' && !isEdit) ? '' : 'hidden'}>
      <div class="checks" ${sharedEdit ? 'hidden' : ''}><label><input type="checkbox" id="fShared"> <span id="fSharedLbl">Diğer evlerle bölüştür</span></label></div>
      <div id="fShareOpts" ${sharedEdit ? '' : 'hidden'}><div class="checks" id="fShareProps"></div><div class="split-preview" id="fSplit"></div></div>
    </div>
    <label class="fld"><span>Belge (fiş/fatura) ${existingDoc ? '· mevcut: ' + esc(existingDoc.filename) : ''}</span>
      <input class="inp" type="file" id="fFile" accept="image/*,application/pdf"></label>
    <div class="ratebox" id="fEkInfo">${t.ek ? 'Belge no: ' + esc(t.ek) : 'Belge eklenirse otomatik Ek numarası verilir.'}</div>
    <div class="row" style="justify-content:space-between;margin-top:8px">
      ${isEdit ? '<button class="btn danger" id="fDel">Sil</button>' : '<span></span>'}
      <button class="btn primary" id="fSave">Kaydet</button>
    </div>`,
    el => {
      let type = t.type;
      const fillCats = () => {
        const sel = $('#fCat', el);
        const categories = Categories.keys(type, useOf(curProp()), t.category);
        sel.innerHTML = categories
          .map(c => `<option value="${esc(c)}" ${c === t.category ? 'selected' : ''}>${esc(c)}</option>`)
          .join('');
        if (!t.category) sel.value = type === 'in' ? 'Kira' : 'Diğer';
      };
      const curProp = () => propById($('#fProp', el).value);
      const updLabels = () => {
        const p = curProp();
        const c = CURS[p.currency].label;
        $('#fAmtLbl', el).textContent = `${sharedEdit || opts.shared ? 'Toplam meblağ' : 'Meblağ'} (${c})`;
        $('#fRateLbl', el).textContent = `Kur ${c}→AUD`;
        $('#fConfLbl', el).textContent = type === 'in' ? 'Yattı (onaylandı)' : 'Ödendi (onaylandı)';
      };
      let rateSource = t.rateSource || '',
        rateDate = t.rateDate || '',
        rateEst = !!t.rateEst,
        rateManual = isManualRate(t);
      const rateSum = () => {
        const v = $('#fRate', el).value;
        $('#fRateSum', el).textContent = !v
          ? 'kur yok'
          : `${rateEst ? '≈ ' : ''}${L('kur', 'rate')} ${v}${rateManual ? ' · ' + L('elle', 'manual') : rateSource && !rateEst ? ' · ' + rateSource : ''}`;
      };
      // Form kapandıysa ya da yerine başkası açıldıysa geç gelen kur yanıtı yok sayılır
      const formNode = $('#fDate', el);
      const alive = () => formNode.isConnected && $('#fDate', el) === formNode;
      const loadRate = async force => {
        if (!alive()) return;
        if (!force && $('#fRate', el).value) return rateSum();
        const p = curProp();
        const d = $('#fDate', el).value;
        if (!d) return;
        if (force) {
          rateSource = '';
          rateDate = '';
          rateEst = false;
          rateManual = false;
        }
        const before = $('#fRate', el).value;
        const estimate = async msg => {
          await Forecast.load();
          if (!alive()) return;
          const est = Forecast.rate(p.currency, d.slice(0, 7));
          if ($('#fDate', el).value !== d || $('#fRate', el).value !== before) return;
          if (est) {
            $('#fRate', el).value = Number(est.toFixed(6));
            rateEst = true;
            rateSource = L('≈ tahmin', '≈ estimate');
            rateDate = '';
          }
          $('#fRateInfo', el).textContent = est
            ? msg
            : 'Kur alınamadı (çevrimdışı?). Elle girebilir ya da boş bırakıp sonra tamamlayabilirsin.';
          rateSum();
        };
        if (d > todayISO(curProp()))
          return estimate(
            L(
              '≈ Tahmini kur. Tarih gelince gerçek kur kendiliğinden konur.',
              '≈ Estimated rate. The real rate is filled in automatically when the date arrives.',
            ),
          );
        $('#fRateInfo', el).textContent = 'Kur alınıyor…';
        const r = await Rates.get(p.currency, d);
        if (!alive()) return;
        if (
          $('#fDate', el).value !== d ||
          curProp()?.currency !== p.currency ||
          $('#fRate', el).value !== before
        )
          return;
        if (r) {
          $('#fRate', el).value = r.rate;
          rateSource = r.source;
          rateDate = r.rateDate;
          rateEst = false;
          $('#fRateInfo', el).textContent = 'Kaynak: ' + r.source;
          rateSum();
        } else
          estimate(
            L(
              '≈ Gerçek kur alınamadı, tahmin kondu. İnternet gelince düzelir.',
              '≈ Real rate unavailable, an estimate was used. It is corrected once online.',
            ),
          );
      };
      const dateWarn = () => {
        const d = $('#fDate', el).value,
          bought = acqOf(curProp()).date,
          k = t.recurPeriod || (isEdit ? '' : t.date?.slice(0, 7));
        $('#fDateWarn', el).textContent =
          bought && d && d < bought
            ? '⚠️ ' + L(`Bu tarih evin alış tarihinden (${fmtDate(bought)}) önce.`, `This date is before the purchase date (${fmtDate(bought)}).`)
            : !rentMonths.length && k && k < todayISO().slice(0, 7) && d === todayISO(curProp())
              ? '⚠️ ' + L(`Bu kayıt ${monthLabel(k)} dönemine ait ama tarihi bugün. "Vade günü"ne almak ister misin?`, `This entry belongs to ${monthLabel(k)} but is dated today.`)
              : '';
      };
      const confState = () => {
        dateWarn();
        const d = $('#fDate', el).value;
        const box = $('#fConfirmed', el);
        if (d > todayISO(curProp()) && !(t.early && d === t.date)) {
          box.checked = false;
          box.disabled = true;
          $('#fConfInfo', el).textContent = L(
            'Tarih ileride: kayıt onay bekler. O gün gelince kutuyla onaylarsın; 3 gün içinde onaylanmazsa anımsatıcı gelir.',
            'Future date: the record waits for confirmation. Tick it when the money moves; a reminder comes if it is not confirmed within 3 days.',
          );
        } else {
          box.disabled = false;
          $('#fConfInfo', el).textContent = box.checked
            ? ''
            : L(
                'Onaylanmamış kayıt toplamlara ve vergiye girmez.',
                'Unconfirmed records are not counted in totals or tax.',
              );
        }
      };
      // Son kayıtlardan kopyala + açıklama önerileri (önce bu mülk)
      const refreshHelpers = () => {
        const p = curProp();
        const same = D.tx
          .filter(x => x.type === type && !x.sharedId)
          .sort((a, b) => b.date.localeCompare(a.date));
        const mine = same.filter(x => x.propertyId === p.id);
        const descs = [...new Set([...mine, ...same].map(x => x.desc))].slice(0, 60);
        $('#descList', el).innerHTML = descs.map(d => `<option value="${esc(d)}">`).join('');
        const box = $('#fCopy', el);
        if (!box) return;
        const seen = new Set();
        const last = [];
        for (const x of mine) {
          const k = x.desc + '|' + x.category;
          if (seen.has(k)) continue;
          seen.add(k);
          last.push(x);
          if (last.length === 3) break;
        }
        box.innerHTML = last.length
          ? `<span class="small muted">${L('Son kayıttan kopyala:', 'Copy a recent record:')}</span>` +
            last
              .map(
                (x, i) =>
                  `<button type="button" class="chip" data-copy="${i}">${esc(x.desc)} · ${fmtNum(x.amount)}</button>`,
              )
              .join('')
          : '';
        $$('[data-copy]', box).forEach(
          b =>
            (b.onclick = () => {
              const x = last[+b.dataset.copy];
              t.category = x.category;
              fillCats();
              $('#fCat', el).value = x.category;
              $('#fDesc', el).value = x.desc;
              $('#fAmt', el).value = String(x.amount).replace('.', I18N.lang === 'en' ? '.' : ',');
              $('#fAmt', el).dispatchEvent(new Event('input'));
            }),
        );
      };
      // Bölüştürme: aynı para birimindeki evler; pay eşit dağılır, elle de değiştirilebilir
      let manualShares = sharedEdit && group.some((row, i, a) => Math.abs(row.amount - a[0].amount) > 0.011);
      // Ortak gider sadece ABD evleri arasında (aynı para birimi)
      const sameCur = () =>
        D.props.filter(
          x =>
            x.currency === curProp().currency &&
            (Countries.normalize(x.country) === 'US' || group.some(row => row.propertyId === x.id)),
        );
      const shareVisible = () => {
        const can = Countries.normalize(curProp().country) === 'US' && sameCur().length >= 2;
        $('#fShareBox', el).hidden = !(sharedEdit || (can && !isEdit && (type === 'out' || opts.shared)));
        $('#fSharedLbl', el).textContent = 'Diğer ABD evleriyle bölüştür';
      };
      const shareUpd = () => {
        const p = curProp();
        const box = $('#fShareProps', el);
        if (box.dataset.cur !== p.currency) {
          box.dataset.cur = p.currency;
          manualShares = sharedEdit && manualShares;
          box.innerHTML = sameCur()
            .map(x => {
              const old = group.find(row => row.propertyId === x.id);
              const on = sharedEdit ? !!old : true;
              return `<div class="share-row"><label><input type="checkbox" value="${esc(x.id)}" ${on ? 'checked' : ''}> ${esc(x.name)}</label>
            <input class="inp" data-share="${esc(x.id)}" inputmode="decimal" value="${old ? old.amount : ''}" ${on ? '' : 'disabled'}></div>`;
            })
            .join('');
          $$('input[type=checkbox]', box).forEach(
            i =>
              (i.onchange = () => {
                $(`[data-share="${i.value}"]`, box).disabled = !i.checked;
                if (!i.checked) $(`[data-share="${i.value}"]`, box).value = '';
                manualShares = false;
                shareUpd();
              }),
          );
          $$('[data-share]', box).forEach(
            i =>
              (i.oninput = () => {
                manualShares = true;
                shareSummary();
              }),
          );
        }
        const chosen = $$('input[type=checkbox]:checked', box).map(i => i.value);
        const amt = evalAmount($('#fAmt', el).value);
        if (!manualShares && chosen.length && amt) {
          const parts = splitAmount(amt, chosen.length);
          chosen.forEach((id, i) => {
            $(`[data-share="${id}"]`, box).value = String(parts[i]).replace('.', ',');
          });
        }
        shareSummary();
      };
      const shareParts = () =>
        $$('#fShareProps input[type=checkbox]:checked', el).map(i => ({
          p: propById(i.value),
          amount: parseAmount($(`[data-share="${i.value}"]`, el).value),
        }));
      const shareSummary = () => {
        const amt = evalAmount($('#fAmt', el).value);
        const parts = shareParts();
        if (!amt || !parts.length) {
          $('#fSplit', el).textContent = 'Tutarı ve evleri seç.';
          return;
        }
        const sum = r2(parts.reduce((a, x) => a + (x.amount || 0), 0));
        const diff = r2(amt - sum);
        $('#fSplit', el).textContent =
          `${manualShares ? 'Elle pay' : 'Eşit pay'} · ${parts.length} ev${Math.abs(diff) >= 0.01 ? ` · dağıtılmayan: ${fmtNum(diff)}` : ' ✓'}`;
      };
      fillCats();
      updLabels();
      shareVisible();
      refreshHelpers();
      confState();
      rateSum();
      if (sharedEdit) shareUpd();
      $('#fConfirmed', el).onchange = confState;
      $('#fRate', el).oninput = () => {
        rateManual = true;
        rateEst = false;
        rateSource = 'Elle';
        rateDate = '';
        $('#fRateInfo', el).textContent = L(
          'Elle girilen kur; uygulama değiştirmez.',
          'Manual rate; the app will not change it.',
        );
        rateSum();
      };
      $$('[data-qd]', el).forEach(
        b =>
          (b.onclick = () => {
            const v =
              b.dataset.qd === 'today'
                ? todayISO(curProp())
                : b.dataset.qd === 'yday'
                  ? addDays(todayISO(curProp()), -1)
                  : dueDate;
            $('#fDate', el).value = v;
            $('#fDate', el).dispatchEvent(new Event('change'));
          }),
      );
      $('#fAmt', el).onblur = () => {
        const raw = $('#fAmt', el).value;
        if (!/[+\-−]/.test(raw.replace(/^[+\-]/, ''))) return;
        const v = evalAmount(raw);
        if (Number.isFinite(v)) {
          $('#fAmt', el).value = String(v).replace('.', I18N.lang === 'en' ? '.' : ',');
          $('#fAmt', el).dispatchEvent(new Event('input'));
        }
      };
      $$('#fType button', el).forEach(
        b =>
          (b.onclick = () => {
            type = b.dataset.t;
            t.category = '';
            $$('#fType button', el).forEach(
              x => (x.className = x.dataset.t === type ? (type === 'in' ? 'on-in' : 'on-out') : ''),
            );
            fillCats();
            shareVisible();
            updLabels();
            refreshHelpers();
          }),
      );
      $('#fProp', el).onchange = () => {
        t.category = $('#fCat', el).value;
        fillCats();
        updLabels();
        shareVisible();
        refreshHelpers();
        dateWarn();
        $('#fRate', el).value = '';
        loadRate(true);
        if (!$('#fShareOpts', el).hidden) shareUpd();
      };
      $('#fDate', el).onchange = () => {
        confState();
        if (rateManual) return;
        $('#fRate', el).value = '';
        loadRate(true);
      };
      $('#fAmt', el).oninput = () => {
        const raw = $('#fAmt', el).value;
        const v = evalAmount(raw);
        $('#fAmtCalc', el).textContent = /\d[+\-−]/.test(raw) && Number.isFinite(v) ? `= ${fmtNum(v)}` : '';
        if (!$('#fShareOpts', el).hidden) shareUpd();
      };
      $('#fShared', el) &&
        ($('#fShared', el).onchange = e => {
          $('#fShareOpts', el).hidden = !e.target.checked;
          if (e.target.checked) shareUpd();
        });
      $('#fClose', el).onclick = closeModal;
      if ($('#fRentState', el)) $('#fRentState', el).onclick = () => rentForm(propById(rentRule.propertyId), rentRule.lease, t.recurPeriod);
      loadRate(false);

      $('#fSave', el).onclick = async () => {
        const btn = $('#fSave', el);
        if (btn.disabled) return;
        btn.disabled = true;
        try {
          await saveTx();
        } finally {
          btn.disabled = false;
        }
      };
      const saveTx = async () => {
        const p = curProp();
        const date = $('#fDate', el).value;
        const desc = $('#fDesc', el).value.trim();
        const amount = evalAmount($('#fAmt', el).value);
        const rateIn = parseAmount($('#fRate', el).value);
        const pending = (date > todayISO(p) && !(t.early && date === t.date)) || !$('#fConfirmed', el).checked;
        if (!date) return toast('Tarih gerekli');
        if (!desc) return toast('Açıklama gerekli');
        if (!Number.isFinite(amount) || amount <= 0) return toast('Meblağ pozitif bir sayı olmalı');
        if (rateIn !== null && (!Number.isFinite(rateIn) || rateIn <= 0))
          return toast('Kur pozitif bir sayı olmalı');
        const file = $('#fFile', el).files[0] || null;
        let document;
        try {
          if (file) document = await checkedDocument(file);
        } catch (error) {
          toast(error.message);
          return;
        }
        const base = {
          type,
          date,
          desc,
          category: $('#fCat', el).value,
          amount,
          rate: rateIn,
          pending,
          rateEst: rateIn !== null && rateEst && !rateManual,
          rateManual: rateIn !== null && rateManual,
          rateSource: rateIn === null ? '' : rateManual ? 'Elle' : rateSource || 'Elle',
          rateDate: rateIn === null || rateEst ? '' : rateDate || date,
          recurringId: t.recurringId || null,
          recurPeriod: $('#fRentMonth', el)?.value || t.recurPeriod || null,
        };
        if (!isEdit) base.createdBy = who();
        else base.editedBy = who();
        const sharedOn =
          sharedEdit || (!isEdit && (opts.shared || (type === 'out' && $('#fShared', el).checked)));
        if (sharedOn) {
          const parts = shareParts();
          const chosen = parts.map(x => x.p);
          if (chosen.length < 2) return toast('Ortak kayıt için aynı para biriminden en az iki ev seç.');
          if (!amount) return toast('Ortak gider için tutar gerekli');
          if (parts.some(x => !Number.isFinite(x.amount) || x.amount <= 0))
            return toast('Her evin payı pozitif bir tutar olmalı');
          if (Math.abs(r2(parts.reduce((a, x) => a + x.amount, 0)) - amount) >= 0.01)
            return toast('Payların toplamı toplam tutara eşit olmalı');
          base.shares = parts.map(x => x.amount);
          const sharedId = t.sharedId || uid();
          const sharedEk = file ? `OG-${sharedId.slice(0, 8)}` : null;
          const { entries, removed } = sharedEdits(group, chosen, base, sharedId, sharedEk);
          await DB.insertAll('tx', [...entries, ...removed], { replace: true });
          if (file) {
            await attachDoc(entries[0], chosen[0], file, document);
            if (existingDoc) await deleteDoc(existingDoc.id);
          } else if (existingDoc && removed.some(row => row.id === existingDoc.txId)) {
            const stored = await DB.get('docs', existingDoc.id);
            if (stored && !stored.deleted)
              await save('docs', {
                ...stored,
                sharedId,
                txId: entries[0].id,
                propertyId: entries[0].propertyId,
              });
          }
          await loadAll();
          Sync.schedule();
          closeModal();
          toast(`Ortak ${type === 'in' ? 'gelir' : 'gider'} ${chosen.length} eve bölündü`);
          render();
          return;
        }
        const rec = {
          ...t,
          ...base,
          id: t.id || uid(),
          propertyId: p.id,
          currency: p.currency,
          monthOnly: !!t.monthOnly && date === t.date && !$('#fExact', el)?.checked,
        };
        // ay veya mülk değiştiyse Ek numarası yeniden
        if (
          rec.ek &&
          isEdit &&
          (init.propertyId !== rec.propertyId || init.date.slice(0, 7) !== date.slice(0, 7))
        )
          rec.ek = nextEk(rec.propertyId, date.slice(0, 7), rec.id);
        if (file && !rec.ek) rec.ek = nextEk(rec.propertyId, date.slice(0, 7), rec.id);
        // Aynı kalemin aynı ayı bu arada girildiyse ikinci kez yazma
        if (!isEdit && rec.recurringId && rec.recurPeriod) {
          const rule = D.recurring.find(x => x.id === rec.recurringId);
          if (rule && occTaken(rule, rec.recurPeriod)) {
            closeModal();
            render();
            return toast(L('Bu ayın kaydı zaten var; ikinci kez yazılmadı.', 'This month is already recorded.'), 4000);
          }
          rec.id = freeRecTxId(rec.recurringId, rec.recurPeriod);
        }
        await save('tx', rec);
        if (file) {
          if (existingDoc) await deleteDoc(existingDoc.id);
          await attachDoc(rec, p, file, document);
        } else if (existingDoc && isEdit) await updateDocPath(existingDoc.id, rec, p);
        closeModal();
        toast(isEdit ? 'Güncellendi' : 'Kaydedildi');
        render();
      };
      if (isEdit)
        $('#fDel', el).onclick = async () => {
          const group = t.sharedId ? D.tx.filter(x => x.sharedId === t.sharedId) : [t];
          const msg =
            group.length > 1
              ? `Bu ortak gider ${group.length} evde kayıtlı. Hepsi silinsin mi?`
              : 'Bu kayıt silinsin mi?';
          if (!(await confirmBox(msg))) return;
          for (const g of group) {
            await softDelete('tx', { ...g });
            for (const d of D.docs.filter(x => x.txId === g.id)) await deleteDoc(d.id);
          }
          toast('Silindi');
          render();
        };
      Simple.txForm(el);
    },
  );
}

function sharedEdits(group, properties, base, sharedId, sharedEk) {
  const previous = new Map(group.map(row => [row.propertyId, row]));
  const sameAllocation =
    group.length === properties.length &&
    properties.every(property => previous.has(property.id)) &&
    Math.round(group.reduce((sum, row) => sum + row.amount, 0) * 100) === Math.round(base.amount * 100);
  const parts = base.shares || splitAmount(base.amount, properties.length);
  const updatedAt = Date.now();
  const kind = base.type === 'in' ? 'gelir' : 'gider';
  const entries = properties.map((property, index) => {
    const old = previous.get(property.id);
    const { shares, ...rest } = base;
    return {
      ...old,
      ...rest,
      id: old?.id || uid(),
      propertyId: property.id,
      currency: property.currency,
      amount: base.shares ? parts[index] : sameAllocation ? old.amount : parts[index],
      sharedId,
      sharedTotal: base.amount,
      sharedDesc: base.desc,
      desc: `${base.desc} - ortak ${kind} (${properties.length} ev)`,
      ek: sharedEk || old?.ek || null,
      updatedAt,
    };
  });
  const selected = new Set(properties.map(property => property.id));
  const removed = group
    .filter(row => !selected.has(row.propertyId))
    .map(row => ({ ...row, deleted: true, updatedAt }));
  return { entries, removed };
}

function splitAmount(total, n) {
  const base = Math.floor((total / n) * 100) / 100;
  const parts = Array(n).fill(base);
  parts[n - 1] = r2(total - base * (n - 1));
  return parts;
}

async function checkedDocument(file) {
  if (!file || !file.size || file.size > 25 * 1024 * 1024)
    throw new Error('En fazla 25 MB büyüklüğünde bir belge seç.');
  const header = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const text = new TextDecoder().decode(header);
  const format = text.startsWith('%PDF-')
    ? ['pdf', 'application/pdf']
    : header[0] === 255 && header[1] === 216 && header[2] === 255
      ? ['jpg', 'image/jpeg']
      : header[0] === 137 && text.slice(1, 4) === 'PNG'
        ? ['png', 'image/png']
        : text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP'
          ? ['webp', 'image/webp']
          : text.slice(4, 8) === 'ftyp' && /^(heic|heix|mif1)$/.test(text.slice(8, 12))
            ? ['heic', 'image/heic']
            : null;
  if (!format) throw new Error('PDF, JPEG, PNG, WebP veya HEIC belge seç.');
  return {
    extension: format[0],
    mime: format[1],
    blob: new Blob([await file.arrayBuffer()], { type: format[1] }),
  };
}
async function attachDoc(tx, p, file, document) {
  const id = uid();
  const shared = !!tx.sharedId;
  const filename = `${tx.ek}_${safeName(tx.sharedDesc || tx.desc)}_${id.slice(0, 8)}.${document.extension}`;
  const path = shared
    ? `Ortak Giderler/${tx.date.slice(0, 4)}/${DOC_DIRS.expense}/${tx.date.slice(5, 7)}`
    : docPath(p, tx.date, tx.type === 'in' ? 'income' : 'expense');
  await save('docs', {
    id,
    txId: tx.id,
    sharedId: tx.sharedId || null,
    propertyId: p.id,
    kind: 'expense',
    date: tx.date,
    path,
    filename,
    mime: document.mime,
    size: file.size,
    blob: document.blob,
    status: 'pending',
    createdBy: who(),
    createdAt: Date.now(),
  });
}
/** Belge menüsü: sil / başka mülke taşı. pCloud'daki dosya bir sonraki eşitlemede silinir/taşınır. */
function docMenu(doc) {
  if (!doc) return;
  const tx = doc.txId ? D.tx.find(t => t.id === doc.txId) : null;
  const movable = !doc.txId && !doc.sharedId && !doc.tenantId;
  const others = D.props.filter(p => p.id !== doc.propertyId);
  openModal(
    `<div class="spread"><h3>Belge</h3><button class="link" id="dmClose">Kapat</button></div>
    <p class="document-name" style="margin-top:0">${esc(doc.filename)}</p>
    <p class="muted small">${esc(propById(doc.propertyId)?.name || '')} · ${fmtDate(doc.date)}${tx ? ' · ' + esc(tx.desc) : ''}</p>
    ${
      movable && others.length
        ? `<label class="fld"><span>Başka mülke taşı</span><select class="sel" id="dmProp">${propertyOptions(others)}</select></label>
      <button class="btn block" id="dmMove">Taşı</button>`
        : tx
          ? '<p class="muted small">Bu belge bir kayda bağlı; mülkünü değiştirmek için kaydı düzenle.</p>'
          : ''
    }
    <div class="row" style="justify-content:space-between;margin-top:14px"><button class="btn danger" id="dmDel">Belgeyi sil</button></div>`,
    el => {
      $('#dmClose', el).onclick = closeModal;
      $('#dmDel', el).onclick = async () => {
        if (
          !(await confirmBox(
            `"${doc.filename}" silinsin mi? pCloud'daki kopyası da silinir (Crypto'ya taşıdıklarına dokunulmaz).`,
          ))
        )
          return;
        await deleteDoc(doc.id);
        toast('Belge silindi');
        render();
      };
      $('#dmMove', el) &&
        ($('#dmMove', el).onclick = async () => {
          const target = propById($('#dmProp', el).value);
          if (!target) return;
          const d = await DB.get('docs', doc.id);
          if (!d) return;
          const fromPath = d.cloudFromPath || d.path;
          d.propertyId = target.id;
          d.path = docPath(target, d.date, d.kind || 'expense');
          if (d.status === 'cloud' && d.cloudFileId) {
            d.cloudOp = 'move';
            d.cloudFromPath = fromPath;
          }
          await save('docs', d);
          closeModal();
          toast(`Belge ${target.name} mülküne taşındı`);
          render();
        });
    },
  );
}
/** Belgeyi sil; pCloud'a yüklenmişse dosyayı silme işi eşitlemeye bırakılır */
async function deleteDoc(id) {
  const d = await DB.get('docs', id);
  if (!d || d.deleted) return;
  markDocDeleted(d);
  await save('docs', d);
}
function markDocDeleted(d) {
  d.blob = null;
  d.deleted = true;
  if (d.cloudFileId && ['cloud', 'done'].includes(d.status)) d.cloudOp = 'delete';
  d.updatedAt = Date.now();
  return d;
}
/** Sahibi silinmiş belgeleri sil (pCloud'dan da, sıradaki eşitlemede).
 *  Sahip: kayıt (tx), not, mülk. Ortak gider belgesi grubun bütün kayıtları silinince gider.
 *  Yalnızca silinmiş olarak işaretli (mezar taşı olan) sahiplere bakar; bilinmeyen sahip belgeyi sildirmez. */
let purgingDocs = false;
async function purgeOrphanDocs() {
  if (purgingDocs || !DB.db) return 0;
  purgingDocs = true;
  try {
    const docs = (await DB.all('docs')).filter(d => !d.deleted);
    if (!docs.length) return 0;
    const txs = await DB.all('tx'),
      props = new Map((await DB.all('props')).map(p => [p.id, p])),
      txById = new Map(txs.map(t => [t.id, t])),
      sharedLive = new Map();
    for (const t of txs) if (t.sharedId && !t.deleted && !sharedLive.has(t.sharedId)) sharedLive.set(t.sharedId, t);
    let n = 0;
    for (const d of docs) {
      let orphan = false;
      if (d.sharedId) {
        const live = sharedLive.get(d.sharedId);
        if (!live) orphan = txs.some(t => t.sharedId === d.sharedId);
        else if (txById.get(d.txId)?.deleted) {
          d.txId = live.id;
          d.propertyId = live.propertyId;
          d.updatedAt = Date.now();
          await DB.put('docs', d);
        }
      } else {
        const p = props.get(d.propertyId);
        orphan =
          !!p?.deleted ||
          !!(d.txId && txById.get(d.txId)?.deleted) ||
          !!(d.noteId && (p?.notes || []).some(x => x.id === d.noteId && x.deleted));
      }
      if (orphan) {
        await DB.put('docs', markDocDeleted(d));
        n++;
      }
    }
    if (n) {
      await loadAll();
      Sync.schedule();
    }
    return n;
  } finally {
    purgingDocs = false;
  }
}

/** Sözleşme belgelerini kapsayan kiracılıkla eşleştir; eşleşmeyen sözleşme kiracısız kalır. */
function docContractTenant(d) {
  if (d.tenantId || d.kind !== 'contract' || d.txId) return null;
  const p = propById(d.propertyId);
  if (!p) return null;
  const date = d.date || '';
  const hits = leaseData(p).leases.filter(c => c.from && date >= addDays(c.from, -60) && date <= leaseEnd(c));
  return hits.length === 1 ? hits[0].tenantId : null;
}
/** Yeni klasör yapısına göre yeri değişecek belgeler. */
function docsRelocationPlan() {
  return D.docs
    .filter(d => !d.deleted && d.path && !d.cloudOp)
    .map(d => {
      const tenantId = docContractTenant(d);
      const probe = tenantId ? { ...d, tenantId, docType: 'contract' } : d;
      return { d, tenantId, to: docTargetPath(probe) };
    })
    .filter(x => x.to && (x.to !== x.d.path || x.tenantId));
}
async function docsRelocate(list) {
  for (const { d, to, tenantId } of list) {
    const full = await DB.get('docs', d.id);
    if (!full || full.deleted) continue;
    const from = full.cloudFromPath || full.path;
    if (tenantId) Object.assign(full, { tenantId, docType: 'contract' });
    full.path = to;
    if (full.status === 'cloud' && full.cloudFileId && from !== to) {
      full.cloudOp = 'move';
      full.cloudFromPath = from;
    }
    full.updatedAt = Date.now();
    await DB.put('docs', full);
  }
  await loadAll();
  Sync.schedule();
}
function docsRelocationPrompt(force = false) {
  const list = docsRelocationPlan();
  if (!list.length) {
    if (force) toast(L('Bütün belgeler doğru klasörde.', 'All documents are in the right folder.'));
    return;
  }
  if (!force && store('docsRelocateSnooze') === APP_VERSION) return;
  const short = x => x.split('/').slice(-3).join('/');
  openModal(
    `<h3>${L('Belgeler yeni klasör yapısına taşınsın mı?', 'Move documents to the new folder layout?')}</h3>
    <p class="small muted">${L(`${list.length} belgenin yeri değişecek. pCloud'daki dosyalar sıradaki eşitlemede taşınır, boş kalan eski klasörler silinir.`, `${list.length} documents will move. pCloud files move on the next sync; empty old folders are removed.`)}</p>
    <div class="card list relocate-list">${list
      .slice(0, 15)
      .map(
        x =>
          `<div class="relocate-row"><strong>${esc(x.d.filename)}</strong><span class="small muted">${esc(short(x.d.path))} → ${esc(short(x.to))}</span></div>`,
      )
      .join('')}${list.length > 15 ? `<div class="small muted">+${list.length - 15}</div>` : ''}</div>
    <div class="row formfoot">${mb('later', 'Sonra|Later')}${mb('go', 'Taşı|Move', 'primary')}</div>`,
    () => {
      mc('later', () => {
        store('docsRelocateSnooze', APP_VERSION);
        closeModal();
      });
      mc('go', async () => {
        await docsRelocate(list);
        closeModal();
        toast(L('Belgeler taşınıyor; eşitlemeden sonra pCloud da güncellenir.', 'Documents queued to move; pCloud updates on sync.'), 4000);
        render();
      });
    },
  );
}

async function updateDocPath(docId, tx, p) {
  const d = await DB.get('docs', docId);
  if (!d) return;
  if (!d.blob || d.sharedId) return;
  const ext = d.filename.split('.').pop();
  const path = docPath(p, tx.date, tx.type === 'in' ? 'income' : 'expense'),
    filename = `${tx.ek}_${safeName(tx.sharedDesc || tx.desc)}.${ext}`;
  if (d.path !== path || d.filename !== filename) {
    d.path = path;
    d.filename = filename;
    d.status = 'pending';
    await save('docs', d);
  }
}

// ---------------- TEKRARLAYAN ----------------
function viewTekrar() {
  const p = propById(S.propId);
  if (!p) {
    S.view = 'kayit';
    return render();
  }
  const today = todayISO();
  // Sözleşmeden gelen kiralar da burada görünür; bitenler "bitti" yazar
  const rs = D.recurring.filter(r => r.propertyId === p.id && (!r.leaseId || r.lease?.from));
  const ended = r => (r.leaseId ? leaseEnd(r.lease) < today : !!r.end && r.end < today.slice(0, 7));
  rs.sort((a, b) => ended(a) - ended(b) || (b.start || '').localeCompare(a.start || ''));
  const row = r => {
    const rem = r.leaseId || ended(r) ? null : remainingInstallments(r),
      k = today.slice(0, 7),
      amount = r.leaseId ? rentAt(r.lease, today) || r.amount : recAmount(r, r.end && r.end < k ? r.end : k),
      year = r.freq === 'year';
    return `<div class="item due" data-r="${esc(r.id)}" data-lease="${esc(r.leaseId || '')}">
        <div><div class="t">${esc(r.desc)} ${r.leaseId ? `<span class="tag in">${L('sözleşmeden', 'from lease')}</span>` : ''}${ended(r) ? ` <span class="tag">${L('bitti', 'ended')}</span>` : r.active === false ? ' <span class="tag">' + L('pasif', 'inactive') + '</span>' : ''}</div>
        <div class="s">${year ? L(`Yılda bir · ${AYLAR[+(r.start || '0000-01').slice(5) - 1]} ayının ${r.day}'i`, `Yearly · day ${r.day} of month ${+(r.start || '0000-01').slice(5)}`) : L(`Her ayın ${r.day}'i`, `Day ${r.day} monthly`)}${r.start ? ` · ${monthLabel(r.start)} – ${r.end ? monthLabel(r.end) : '…'}` : ''}${rem !== null ? ` (${rem} ${L('kaldı', 'left')})` : ''}${r.steps?.length ? ' · ' + L('tutar değişiyor', 'amount varies') : ''}</div></div>
        <div class="t">${fmtMoney(amount, p.currency)}</div></div>`;
  };
  const block = (type, title) => {
    const list = rs.filter(r => r.type === type);
    return `<div class="card"><div class="spread"><h3>${title}</h3><button class="btn small" data-radd="${type}">+ ${title}</button></div>${
      list.length ? list.map(row).join('') : `<div class="muted small">${L('Tekrarlayan kayıt yok', 'No recurring entries')}</div>`
    }</div>`;
  };
  $('#view').innerHTML =
    `<div class="prop-head"><button class="back-btn" id="recordsBack">‹ <span>${esc(p.name)}</span></button></div><h2>${L('Tekrarlayan kayıtlar', 'Recurring entries')}</h2>
    <p class="muted small" style="margin-top:-6px">${L('Her ay ya da yılda bir tekrar eden gelir ve giderler. Sözleşmeden gelen kira burada da görünür; değiştirmek için dokununca Sözleşmeler açılır. Vadesi gelince "bekleyen" olarak çıkar, sen "Yattı/Ödendi" dersin.', 'Monthly income and expenses. Rent from a lease shows here too; tap it to open Leases. Each month they appear as pending until you confirm.')}</p>
    <div class="list">${block('in', L('Gelir', 'Income'))}${block('out', L('Gider', 'Expense'))}</div>`;
  $$('[data-r]').forEach(
    x =>
      (x.onclick = () => {
        if (x.dataset.lease) return openSub('lease');
        recForm(D.recurring.find(r => r.id === x.dataset.r));
      }),
  );
  $$('[data-radd]').forEach(
    b =>
      (b.onclick = () =>
        recForm(
          b.dataset.radd === 'out'
            ? { type: 'out', category: '', desc: '', propertyId: p.id }
            : { type: 'in', propertyId: p.id, category: 'Diğer', desc: '' },
        )),
  );
  $('#recordsBack').onclick = () => {
    if (history.state?.app && history.state.view === 'tekrar') return history.back();
    S.view = 'kayit';
    S.propOpen = S.propId;
    render();
  };
}
function recForm(init) {
  if (init.leaseId) return openLeaseForm(propById(init.propertyId), { id: init.leaseId });
  const isEdit = !!init.id;
  const r = {
    type: 'in',
    category: 'Kira',
    desc: 'Kira',
    amount: null,
    day: 1,
    start: todayISO().slice(0, 7),
    end: '',
    active: true,
    freq: 'month',
    steps: [],
    propertyId: S.propId || D.props[0].id,
    ...init,
  };
  r.steps = r.steps || [];
  const txt = v => (v == null ? '' : String(v).replace('.', I18N.lang === 'en' ? '.' : ','));
  const stepHTML = x =>
    `<div class="row nowrap step-row"><input class="inp" type="month" data-sf value="${esc(x.from || '')}" aria-label="${L('Hangi aydan itibaren', 'From month')}"><input class="inp" data-sa inputmode="decimal" autocomplete="off" value="${esc(txt(x.amount))}" placeholder="${L('Yeni tutar', 'New amount')}"><button type="button" class="btn small" data-sx aria-label="${L('Kaldır', 'Remove')}">×</button></div>`;
  openModal(
    `<div class="spread"><h3>${isEdit ? 'Tekrarlayanı düzenle' : 'Yeni tekrarlayan'}</h3><button class="link" id="rClose">Kapat</button></div><div class="mlform rec-form">
    <div class="seg" id="rType"><button data-t="in" class="${r.type === 'in' ? 'on-in' : ''}">Gelir</button><button data-t="out" class="${r.type === 'out' ? 'on-out' : ''}">Gider</button></div>
    <label class="fld"><span>Mülk</span><select class="sel" id="rProp">${D.props.map(p => `<option value="${p.id}" ${p.id === r.propertyId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
    <div class="fields2"><label class="fld"><span>Kategori</span><select class="sel" id="rCat"></select></label>
    <label class="fld"><span>Açıklama</span><input class="inp" id="rDesc" value="${esc(r.desc)}"></label></div>
    <div class="fields2"><label class="fld"><span>Tutar</span><input class="inp" id="rAmt" inputmode="decimal" autocomplete="off" value="${esc(txt(r.amount))}"></label>
    <label class="fld"><span>${L('Ne sıklıkta', 'How often')}</span><select class="sel" id="rFreq"><option value="month">${L('Her ay', 'Monthly')}</option><option value="year" ${r.freq === 'year' ? 'selected' : ''}>${L('Yılda bir', 'Yearly')}</option></select></label></div>
    <div class="fields2"><label class="fld"><span id="rStartLbl"></span><input class="inp" id="rStart" type="month" value="${r.start || ''}"></label>
    <label class="fld"><span>${L('Son ay (bu ay dahil, opsiyonel)', 'Last month (included, optional)')}</span><input class="inp" id="rEnd" type="month" value="${r.end || ''}"></label></div>
    <div class="fields2"><label class="fld"><span>Ayın kaçı</span><input class="inp" id="rDay" type="text" inputmode="numeric" pattern="[0-9]*" value="${r.day}"></label>
    <label class="checks rec-active"><label><input type="checkbox" id="rActive" ${r.active !== false ? 'checked' : ''}> Aktif</label></label></div>
    <div id="rSteps">${r.steps.map(stepHTML).join('')}</div>
    <button type="button" class="btn small" id="rStepAdd">+ ${L('Tutar şu aydan itibaren değişti', 'Amount changed from a month')}</button>
    <section class="formgroup" id="rPast" hidden></section>
    <div class="mlpreview" id="rSum"></div></div>
    <div class="row" style="justify-content:space-between">${isEdit ? '<button class="btn danger" id="rDel">Sil</button>' : '<span></span>'}<button class="btn primary" id="rSave">Kaydet</button></div>`,
    el => {
      let type = r.type;
      const past = pastPicker($('#rPast', el), { income: false, initial: isEdit ? 'later' : '' });
      const fill = () => {
        $('#rCat', el).innerHTML = Categories.keys(type, useOf(propById($('#rProp', el).value)), r.category)
          .map(c => `<option value="${esc(c)}" ${c === r.category ? 'selected' : ''}>${esc(c)}</option>`)
          .join('');
        if (!r.category) $('#rCat', el).value = 'Diğer';
      };
      fill();
      const recId = r.id || uid();
      const read = () => {
        const { lease, ...base } = r;
        return {
          ...base,
          id: recId,
          type,
          propertyId: $('#rProp', el).value,
          category: $('#rCat', el).value,
          desc: $('#rDesc', el).value.trim() || $('#rCat', el).value || 'Kira',
          amount: parseAmount($('#rAmt', el).value),
          day: Math.max(1, Math.min(31, parseInt($('#rDay', el).value, 10) || 1)),
          start: $('#rStart', el).value,
          end: $('#rEnd', el).value,
          active: $('#rActive', el).checked,
          freq: $('#rFreq', el).value,
          steps: $$('.step-row', el)
            .map(x => ({ from: $('[data-sf]', x).value, amount: parseAmount($('[data-sa]', x).value) }))
            .filter(x => x.from || x.amount !== null)
            .sort((a, b) => a.from.localeCompare(b.from)),
        };
      };
      const occs = (rec, until) => {
        const p = propById(rec.propertyId);
        if (!rec.start || !rec.active) return [];
        return monthKeys(rec.start, [rec.end || '9999-12', until.slice(0, 7)].sort()[0]).flatMap(k => {
          const o = recurrenceAt(rec, k);
          return o && o.date <= until ? [{ key: k, dueDate: o.date, amount: o.r.amount, r: o.r, p, taken: occTaken(rec, k) }] : [];
        });
      };
      const refresh = () => {
        const rec = read(),
          p = propById(rec.propertyId),
          today = todayISO(p),
          ok = rec.amount > 0 && rec.steps.every(x => x.from && x.amount > 0) && !(rec.end && rec.start > rec.end);
        $('#rStartLbl', el).textContent = rec.freq === 'year' ? L('İlk ödeme ayı', 'First payment month') : L('Başlangıç ayı', 'Start month');
        const due = ok ? occs(rec, today) : [];
        past.refresh(due.filter(x => x.key < today.slice(0, 7) || x.taken));
        const bought = acqOf(p).date,
          all = ok && rec.end ? occs(rec, rec.end + '-31') : [];
        $('#rSum', el).innerHTML = !ok
          ? rec.end && rec.start > rec.end
            ? `<span class="late">⚠️ ${L('Son ay, başlangıçtan önce olamaz.', 'Last month cannot be before the start.')}</span>`
            : `<span class="muted">${L('Tutarı girince özet görünür.', 'Enter the amount to see the summary.')}</span>`
          : `<strong>${rec.start ? monthLabel(rec.start) : '…'} – ${rec.end ? monthLabel(rec.end) : L('devam ediyor', 'ongoing')}</strong>${all.length ? ` · ${all.length} ${L('ödeme', 'payments')} = <strong>${fmtMoney(Money.sum(all, x => x.amount), p.currency)}</strong>` : ''}${
              !rec.end && due.length > 1 ? `<br><span class="late">⚠️ ${L(`Son ay seçmedin; bugüne kadar ${due.length} ödeme var ve sonra da devam eder.`, `No last month; ${due.length} payments up to today, and it continues.`)}</span>` : ''
            }${bought && rec.start && due[0]?.dueDate < bought ? `<br><span class="late">⚠️ ${L(`Alış tarihinden (${fmtDate(bought)}) önce başlıyor.`, `Starts before the purchase date (${fmtDate(bought)}).`)}</span>` : ''}`;
      };
      const bindSteps = () => $$('[data-sx]', el).forEach(b => (b.onclick = () => (b.closest('.step-row').remove(), refresh())));
      bindSteps();
      $('#rStepAdd', el).onclick = () => {
        $('#rSteps', el).insertAdjacentHTML('beforeend', stepHTML({}));
        bindSteps();
        refresh();
      };
      const form = $('.rec-form', el);
      form.addEventListener('input', e => !e.target.closest('#rPast') && refresh());
      form.addEventListener('change', e => !e.target.closest('#rPast') && refresh());
      refresh();
      $('#rProp', el).onchange = () => {
        r.category = $('#rCat', el).value;
        fill();
      };
      $$('#rType button', el).forEach(
        b =>
          (b.onclick = () => {
            type = b.dataset.t;
            r.category = type === 'in' ? 'Kira' : 'Kredi';
            $$('#rType button', el).forEach(
              x => (x.className = x.dataset.t === type ? (type === 'in' ? 'on-in' : 'on-out') : ''),
            );
            fill();
            refresh();
          }),
      );
      $('#rClose', el).onclick = requestCloseModal;
      $('#rSave', el).onclick = async () => {
        const btn = $('#rSave', el),
          rec = read();
        if (!(rec.amount > 0)) return toast('Tutar gerekli');
        if (rec.steps.some(x => !x.from || !(x.amount > 0))) return toast(L('Tutar değişikliği satırında ay ve tutar gerekli.', 'Each change needs a month and amount.'));
        if (rec.steps.some(x => rec.start && x.from <= rec.start)) return toast(L('Tutar değişikliği başlangıç ayından sonra olmalı.', 'Changes must be after the start month.'));
        if (rec.freq === 'year' && !rec.start) return toast(L('İlk ödeme ayını seç.', 'Pick the first payment month.'));
        if (rec.start && rec.end && rec.start > rec.end)
          return toast(L('Başlangıç bitişten sonra olamaz', 'Invalid date range'));
        if (
          rec.active &&
          rec.type === 'in' &&
          rec.category === 'Kira' &&
          D.recurring.some(
            x =>
              x.leaseId &&
              x.active !== false &&
              x.propertyId === rec.propertyId &&
              (!rec.end || x.start <= rec.end) &&
              (!x.end || !rec.start || x.end >= rec.start),
          )
        )
          return toast(
            L(
              'Bu dönemin kirası sözleşmeden geliyor; ikinci kez girme. Sözleşmeler ekranından yönet.',
              'A lease already tracks rent in this period. Manage it in Leases.',
            ),
            5000,
          );
        const picked = past.picked();
        if (picked === null) {
          $('#rPast', el).scrollIntoView({ block: 'center' });
          return toast(L('Geçmiş ödemeler yapıldı mı? Birini seç.', 'Choose what to do with past payments.'));
        }
        if (!rec.end && picked.length > 1 && !window.confirm(L(`Son ay seçmedin, bugüne kadar ${picked.length} ödeme işlenecek. Doğru mu?`, `No last month: ${picked.length} payments up to today will be recorded. Correct?`))) return;
        const linked = isEdit ? D.tx.filter(t => t.recurringId === rec.id && t.recurPeriod) : [],
          differs = ['day', 'desc', 'category', 'type', 'propertyId'].some(k => rec[k] !== r[k]) || rec.amount !== r.amount,
          stepsChanged = JSON.stringify(rec.steps) !== JSON.stringify(r.steps),
          gone = linked.filter(t => !recurrenceAt({ ...rec, active: true, skips: [] }, t.recurPeriod)),
          goneKept = gone.filter(t => !t.pending && !isPeriodLocked(t.propertyId, t.date));
        const now = Date.now(),
          changes = gone.filter(t => t.pending).map(t => ({ ...t, deleted: true, updatedAt: now }));
        if (goneKept.length && window.confirm(L(`${goneKept.length} kayıtlı ay yeni tarihlerin dışında kalıyor. Onlar da silinsin mi?`, `${goneKept.length} recorded months fall outside the new dates. Delete them too?`)))
          changes.push(...goneKept.map(t => ({ ...t, deleted: true, updatedAt: now })));
        btn.disabled = true;
        btn.textContent = L('Kaydediliyor…', 'Saving…');
        try {
          await save('recurring', rec);
          if (changes.length) {
            await DB.insertAll('tx', changes, { replace: true });
            await loadAll();
            Sync.schedule();
          }
          let z = { n: 0, noRate: 0 };
          if (picked.length) {
            const keys = new Set(picked.map(x => x.key)),
              saved = D.recurring.find(x => x.id === rec.id);
            z = await saveOccurrences(occs(saved, todayISO(propById(rec.propertyId))).filter(x => keys.has(x.key)));
          }
          const live = linked.filter(t => !changes.some(c => c.id === t.id));
          if (differs && live.length) return recApplyForm(rec, live);
          if (stepsChanged) {
            const wrong = live.filter(t => !t.sharedId && !isPeriodLocked(t.propertyId, t.date) && t.amount !== recAmount(rec, t.recurPeriod));
            if (wrong.length && window.confirm(L(`${wrong.length} kayıtlı ayın tutarı da yeni tutara göre düzeltilsin mi?`, `Also correct ${wrong.length} recorded months?`))) {
              await DB.insertAll('tx', wrong.map(t => ({ ...t, amount: recAmount(rec, t.recurPeriod), editedBy: who(), updatedAt: Date.now() })), { replace: true });
              await loadAll();
              Sync.schedule();
            }
          }
          closeModal();
          toast(L('Kaydedildi', 'Saved') + (z.n ? L(` · ${z.n} ay işlendi`, ` · ${z.n} recorded`) : '') + (z.noRate ? L(` · ${z.noRate} kur arka planda tamamlanacak`, ` · ${z.noRate} rates pending`) : ''), 4000);
          render();
        } catch (e) {
          toast(e.message, 5000);
        } finally {
          btn.disabled = false;
          btn.textContent = L('Kaydet', 'Save');
        }
      };
      if (isEdit)
        $('#rDel', el).onclick = async () => {
          const linked = D.tx.filter(t => t.recurringId === r.id),
            paidRows = linked.filter(t => !t.pending && !isPeriodLocked(t.propertyId, t.date)),
            v = await choiceBox(
              L('Tekrarlayan silinsin mi?', 'Delete recurring entry?'),
              paidRows.length
                ? [
                    ['only', L('Yalnız tekrarı sil, geçmiş kayıtlar kalsın', 'Delete the recurrence, keep past entries')],
                    ['all', L(`Bağlı ${paidRows.length} kaydı da sil`, `Also delete ${paidRows.length} entries`), 'danger'],
                  ]
                : [['only', L('Sil', 'Delete'), 'danger']],
            );
          if (!v) return;
          const kill = linked.filter(t => t.pending || (v === 'all' && paidRows.includes(t)));
          if (kill.length) await DB.insertAll('tx', kill.map(t => ({ ...t, deleted: true, updatedAt: Date.now() })), { replace: true });
          const { lease, ...plain } = r;
          await softDelete('recurring', plain);
          render();
        };
    },
  );
}

/** Tekrarlayan değişince: seçilen aydan itibaren bağlı kayıtları güncelle */
function recApplyForm(rec, linked) {
  const months = [...new Set(linked.map(t => t.recurPeriod))].sort();
  const cur = todayISO().slice(0, 7);
  const def = months.includes(cur) ? cur : months.find(k => k >= cur) || months[months.length - 1];
  const label = k => `${AYLAR[+k.slice(5) - 1]} ${k.slice(0, 4)}`;
  openModal(
    `<h3>Değişiklik hangi aydan itibaren geçerli?</h3>
    <p class="muted small">Bu tekrarlayana bağlı ${linked.length} kayıt var. Seçtiğin aydan sonraki kayıtların günü, tutarı ve açıklaması güncellenir, kurları yeni tarihe göre yeniden alınır. Önceki aylara dokunulmaz.</p>
    <label class="fld"><span>Başlangıç ayı</span><select class="sel" id="raFrom">
      ${months.map(k => `<option value="${k}" ${k === def ? 'selected' : ''}>${label(k)}</option>`).join('')}
      <option value="none">Hiçbiri: sadece onaylanmamış gelecek aylar</option></select></label>
    <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn primary" id="raApply">Uygula</button></div>`,
    el => {
      $('#raApply', el).onclick = async () => {
        const from = $('#raFrom', el).value;
        const p = propById(rec.propertyId);
        const today = todayISO();
        const now = Date.now();
        const out = [];
        for (const t of linked.filter(
          x =>
            (from === 'none' ? x.pending && x.date >= today : x.recurPeriod >= from) &&
            !x.sharedId &&
            !isPeriodLocked(x.propertyId, x.date),
        )) {
          const [y, m] = t.recurPeriod.split('-').map(Number);
          const date = `${t.recurPeriod}-${pad(Math.min(rec.day || 1, lastDay(y, m)))}`;
          const dateChanged = date !== t.date || (p && p.currency !== t.currency);
          out.push({
            ...t,
            type: rec.type,
            propertyId: rec.propertyId,
            currency: p?.currency || t.currency,
            category: rec.category,
            desc: rec.desc,
            amount: recAmount(rec, t.recurPeriod),
            date,
            pending: date > today && !(t.early && date === t.date) ? true : !!t.pending,
            monthOnly: false,
            ...(dateChanged && !isManualRate(t)
              ? { rate: null, rateEst: false, rateSource: '', rateDate: '' }
              : {}),
            editedBy: who(),
            updatedAt: now,
          });
        }
        if (out.length) {
          await DB.insertAll('tx', out, { replace: true });
          await loadAll();
          Sync.schedule();
          GoogleRem.schedule();
        }
        closeModal();
        toast(L(`${out.length} kayıt güncellendi`, `${out.length} records updated`));
        render();
        fillMissingRates().catch(console.warn);
      };
    },
  );
}

// ---------------- EXCEL ----------------
function viewOrtak() {
  const groups = KiraExport.sharedGroups(D.tx, S.period);
  const cards = groups
    .map(parts => {
      const first = parts[0];
      const allocations = parts
        .map(
          t =>
            `<div class="spread"><span>${esc(propById(t.propertyId)?.name || '?')}</span><strong>${fmtNum(t.amount)} ${esc(t.currency)}</strong></div>`,
        )
        .join('');
      return `<article class="card"><div class="spread"><h3>${esc(first.sharedDesc || first.desc)}</h3><strong>${fmtNum(first.sharedTotal)} ${esc(first.currency)}</strong></div>
      <p class="muted small">${esc(first.date)}</p><div class="list">${allocations}</div>
      <button class="btn" type="button" data-edit-shared="${esc(first.id)}">Düzenle</button></article>`;
    })
    .join('');
  $('#view').innerHTML =
    `<button class="link" id="recordsBack">‹ Kayıtlar</button><div class="record-heading"><h2>Ortak gelir ve giderler</h2>
    <div class="row"><button class="btn" id="sharedIncome">Gelir ekle</button><button class="btn primary" id="sharedExpense">Gider ekle</button></div></div>
    <div class="grid two">${cards || '<p class="muted">Bu dönemde ortak kayıt yok.</p>'}</div>`;
  $('#recordsBack').onclick = () => {
    S.view = 'kayit';
    render();
  };
  const openShared = type => {
    txForm(
      { type, propertyId: S.propId, date: todayISO() },
      { shared: true, title: type === 'in' ? 'Ortak gelir ekle' : 'Ortak gider ekle' },
    );
    $('#fShared').checked = true;
    $('#fShareBox').hidden = false;
    $('#fShared').dispatchEvent(new Event('change'));
    $('#fShared').closest('label').hidden = true;
  };
  $('#sharedIncome').onclick = () => openShared('in');
  $('#sharedExpense').onclick = () => openShared('out');
  $$('[data-edit-shared]').forEach(button => {
    button.onclick = () => {
      const row = D.tx.find(entry => entry.id === button.dataset.editShared);
      if (row) txForm(row, { title: 'Ortak kaydı düzenle' });
    };
  });
}

function propertyOptions(properties = D.props, selected) {
  return properties
    .map(p => `<option value="${esc(p.id)}" ${selected === p.id ? 'selected' : ''}>${esc(p.name)}</option>`)
    .join('');
}

/** Rapor etiketi: seçilen kişinin ya da ikisinin adı (ad girilmemişse boş) */
function taxpayerName(owner) {
  const n = ownerNames();
  return owner === 'joint' ? [n.o1, n.o2].filter(Boolean).join(L(' ve ', ' and ')) : n[owner];
}
function taxWhoNote(country, owner) {
  if (country === 'US')
    return owner === 'joint'
      ? L('Ortak beyan: evler bölünmeden tek raporda toplanır.', 'Joint return: homes are reported whole, in one report.')
      : L('Yalnız bu kişinin payı. Ortak beyan için "İkimiz"i seç.', 'This person’s share only. Choose “Both” for a joint return.');
  return owner === 'joint'
    ? L('İkinizin toplamı. Beyan için kişi seç: herkes kendi payını ayrı bildirir.', 'Your combined total. Pick a person for the return: each files their own share.')
    : L('Gelir ve giderlerin yalnız bu kişinin payına düşen kısmı.', 'Only this person’s share of income and expenses.');
}
/** Ev adının yanındaki pay; dönem içinde değiştiyse son hali */
function taxShareTag(p, owner, country, period) {
  const s = ownershipShare(p, periodRange(period.kind, period.year).end, owner, country);
  return s === null ? ` <span class="tag warn">${L('pay yok', 'no share')}</span>` : s === 1 && owner === 'joint' ? '' : ` <span class="tag">${ownPct(s * 100)}</span>`;
}
/** İki kişinin payı yan yana (en az bir evin payı girildiyse) */
function taxPeopleHTML(properties, currency, reportFor, total) {
  if (!properties.some(p => p.ownership?.length)) return '';
  const cols = ['o1', 'o2', 'joint'].map(k => ({ k, rows: reportFor(k).rows })),
    gap = cols[0].rows.some(r => r.share === null),
    whole = v => fmtNum(Math.round(v)).replace(/[,.]00$/, ''), // dar ekrana sığsın; kuruşlar Excel'de
    line = (label, fn) => `<tr><td>${label}</td>${cols.map(c => `<td class="num">${whole(fn(c.rows))}</td>`).join('')}</tr>`;
  return `<div class="card tax-people"><h3>${L('Kişi kişi', 'Person by person')} <span class="small muted">${esc(currency)}</span></h3><div class="tax-scroll"><table class="year-table"><thead><tr><th></th>${cols.map(c => `<th class="num">${esc(ownerName(c.k))}</th>`).join('')}</tr></thead><tbody>
    ${line(L('Gelir', 'Income'), r => total('in', r))}${line(L('Gider', 'Expense'), r => total('out', r))}${line(L('Fark', 'Difference'), r => Money.add(total('in', r), -total('out', r)))}${line(L('Ödenen vergi', 'Tax paid'), r => total('foreign-tax', r))}</tbody></table></div>
    ${gap ? `<p class="small late">${L('Bazı evlerin payı girilmemiş; kişilerin toplamı eksik.', 'Some homes have no share; the per-person totals are incomplete.')}</p>` : ''}</div>`;
}

function viewVergi() {
  const jurisdiction = S.taxCountry || 'AU';
  const profile = RentalTax.profiles[jurisdiction];
  const eligible = D.props.filter(
    p => isRental(p) && profile.countries.includes(Countries.normalize(p.country)),
  );
  const year =
    S.taxYear ??
    (profile.kind === 'fy' && Number(todayISO().slice(5, 7)) >= 7
      ? Number(todayISO().slice(0, 4)) + 1
      : Number(todayISO().slice(0, 4)));
  const selected = S.taxHomes ?? eligible.map(p => p.id);
  const properties = eligible.filter(p => selected.includes(p.id));
  const docsByTx = new Map(
    D.docs.filter(doc => doc.txId && !doc.sensitive && !doc.tenantId).map(doc => [doc.txId, doc]),
  );
  const docsByGroup = new Map(
    D.docs.filter(doc => doc.sharedId && !doc.sensitive && !doc.tenantId).map(doc => [doc.sharedId, doc]),
  );
  const entries = [...D.tx, ...D.taxes].map(entry => {
    const document = docsByTx.get(entry.id) || docsByGroup.get(entry.sharedId);
    return document
      ? { ...entry, documentPath: `${document.path}/${document.filename}`, documentId: document.id }
      : entry;
  });
  // Kimin raporu: ülke başına hatırlanır, başta ikisinin toplamı
  const owner = ['o1', 'o2'].includes(S.taxOwners[jurisdiction]) ? S.taxOwners[jurisdiction] : 'joint';
  const reportFor = who => RentalTax.report(properties, entries, jurisdiction, year, S.loanMode || undefined, S.onlyVerified || false, who);
  const data = reportFor(owner);
  const taxpayer = S.taxpayer ?? taxpayerName(owner);
  const noShare = [...new Map(data.rows.filter(r => r.share === null).map(r => [r.property.id, r.property.name])).values()];
  const total = (type, rows = data.rows) =>
    rows
      .filter(row => row.type === type && row.reportingAmount !== null)
      .reduce((sum, row) => sum + Math.round(row.reportingAmount * 100), 0) / 100;
  const missing = data.rows.filter(
    row => row.reportingAmount === null || row.monthOnly || row.rateEst || row.interestReview,
  );
  $('#view').innerHTML =
    `<div class="record-heading"><h2>Vergi hazırlığı</h2><button class="btn small" id="taxOwnership">${L('Kişiler ve paylar', 'People and shares')}</button></div>
    <div class="home-cards tax-countries">${Object.entries(RentalTax.profiles)
      .map(
        ([code, item]) => `
      <button class="home-card" data-jurisdiction="${code}" aria-pressed="${code === jurisdiction}">
        <span class="home-symbol" aria-hidden="true">${countryBadge(code)}</span>
        <strong>${item.label}</strong><span class="small muted">${item.kind === 'fy' ? 'Temmuz–Haziran' : 'Ocak–Aralık'}</span>
      </button>`,
      )
      .join('')}</div>
    <div class="tax-who"><div class="seg" id="taxWho" role="group" aria-label="${L('Kimin raporu', 'Whose report')}">${['o1', 'o2', 'joint'].map(k => `<button type="button" data-who="${k}" class="${k === owner ? 'on' : ''}" aria-pressed="${k === owner}">${esc(ownerName(k))}</button>`).join('')}</div>
      <p class="small muted">${taxWhoNote(jurisdiction, owner)}</p></div>
    ${noShare.length ? `<div class="alert"><div>${L('Payı girilmemiş evler', 'Homes without a share')}: <b>${noShare.map(esc).join(', ')}</b></div><button class="btn small" id="taxShares">${L('Payları gir', 'Enter shares')}</button></div>` : ''}
    <div class="card grid" id="taxCard">
      <div class="fields2">
        <label class="fld"><span>${profile.kind === 'fy' ? 'Mali yılın bitiş yılı' : 'Takvim yılı'}</span><input class="inp" id="taxYear" type="text" inputmode="numeric" pattern="[0-9]*" value="${year}"></label>
        <p class="small muted">${profile.kind === 'fy' ? `1 Temmuz ${year - 1} – 30 Haziran ${year}` : `1 Ocak – 31 Aralık ${year}`}</p>
      </div>
      <label class="fld"><span>${L('Rapor etiketi (isteğe bağlı)', 'Report label (optional)')}</span><input class="inp" id="taxpayer" value="${esc(taxpayer)}" placeholder="Örn. adın"></label>
      <fieldset class="tax-homes"><legend>Rapora dahil evler</legend>
        ${eligible.map(p => `<label><input type="checkbox" data-tax-home value="${esc(p.id)}" ${selected.includes(p.id) ? 'checked' : ''}> ${esc(p.name)}${taxShareTag(p, owner, jurisdiction, data.period)}</label>`).join('') || '<span class="muted">Bu ülke için ev bulunamadı.</span>'}
      </fieldset>
      ${field('taxmode', 'Kredi görünümü|Loan reporting', { ...S }.loanMode || 'interest', { interest: 'Yalnız faiz|Interest only', principal: 'Yalnız anapara|Principal only', all: 'Toplam nakit çıkışı|Cash outflow', split: 'Ayrıntılı|Split' })}
      ${jurisdiction === 'AU' ? `<label class="mlcheck"><input type="checkbox" id="verifiedOnly" ${S.onlyVerified ? 'checked' : ''}> ${L('Yalnız banka doğrulamalı mortgage faizini göster', 'Only bank-verified mortgage interest')}</label>` : ''}
      <small>${L('Nakit dökümü vergi indirimi değildir. Ayrıştırılmamış eski krediler yalnız toplam ve ayrıntıda görünür.', 'Cash totals do not establish deductibility. Unsplit legacy loans appear only in total and split views.')}</small>
      ${taxLockControls(properties, profile.kind, year)}
      <div class="row"><button class="btn primary" id="taxExport" ${data.rows.length && !data.rows.some(r => r.share === null) ? '' : 'disabled'}>Excel indir</button>
        <button class="btn" id="taxBundle" ${data.rows.length && !data.rows.some(r => r.share === null) ? '' : 'disabled'}>Excel ve belgeleri indir</button>
        <button class="btn" id="taxAdd" ${eligible.length ? '' : 'disabled'}>Ödenen vergi ekle</button></div>
    </div>
    <h3 class="section-title">${esc(KiraExport.periodLabel(data.period))} · ${esc(profile.currency)}</h3>
    <div class="stats">${[
      ['Gelir', 'in'],
      [
        S.loanMode && S.loanMode !== 'interest'
          ? L('Nakit gider / seçili pay', 'Cash expenses / selected portion')
          : L('Gider · inceleme', 'Expenses · review'),
        'out',
      ],
      ['Ödenen vergi', 'foreign-tax'],
    ]
      .map(
        ([label, type]) =>
          `<div class="card stat"><div class="lbl">${label}</div><div class="val">${fmtNum(total(type))}</div></div>`,
      )
      .join('')}</div>
    ${taxPeopleHTML(properties, profile.currency, reportFor, total)}
    ${
      missing.length
        ? `<div class="card tax-review"><h3>İncelenecek kayıtlar · ${missing.length}</h3>
      <p class="muted small">${L('Eksik/tahmini kur ve doğrulanmamış mortgage faizi. Banka belgesiyle karşılaştırın.', 'Missing/estimated FX and unverified mortgage interest. Reconcile with bank records.')}</p>
      <div class="list">${missing
        .slice(0, 60)
        .map(
          row =>
            `<div class="spread"><span>${esc(row.property.name)} · ${esc(row.desc)}${row.interestReview ? ' · ' + L('faiz tahmini', 'estimated interest') : ''} · ${esc(row.monthOnly ? row.date.slice(0, 7) : row.date)}</span><button class="btn" data-tax-edit="${esc(row.id)}">Düzenle</button></div>`,
        )
        .join('')}</div></div>`
        : ''
    }
    ${
      data.rows.some(row => row.type === 'foreign-tax')
        ? `<div class="card tax-review"><h3>Vergi ödemeleri</h3>
      <div class="list">${data.rows
        .filter(row => row.type === 'foreign-tax')
        .map(
          row =>
            `<div class="spread"><span>${esc(row.property.name)} · ${esc(row.date)} · ${fmtMoney(row.amount, row.currency)}</span><button class="btn" data-tax-edit="${esc(row.id)}">Düzenle</button></div>`,
        )
        .join('')}</div></div>`
        : ''
    }`;
  $('#taxOwnership').onclick = () => ownershipForm(byUse(D.props.filter(isRental)));
  if ($('#taxShares')) $('#taxShares').onclick = $('#taxOwnership').onclick;
  $$('[data-who]').forEach(b => {
    b.onclick = () => {
      S.taxOwners = { ...S.taxOwners, [jurisdiction]: b.dataset.who };
      store('taxOwners', S.taxOwners);
      S.taxpayer = null;
      render();
    };
  });
  ml('taxmode').onchange = () => {
    S.loanMode = mv('taxmode');
    render();
  };
  if ($('#verifiedOnly'))
    $('#verifiedOnly').onchange = e => {
      S.onlyVerified = e.target.checked;
      render();
    };
  bindTaxLock(properties, profile.kind, year);
  $$('[data-jurisdiction]').forEach(button => {
    button.onclick = () => {
      if (button.dataset.jurisdiction === jurisdiction) return;
      S.taxCountry = button.dataset.jurisdiction;
      S.taxHomes = null;
      S.taxYear = null;
      S.taxpayer = null;
      render();
    };
  });
  $('#taxYear').onchange = event => {
    const value = Number(event.target.value);
    if (!Number.isInteger(value) || value < 1900 || value > 2200) return toast('Geçerli bir yıl seç.');
    S.taxYear = value;
    render();
  };
  $('#taxpayer').oninput = event => {
    S.taxpayer = event.target.value;
  };
  $$('[data-tax-home]').forEach(box => {
    box.onchange = () => {
      S.taxHomes = $$('[data-tax-home]:checked').map(input => input.value);
      render();
    };
  });
  $('#taxAdd').onclick = () => taxPaymentForm(eligible);
  $$('[data-tax-edit]').forEach(button => {
    button.onclick = () => {
      const payment = D.taxes.find(entry => entry.id === button.dataset.taxEdit);
      if (payment) taxPaymentForm(eligible, payment);
      else {
        const entry = D.tx.find(item => item.id === button.dataset.taxEdit);
        if (entry) txForm(entry);
      }
    };
  });
  Simple.tax(owner);
  const label = () => S.taxpayer ?? taxpayer;
  const reportName = () =>
    `${profile.label} - ${KiraExport.periodLabel(data.period)}${label().trim() ? ' - ' + safeName(label()) : ''}`;
  $('#taxExport').onclick = () =>
    deliver(RentalTax.workbook(data, label()).toBlob(), `${reportName()}.xlsx`);
  $('#taxBundle').onclick = async event => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = 'Paket hazırlanıyor…';
    try {
      const blob = RentalTax.workbook(data, label()).toBlob();
      const files = [{ name: `${reportName()}.xlsx`, data: new Uint8Array(await blob.arrayBuffer()) }];
      const skipped = [];
      let totalBytes = blob.size;
      const ids = new Set(data.rows.map(row => row.documentId).filter(Boolean));
      for (const id of ids) {
        const doc = await DB.get('docs', id);
        try {
          if (!doc || !Number.isFinite(doc.size) || totalBytes + doc.size > 100 * 1024 * 1024)
            throw new Error('Boyut sınırı');
          const bytes = doc.blob
            ? new Uint8Array(await doc.blob.arrayBuffer())
            : await downloadCloudDocument(doc, doc.size);
          totalBytes += bytes.length;
          const path = doc.path
            .split('/')
            .map(part => safeName(part))
            .filter(part => part && part !== '.' && part !== '..');
          files.push({ name: ['Belgeler', ...path, safeName(doc.filename)].join('/'), data: bytes });
        } catch {
          skipped.push(doc?.filename || id);
        }
      }
      if (skipped.length) {
        files.push({
          name: 'Pakete-eklenemeyen-belgeler.txt',
          data: new TextEncoder().encode(skipped.join('\n')),
        });
        toast(`${skipped.length} belge alınamadı. Belge listesi pakette.`);
      }
      await deliver(MiniXLSX.zip(files), `${reportName()}.zip`);
    } catch (error) {
      toast(error.message);
    } finally {
      button.disabled = false;
      button.textContent = 'Excel ve belgeleri indir';
    }
  };
}

function taxPaymentForm(properties, entry = {}) {
  openModal(
    `<h3>Ödenen vergi</h3>
    <label class="fld"><span>Ev</span><select class="sel" id="taxHome">${propertyOptions(properties, entry.propertyId)}</select></label>
    <label class="fld"><span>Ödeme tarihi</span><input class="inp" id="taxDate" type="date" value="${esc(entry.date || todayISO())}"></label>
    <label class="fld"><span>Ödenen tutar (evin para birimi)</span><input class="inp" id="taxAmount" inputmode="decimal" value="${esc(entry.amount ?? '')}"></label>
    <label class="fld"><span>Açıklama / ilgili dönem</span><input class="inp" id="taxDescription" value="${esc(entry.desc || '')}"></label>
    <label class="fld"><span>Dekont</span><input class="inp" id="taxReceipt" type="file" accept="image/*,application/pdf,.heic"></label>
    <p class="small muted">Bir ödemeyi birden fazla eve dağıtıyorsan her evin yalnızca kendi payını gir.</p>
    <div class="row"><button class="btn primary" id="taxSave">Kaydet</button><button class="btn" id="taxCancel">Vazgeç</button>
      ${entry.id ? '<button class="btn danger" id="taxDelete">Sil</button>' : ''}</div>`,
    el => {
      $('#taxCancel', el).onclick = closeModal;
      if (entry.id)
        $('#taxDelete', el).onclick = async () => {
          if (!(await confirmBox('Vergi ödemesi silinsin mi?'))) return;
          await softDelete('tx', { ...entry });
          closeModal();
          render();
        };
      $('#taxSave', el).onclick = async event => {
        const button = event.currentTarget;
        const property = propById($('#taxHome', el).value);
        const date = $('#taxDate', el).value;
        const amount = parseAmount($('#taxAmount', el).value);
        if (!property || !date || !Number.isFinite(amount) || amount <= 0)
          return toast('Ev, tarih ve pozitif tutar gerekli.');
        button.disabled = true;
        try {
          const file = $('#taxReceipt', el).files[0];
          const document = file ? await checkedDocument(file) : null;
          const rate =
            entry.date === date && entry.currency === property.currency && entry.rate
              ? { rate: entry.rate, source: entry.rateSource, rateDate: entry.rateDate }
              : await Rates.get(property.currency, date);
          const transaction = {
            ...entry,
            id: entry.id || uid(),
            type: 'foreign-tax',
            date,
            amount,
            propertyId: property.id,
            currency: property.currency,
            desc: $('#taxDescription', el).value.trim() || 'Vergi ödemesi',
            category: 'Gelir vergisi',
            rate: rate?.rate ?? null,
            rateSource: rate?.source,
            rateDate: rate?.rateDate,
            createdBy: entry.createdBy || who(),
          };
          if (file) transaction.ek = `V-${transaction.id.slice(0, 8)}`;
          await save('tx', transaction);
          if (document) await attachDoc(transaction, property, file, document);
          closeModal();
          render();
          toast('Vergi ödemesi kaydedildi.');
        } catch (error) {
          toast(error.message);
        } finally {
          button.disabled = false;
        }
      };
    },
  );
}

function propertyDocumentForm(defaultDate = todayISO(), propertyId = S.propId, droppedFile = null) {
  openModal(
    `<h3>Belge ekle</h3>
    <label class="fld"><span>Ev</span><select class="sel" id="docHome">${propertyOptions(D.props, propertyId)}</select></label>
    <div class="fields2">
      <label class="fld"><span>Belge türü</span><select class="sel" id="docKind"><option value="expense">${L('Gider belgesi', 'Expense document')}</option><option value="income">${L('Gelir belgesi', 'Income document')}</option><option value="contract">${L('Sözleşme', 'Contract')}</option><option value="purchase">${L('Alış ve tapu belgesi', 'Purchase / title document')}</option></select></label>
      <label class="fld"><span>Belge tarihi</span><input class="inp" id="docDate" type="date" value="${esc(defaultDate)}"></label>
    </div>
    ${droppedFile ? `<p class="small muted">${esc(droppedFile.name)}</p>` : ''}
    <label class="fld"><span>${droppedFile ? 'Başka dosya seç' : 'Dosya'}</span><input class="inp" type="file" id="docFile" accept="image/*,application/pdf,.heic"></label>
    <div class="row"><button class="btn primary" id="docSave">Belgeyi ekle</button><button class="btn" id="docCancel">Vazgeç</button></div>`,
    el => {
      $('#docCancel', el).onclick = closeModal;
      $('#docSave', el).onclick = async event => {
        const button = event.currentTarget;
        const property = propById($('#docHome', el).value);
        const kind = $('#docKind', el).value;
        const date = $('#docDate', el).value;
        if (!property || !Mortgage.valid(date)) return toast('Ev ve geçerli bir tarih seç.');
        button.disabled = true;
        try {
          const file = $('#docFile', el).files[0] || droppedFile;
          const document = await checkedDocument(file);
          const id = uid();
          const name = safeName(file.name.replace(/\.[^.]+$/, '')) || 'Belge';
          await save('docs', {
            id,
            propertyId: property.id,
            kind,
            date,
            path: docPath(property, date, kind),
            filename: `${date}_${name}_${id.slice(0, 8)}.${document.extension}`,
            mime: document.mime,
            size: file.size,
            blob: document.blob,
            status: 'pending',
            createdBy: who(),
            createdAt: Date.now(),
          });
          closeModal();
          toast('Belge cihazda kaydedildi. pCloud bağlıysa sıradaki eşitlemede yüklenir.');
          render();
        } catch (error) {
          toast(error.message);
        } finally {
          button.disabled = false;
        }
      };
    },
  );
}

function legacyImportForm() {
  openModal(
    `<h3>Eski Excel defterini içe aktar</h3>
    <label class="fld"><span>Ev</span><select class="sel" id="importHome">${propertyOptions(D.props, S.propId)}</select></label>
    <label class="fld"><span>Takvim yılı</span><input class="inp" id="importYear" type="text" inputmode="numeric" pattern="[0-9]*" value="${S.period.year}"></label>
    <label class="fld"><span>Gelir gider dosyası</span><input class="inp" id="importFile" type="file" accept=".xlsx"></label>
    <p class="small muted" id="importStatus" role="status">Excel'de yalnızca ay varsa kayıt ay bazında alınır. Kesin gün ve kur sonradan doğrulanabilir.</p>
    <div class="row"><button class="btn primary" id="importRead">Kontrol et</button><button class="btn" id="importCancel">Vazgeç</button></div>`,
    el => {
      $('#importCancel', el).onclick = closeModal;
      $('#importRead', el).onclick = async event => {
        const button = event.currentTarget;
        const property = propById($('#importHome', el).value);
        const year = Number($('#importYear', el).value);
        const file = $('#importFile', el).files[0];
        if (!property || !file || !Number.isInteger(year) || year < 1900 || year > 2200)
          return toast('Ev, yıl ve Excel dosyasını seç.');
        button.disabled = true;
        try {
          const records = await RentalImport.read(file, year);
          const counts = new Map();
          const existing = await DB.all('tx');
          const existingIds = new Set(existing.map(row => row.id));
          const existingSignatures = new Map();
          const signature = record =>
            JSON.stringify([
              record.date.slice(0, 7),
              record.type,
              record.desc.trim().toLocaleLowerCase('tr'),
              Math.round(record.amount * 100),
            ]);
          for (const row of existing.filter(
            entry => entry.propertyId === property.id && entry.type !== 'foreign-tax' && !entry.deleted,
          )) {
            const key = signature(row);
            existingSignatures.set(key, (existingSignatures.get(key) || 0) + 1);
          }
          const novel = [];
          for (const record of records) {
            const key = signature(record);
            const count = (counts.get(key) || 0) + 1;
            counts.set(key, count);
            const bytes = new TextEncoder().encode(JSON.stringify([property.id, key, count]));
            const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte =>
              byte.toString(16).padStart(2, '0'),
            ).join('');
            const id = 'legacy-' + hash;
            if (existingIds.has(id) || count <= (existingSignatures.get(key) || 0)) continue;
            novel.push({
              ...record,
              id,
              propertyId: property.id,
              currency: property.currency,
              rate: null,
              category: record.type === 'in' && /^kira/i.test(record.desc) ? 'Kira' : 'Diğer',
              createdBy: who(),
              importFile: file.name,
              updatedAt: Date.now(),
            });
          }
          const totals = (items, type) =>
            items.filter(r => r.type === type).reduce((sum, r) => sum + Math.round(r.amount * 100), 0) / 100;
          openModal(
            `<h3>${esc(property.name)} · ${year}</h3>
          <p>${records.length} işlem okundu. ${fmtMoney(totals(records, 'in'), property.currency)} gelir ve ${fmtMoney(totals(records, 'out'), property.currency)} gider.</p>
          <p>${novel.length} yeni kayıt · ${records.length - novel.length} mevcut veya daha önce içe alınmış kayıt</p>
          <div class="row"><button class="btn primary" id="importCommit" ${novel.length ? '' : 'disabled'}>İçe aktar</button><button class="btn" id="importBack">Vazgeç</button></div>`,
            confirm => {
              $('#importBack', confirm).onclick = closeModal;
              $('#importCommit', confirm).onclick = async click => {
                click.currentTarget.disabled = true;
                try {
                  await DB.insertAll('tx', novel);
                  await loadAll();
                  Sync.schedule();
                  closeModal();
                  render();
                  toast(`${novel.length} kayıt içe aktarıldı.`);
                  fillMissingRates().catch(console.warn);
                } catch (error) {
                  toast(error.message);
                }
              };
            },
          );
        } catch (error) {
          $('#importStatus', el).textContent = error.message;
        } finally {
          button.disabled = false;
        }
      };
    },
  );
}

/** Excel için planlı kalemler (TAHMİN sayfası) */
function planRows(prop, period) {
  const cur = todayISO().slice(0, 7);
  const rec = plannedInPeriod(period, prop.id).filter(x => !Categories.isAcq(x.r)).map(x => ({
    dueDate: x.dueDate,
    type: x.r.type,
    category: x.r.category,
    desc: x.r.desc,
    amount: x.r.amount,
    rate: x.rate,
    state: x.key > cur ? 'planlı' : x.dueDate < todayISO() ? 'gecikti' : 'bekleyen',
  }));
  const pend = txInPeriod(prop.id, period, true)
    .filter(t => t.pending && !t.possibleDuplicate && !Categories.isAcq(t))
    .map(t => ({
      dueDate: t.date,
      type: t.type,
      category: t.category,
      desc: t.desc,
      amount: t.amount,
      rate: t.currency === 'AUD' ? 1 : t.rate || Forecast.rate(t.currency, t.date.slice(0, 7)),
      state: 'bekleyen',
    }));
  return [...rec, ...pend].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}
function houseBook(prop, period) {
  return KiraExport.houseWorkbook(
    prop,
    period,
    D.tx.filter(t => t.propertyId === prop.id),
    planRows(prop, period),
    Forecast.note(),
  );
}
function summaryBook(period) {
  const plans = {};
  let any = false;
  for (const p of D.props) {
    plans[p.id] = planRows(p, period);
    if (plans[p.id].length) any = true;
  }
  return KiraExport.summaryWorkbook(D.props, D.tx, period, any ? plans : null, Forecast.note());
}

async function syncWorkbooks(selectedPeriod, stop = () => false) {
  await Forecast.load();
  const periods = new Map([[periodLabel(selectedPeriod), selectedPeriod]]);
  const y0 = new Date().getFullYear();
  for (const year of [y0, y0 + 1])
    if (D.props.some(p => planRows(p, { kind: 'cal', year }).length))
      periods.set(String(year), { kind: 'cal', year });
  for (const entry of D.tx) {
    if (entry.loanId && entry.pending) continue;
    const year = Number(entry.date.slice(0, 4));
    if (year >= 1900 && year <= 2200) periods.set(String(year), { kind: 'cal', year });
  }
  let count = 0;
  async function upload(path, report) {
    await PCloud.upload(await PCloud.ensurePath(path), report.filename, report.wb.toBlob());
    count++;
  }
  for (const [label, period] of periods) {
    const fiscal = period.kind === 'fy' ? `AU Mali Yıl ${label}` : null;
    for (const { id } of D.props) {
      if (stop()) return count;
      const property = propById(id);
      if (!property) continue;
      const entries = D.tx.filter(entry => entry.propertyId === property.id);
      if (!entries.some(entry => KiraExport.inPeriod(entry, period)) && !planRows(property, period).length)
        continue;
      await upload(fiscal || `${property.folder}/${period.year}`, houseBook(property, period));
    }
    if (
      !D.tx.some(entry => KiraExport.inPeriod(entry, period)) &&
      !D.props.some(p => planRows(p, period).length)
    )
      continue;
    if (stop()) return count;
    await upload(fiscal || 'Özet', summaryBook(period));
    if (KiraExport.sharedGroups(D.tx, period).length) {
      await upload(`Ortak Giderler/${label}`, KiraExport.sharedWorkbook(D.props, D.tx, period));
    }
  }
  return count;
}

function viewAyar() {
  $('#view').innerHTML = `<div class="prop-head"><button class="back-btn" id="ayarBack">‹ <span>${L('Geri', 'Back')}</span></button></div><h2>Ayarlar</h2>
    <div class="section-title">${L('Hesap ve eşitleme (pCloud)', 'Account and sync (pCloud)')}</div>
    <div class="card" id="pcCard">${pcloudCardHTML()}</div>
    <div class="section-title">${L('Genel', 'General')}</div>
    <div class="card appearance">
      <label class="fld"><span>${L('Bulunduğun saat dilimi (takvim olayları bu saate göre yazılır)', 'Your time zone (calendar events use it)')}</span>
      <select class="sel" id="aHomeTZ">${tzOptions(store('homeTZ') || '', L('Telefonun saat dilimi', "Phone's time zone") + ' · ' + deviceTZ())}</select></label>
      <label class="mlcheck"><input type="checkbox" id="countryAccent" ${store('countryAccent') !== false ? 'checked' : ''}> ${L('Ülke renk vurguları', 'Country accent colors')}</label><label class="fld"><span>Görünüm</span>
      <select class="sel" id="aTheme">
        <option value="system">Cihaz ayarı</option>
        <option value="light">Gündüz</option>
        <option value="dark">Gece</option>
        <option value="glass">Cam · cihaz ayarı</option>
        <option value="glass-light">Cam · gündüz</option>
        <option value="glass-dark">Cam · gece</option>
      </select></label>
      ${Simple.settingsHTML()}
      <label class="fld"><span>${L('AU vergi mukimliği başlangıcı (bütün evler için)', 'AU tax residency start (all homes)')}</span><input class="inp" type="date" id="aResident" value="${esc(residentFrom())}"><small class="sv-hint">${L('Bu günden önce alınan evlerde CGT maliyet tabanı o günkü değerdir; o tarihli ev değeri kendiliğinden sabitlenir. Yol göstericidir, muhasebecine teyit ettir.', 'For homes bought before this day the CGT cost base is the value on that day; a home value with that date is pinned by itself. Guidance only; confirm with your accountant.')}</small></label>
      <label class="fld"><span>Dil / Language</span>
      <select class="sel" id="aLang" data-no-i18n>
        <option value="tr">Türkçe</option>
        <option value="en">English</option>
      </select></label>
    </div>
    <div class="section-title">${L('Enflasyon ve kur', 'Inflation and rates')}</div>
    <div class="card"><p class="small muted" style="margin-top:0">${L('Kaynak seçimi, tahminler ve aylık tablo artık Yatırım › Enflasyon’da.', 'Sources, forecasts and the monthly table are now under Investment › Inflation.')}</p><button type="button" class="btn block" id="aInfl" ${D.props.length ? '' : 'disabled'}>${L('Enflasyon ekranını aç', 'Open the inflation screen')}</button></div>
    ${scenSettingsHTML()}
    <div class="section-title">Google anımsatıcıları</div>
    <div class="card" id="grCard">${googleCardHTML()}</div>
    <div class="section-title">Köprü ve kurlar</div>
    <div class="card">${PCloud.ownBridge() && !store('workerUrl') ? `<p class="small" style="margin-top:0">✓ ${L('Köprü bu adreste hazır; bir şey girmene gerek yok.', 'The bridge is ready at this address; nothing to enter.')}</p>` : ''}<p style="margin-top:0" class="small">Köprü (Cloudflare Worker), pCloud'dan dosya okumak için gerekli. Kurlar şu an Avrupa Merkez Bankası'ndan; köprüye kur desteği eklenince RBA ve TCMB'den gelecek.</p>
      <label class="fld"><span>Köprü adresi</span><input class="inp" id="aRateEp" value="${esc(store('workerUrl') || '')}" placeholder="https://kopru.hesap.workers.dev" autocapitalize="off" autocorrect="off"></label>
      <div class="row"><button class="btn" id="aRateSave">Kaydet ve dene</button><button class="btn" id="aRateTest">Bugünün kurunu test et</button></div>
      <div class="ratebox" id="aRateOut" style="margin-top:8px"></div></div>
    <div class="section-title">Yedek</div>
    <div class="card"><div class="grid">
      <button class="btn block" id="aLegacy" ${D.props.length ? '' : 'disabled'}>Eski Excel defterini içe aktar</button>
      <button class="btn block" id="aPrev">${L('Güncelleme öncesi yedek', 'Pre-upgrade backup')}</button><button class="btn block" id="aDiff">${L('Son eşitleme çakışmaları', 'Latest sync conflicts')}</button><button class="btn block" id="aExp">Yedeği indir (JSON, belgeler hariç)</button>
      <button class="btn block" id="aRelocate">${L('Belgeleri klasör yapısına göre düzenle', 'Arrange documents by folder layout')}</button>
      <label class="btn block" style="text-align:center">Yedek / kurulum dosyası içe aktar<input type="file" id="aImp" accept="application/json,.json" hidden></label>
    </div><p class="muted small">İçe aktarma birleştirir: aynı kayıt varsa yeni olan kazanır.</p></div>
    <button type="button" class="btn block help-all" id="aHelp">${Help.mark} ${L('Yardım', 'Help')}</button>
    ${AppIcons.settingsHTML()}
    <p class="credit">Varlık Defteri v${APP_VERSION}</p>`;
  Simple.bindSettings();
  $('#aHelp').onclick = () => Help.open();
  $('#aResident').onchange = async e => {
    const v = e.target.value;
    if (v && (!Mortgage.valid(v) || v > todayISO())) {
      e.target.value = residentFrom();
      return toast(L('Mukimlik tarihini kontrol et.', 'Check the residency date.'));
    }
    await Shared.setResident(v);
    toast(L('Kaydedildi', 'Saved'));
  };
  $('#aHomeTZ').onchange = e => {
    store('homeTZ', e.target.value || null);
    toast(L('Saat dilimi kaydedildi', 'Time zone saved'));
  };
  AppIcons.bind($('.app-icon-card'));
  $('#ayarBack').onclick = () => {
    if (history.state?.app && (history.state.depth || 1) > 1) history.back();
    else {
      S.view = 'ozet';
      Nav.replace();
      render();
    }
  };
  $('#countryAccent').onchange = e => {
    store('countryAccent', e.target.checked);
    document.documentElement.dataset.countryAccent = e.target.checked ? 'on' : 'off';
  };
  $('#aTheme').value = Appearance.preference;
  $('#aTheme').onchange = event => Appearance.set(event.target.value);
  $('#aLang').value = I18N.lang;
  $('#aLang').onchange = event => I18N.setLang(event.target.value);
  bindPcloudCard();
  bindGoogleCard();
  $('#aInfl').onclick = () => openInflation();
  $('#aScen').onclick = () => scenForm();
  $('#aOrder').onclick = () => countryOrderForm();

  $('#aRateSave').onclick = async () => {
    const v = $('#aRateEp').value.trim().replace(/\/+$/, '');
    const o = $('#aRateOut');
    if (!v) {
      store('approvedBridge', null);
      store('workerUrl', null);
      o.textContent = 'Köprü adresi silindi.';
      return;
    }
    let u;
    try {
      u = new URL(v);
    } catch {
      o.textContent = '✗ Geçerli bir adres değil.';
      return;
    }
    if (u.protocol !== 'https:' || u.search || u.hash) {
      o.textContent = '✗ Adres https:// ile başlamalı ve ? veya # içermemeli.';
      return;
    }
    if (u.username || u.password || u.port || u.pathname !== '/')
      return (o.textContent = L(
        'Sadece kök adres girilebilir (örn. https://ad.hesap.workers.dev).',
        'Enter the root address only (e.g. https://name.account.workers.dev).',
      ));
    if (
      !confirm(
        L(
          'Bu sunucu pCloud erişim anahtarınızı alacak. Yalnız kendi Worker adresinizi onaylayın.',
          'This server receives your pCloud token. Approve only your own Worker.',
        ) +
          '\n' +
          u.origin,
      )
    )
      return;
    store('approvedBridge', u.origin);
    store('workerUrl', u.origin + u.pathname.replace(/\/+$/, ''));
    o.textContent = 'Köprü deneniyor…';
    try {
      const j = await (
        await fetch(PCloud.bridge() + '/ping', { referrerPolicy: 'no-referrer', cache: 'no-store' })
      ).json();
      o.textContent = j.ok
        ? '✓ Köprü çalışıyor. Şimdi pCloud > Bağlantı testini çalıştır.'
        : '✗ Beklenmeyen yanıt';
    } catch (e) {
      o.textContent = '✗ Köprüye ulaşılamadı: ' + e.message;
    }
  };
  $('#aRateTest').onclick = async () => {
    const o = $('#aRateOut');
    o.textContent = 'Alınıyor…';
    const [u, t] = await Promise.all([Rates.get('USD', todayISO()), Rates.get('TRY', todayISO())]);
    o.textContent =
      u && t
        ? `1 USD = ${u.rate} AUD · 1 TL = ${t.rate} AUD · ${u.source}`
        : 'Kur alınamadı (internet bağlantısını kontrol et).';
  };
  $('#aExp').onclick = exportJSON;
  $('#aPrev').onclick = () => exportLocalCopy('before0112');
  $('#aDiff').onclick = () => exportLocalCopy('conflictsLast');
  $('#aImp').onchange = e => importJSON(e.target.files[0]);
  $('#aRelocate').onclick = () => docsRelocationPrompt(true);
  $('#aLegacy').onclick = legacyImportForm;
}

function pcloudCardHTML() {
  const c = PCloud.conf;
  if (!c.token)
    return `<p class="small" style="margin-top:0">Bağlı değil. Uygulama için açtığın <b>sahte pCloud hesabıyla</b> giriş yap (ana hesabınla değil).</p>
    <button class="btn primary block" id="pcLogin">pCloud ile bağlan</button>
    <p class="muted small">Veriler şu an sadece bu cihazda. Bağlanınca diğer cihazlarla eşitlenir.</p>`;
  return `<div class="kv">
      <span class="k">Hesap</span><span>${esc(c.email || '…')}</span>
      <span class="k">Sunucu</span><span>${esc(c.host)}</span>
      <span class="k">Klasör</span><span>${c.folderId !== undefined ? esc(c.folderName) + (!['mülk defteri', 'kira defteri'].includes(c.folderName.toLocaleLowerCase('tr')) ? ' <span class="tag warn">beklenen: Mülk Defteri</span>' : '') : '<span class="late">seçilmedi</span>'}</span>
      <span class="k">Son eşitleme</span><span>${c.lastSync ? new Date(c.lastSync).toLocaleString(I18N.locale()) : '—'}</span>
      <span class="k">Köprü</span><span>${PCloud.bridge() ? '✓ girildi' : '<span class="late">girilmedi</span>'}</span>
      ${Sync.archiving ? `<span class="k">${L('Excel arşivi', 'Excel archive')}</span><span>${L('arkada yükleniyor, beklemene gerek yok', 'uploading in the background, no need to wait')}</span>` : ''}
      <span class="k">Son yedek</span><span>${c.lastBackup ? new Date(c.lastBackup).toLocaleDateString(I18N.locale()) : '—'}</span>
      ${c.lastBackupError ? `<span class="k">Yedek hatası</span><span class="late small">${esc(c.lastBackupError)}</span>` : ''}
      ${c.lastError ? `<span class="k">Son hata</span><span class="late small">${esc(c.lastError)}</span>` : ''}
      ${(Sync.docErrors || []).length ? `<span class="k">Belge hatası</span><span class="late small">${esc(Sync.docErrors.join(' · '))}</span>` : ''}
    </div>
    ${
      c.folderId === undefined
        ? `<label class="fld" style="margin-top:12px"><span>Paylaşılan klasörü seç</span><select class="sel" id="pcFolderSel"><option>Yükleniyor…</option></select></label>
      <button class="btn primary block" id="pcFolderOk">Bu klasörü kullan</button>`
        : ''
    }
    <label class="fld" style="margin-top:12px"><span>Kayıtlarda görünecek adın</span><input class="inp" id="pcWho" value="${esc(who())}"></label>
    <div class="grid two" style="margin-top:4px">
      <button class="btn" id="pcSync" ${c.folderId === undefined ? 'disabled' : ''}>Şimdi eşitle</button>
      <button class="btn" id="pcTest">Bağlantı testini çalıştır</button>
      <button class="btn" id="pcBackup" ${c.folderId === undefined ? 'disabled' : ''}>Şimdi yedekle</button>
    </div>
    <p class="muted small" style="margin:8px 0 0">Haftalık yedek: <code class="path">_veri/yedekler</code> (uygulama verisi + Excel'ler, son 8 hafta). Geri yüklemek için oradaki "Veri.json" dosyasını Ayarlar > Yedek / kurulum dosyası içe aktar ile seç.</p>
    <pre id="pcLog" class="small" style="white-space:pre-wrap;background:var(--bg);padding:10px;border-radius:10px;display:none;margin:10px 0 0"></pre>
    <button class="btn danger block" id="pcOut" style="margin-top:12px">Bağlantıyı kes</button>`;
}
function bindPcloudCard() {
  const el = $('#pcCard');
  if (!el) return;
  $('#pcLogin', el) && ($('#pcLogin', el).onclick = () => PCloud.login());
  if (!PCloud.connected()) return;
  $('#pcWho', el).onchange = e => {
    store('who', e.target.value.trim() || null);
    toast('Kaydedildi');
  };
  $('#pcSync', el).onclick = () => Sync.run(true);
  $('#pcTest', el).onclick = runPcloudTest;
  $('#pcBackup', el).onclick = async e => {
    e.currentTarget.disabled = true;
    await weeklyBackup(true);
    const c = $('#pcCard');
    if (c) {
      c.innerHTML = pcloudCardHTML();
      bindPcloudCard();
    }
  };
  $('#pcOut', el).onclick = async () => {
    if (await confirmBox('pCloud bağlantısı kesilsin mi? (Cihazdaki veriler kalır)')) {
      await PCloud.disconnect();
      render();
    }
  };
  const sel = $('#pcFolderSel', el);
  if (sel) {
    PCloud.rootFolders()
      .then(fs => {
        sel.innerHTML = fs.length
          ? fs
              .map(
                f =>
                  `<option value="${f.folderid}">${esc(f.name)}${f.ismine === false ? ' (paylaşılan)' : ''}</option>`,
              )
              .join('')
          : '<option value="">Klasör yok — paylaşım davetini kabul ettin mi?</option>';
        const k = fs.find(f => ['mülk defteri', 'kira defteri'].includes(f.name.toLocaleLowerCase('tr')));
        if (k) sel.value = k.folderid;
        $('#pcFolderOk', el).onclick = async () => {
          const f = fs.find(x => String(x.folderid) === sel.value);
          if (!f) return;
          PCloud.setFolder(f);
          toast('Klasör seçildi');
          render();
          Sync.run(true);
        };
      })
      .catch(e => {
        sel.innerHTML = `<option>Hata: ${esc(e.message)}</option>`;
      });
  }
}
async function runPcloudTest() {
  const log = $('#pcLog');
  log.style.display = 'block';
  log.textContent = '';
  const line = (ok, msg) => {
    log.textContent += `${ok === null ? '…' : ok ? '✓' : '✗'} ${msg}\n`;
  };
  line(
    null,
    `Varlık Defteri v${APP_VERSION} · ${navigator.userAgent.includes('iPhone') ? 'iPhone' : navigator.platform}`,
  );
  try {
    const u = await PCloud.userinfo();
    line(true, `Giriş: ${u.email} · sunucu ${PCloud.conf.host}`);
  } catch (e) {
    line(false, 'Giriş: ' + e.message);
    return;
  }
  let folder;
  try {
    const fs = await PCloud.rootFolders();
    line(
      true,
      `Kök klasörler: ${fs.map(f => f.name + (f.ismine === false ? '*' : '')).join(', ') || '(boş)'}`,
    );
    folder =
      PCloud.conf.folderId !== undefined
        ? { folderid: PCloud.conf.folderId, name: PCloud.conf.folderName }
        : await PCloud.findAppFolder();
    if (!folder) {
      line(false, '"Mülk Defteri" klasörü bulunamadı. Klasörü açıp bu hesaba paylaş (davet kabul edilmeli).');
      return;
    }
    line(true, `Klasör: ${folder.name} (id ${folder.folderid})`);
  } catch (e) {
    line(false, 'Klasör listesi: ' + e.message);
    return;
  }
  const prevFolder = PCloud.conf.folderId;
  if (prevFolder === undefined) PCloud.setFolder(folder);
  let fid, meta;
  const content = 'kira-defteri test ' + new Date().toISOString() + ' çğıöşü';
  try {
    fid = await PCloud.ensurePath(PCloud.DATA_DIR);
    line(true, `Klasör oluşturma: ${PCloud.DATA_DIR}`);
  } catch (e) {
    line(false, 'Klasör oluşturma: ' + e.message);
    return;
  }
  try {
    meta = await PCloud.upload(fid, '_test.txt', new Blob([content], { type: 'text/plain' }));
    line(true, `Yükleme: _test.txt (fileid ${meta.fileid})`);
  } catch (e) {
    line(false, 'Yükleme: ' + e.message);
    return;
  }
  let anyOk = false;
  for (const [n, fn] of Object.entries(PCloud.readMethods)) {
    try {
      const t = await fn(meta.fileid);
      const ok = t === content;
      anyOk = anyOk || ok;
      line(ok, `Okuma (${n}): ${ok ? 'içerik doğru' : 'beklenmeyen içerik: ' + t.slice(0, 80)}`);
    } catch (e) {
      line(false, `Okuma (${n}): ${e.message}`);
    }
  }
  line(
    anyOk,
    anyOk
      ? 'SONUÇ: okuma çalışıyor, eşitleme kullanılabilir.'
      : 'SONUÇ: hiçbir okuma yöntemi çalışmadı → Cloudflare Worker gerekecek.',
  );
  try {
    await PCloud.remove(meta.fileid);
    line(true, 'Test dosyası silindi');
  } catch (e) {
    line(false, 'Silme: ' + e.message);
  }
  if (prevFolder === undefined) {
    const c = PCloud.conf;
    delete c.folderId;
    delete c.folderName;
    PCloud.conf = c;
  }
  line(null, "Test bitti. Bu sonuçları kopyalayıp Claude'a gönderebilirsin.");
}

function propForm(init = {}, { focus } = {}) {
  const isEdit = !!init.id;
  const p = { name: '', country: 'TR', currency: 'TRY', folder: '', ...init };
  const code0 = Countries.normalize(p.country) || 'TR';
  const icon0 = HomeIcons.legacy(p.icon);
  const used =
    isEdit &&
    (D.docs.some(d => d.propertyId === p.id) ||
      valueRows(p).length ||
      leaseData(p).leases.length ||
      D.loans.some(l => l.propertyId === p.id) ||
      D.tx.some(t => t.propertyId === p.id) ||
      D.taxes.some(t => t.propertyId === p.id));
  openModal(
    `<div class="spread"><h3 data-help="bilgiler">${isEdit ? 'Mülkü düzenle' : 'Yeni mülk'}</h3><button class="link" id="pClose">Kapat</button></div>
    <label class="fld"><span>Ad (Excel dosya adında kullanılır)</span><input class="inp" id="pName" value="${esc(p.name)}" placeholder="Örn. Deniz evi" maxlength="40"></label>
    <label class="fld"><span>${L('Yapı türü', 'Property type')}</span><select class="sel" id="pType"><option value="">${L('Belirtilmedi', 'Unspecified')}</option>${HomeIcons.types.map(({ id, label }) => `<option value="${id}" ${id === p.propertyType ? 'selected' : ''}>${esc(L(label[0], label[1]))}</option>`).join('')}</select></label><fieldset class="icon-pick"><legend>Kart simgesi</legend>${HomeIcons.choices
      .map(
        ({ id, label }) =>
          `<label title="${esc(label)}"><input type="radio" name="pIcon" value="${id}" ${id === icon0 ? 'checked' : ''}><span>${HomeIcons.svg(id)}<small>${esc(I18N.t(label))}</small></span></label>`,
      )
      .join('')}</fieldset>
    <label class="fld"><span>${L('Kullanım amacı', 'Property use')}</span><select class="sel" id="pUse">${Object.entries(
      USES,
    )
      .map(([k, v]) => `<option value="${k}" ${k === useOf(p) ? 'selected' : ''}>${v}</option>`)
      .join('')}</select></label>
    <p class="muted small" id="pUseHint" style="margin-top:-6px"></p>
    <div class="fields2"><label class="fld"><span>Ülke</span><select class="sel" id="pCountry">${Countries.codes
      .map(
        c =>
          `<option value="${c}" ${c === code0 ? 'selected' : ''}>${c} · ${esc(Countries.label(c))}</option>`,
      )
      .join('')}</select></label>
    <label class="fld"><span>Para birimi</span><select class="sel" id="pCur" ${used ? 'disabled' : ''}>${Object.keys(
      CURS,
    )
      .map(c => `<option value="${c}" ${c === p.currency ? 'selected' : ''}>${CURS[c].label}</option>`)
      .join('')}</select></label></div>
    <label class="fld"><span>${L('Saat dilimi (evin yerel saati)', 'Time zone (local time of the property)')}</span><select class="sel" id="pTZ">${tzOptions(p.tz || '', L('Ülkeye göre', 'By country'))}</select></label>
    ${isEdit ? `<section class="formgroup" id="pAcq"><div class="spread"><h4>${L('Alış bilgileri', 'Purchase details')}</h4><button type="button" class="btn small" id="pAcqEdit">${acqOf(p).price > 0 ? L('Düzenle', 'Edit') : L('Gir', 'Enter')}</button></div>${acqFactsHTML(p)}</section>` : ''}
    ${specFieldsHTML(p)}
    ${used ? '<p class="muted small" style="margin-top:-4px">Bu evin kayıtları olduğu için para birimi kilitli (eski kayıtların tutarları bozulmasın).</p>' : ''}
    <label class="fld"><span>pCloud klasörü (Gayrimenkul altındaki yol)</span><input class="inp" id="pFolder" value="${esc(p.folder)}" placeholder="${esc(Countries.get(code0).folder)}/Şehir/KİRALAMA" autocapitalize="off"></label>
    <p class="muted small">${L('Belgeler', 'Documents')}: <code class="path">[${L('klasör', 'folder')}]/[${L('yıl', 'year')}]/</code> ${DOC_DIRS.expense}/[${L('ay', 'month')}], ${DOC_DIRS.income}/[${L('ay', 'month')}], ${DOC_DIRS.contract}, ${DOC_DIRS.tenant}/[${L('kiracı', 'tenant')}] · <code class="path">[${L('klasör', 'folder')}]/${DOC_DIRS.purchase}</code>. ${L('Klasörü değiştirirsen belgeler eşitlemede yeni yere taşınır.', 'If you change the folder, documents move on the next sync.')}</p>
    <div class="row" style="justify-content:space-between">${isEdit ? '<button class="btn danger" id="pDel">Sil</button> <button class="btn" id="pArchive">' + L(p.archived ? 'Arşivden çıkar' : 'Arşivle', p.archived ? 'Restore' : 'Archive') + '</button>' : '<span></span>'}<button class="btn primary" id="pSave">Kaydet</button></div>`,
    el => {
      $('#pClose', el).onclick = closeModal;
      if (isEdit) {
        $('#pAcqEdit', el).onclick = () => {
          if ($('#modalBody').dataset.dirty === '1' && !window.confirm(L('Kaydedilmemiş değişiklikler silinsin mi?', 'Discard unsaved changes?'))) return;
          withBack(() => propForm(propById(p.id) || p), () => purchaseForm(propById(p.id) || p));
        };
        fillAcqWorth(p, el);
        if (focus) $(focus, el)?.scrollIntoView({ block: 'start' });
      }
      $('#pType', el).onchange = e => {
        const match = $('input[name="pIcon"][value="' + e.target.value + '"]', el);
        if (match) match.checked = true;
      };
      const updPlaceholder = () => {
        $('#pFolder', el).placeholder =
          `${Countries.get($('#pCountry', el).value).folder}/${$('#pName', el).value.trim() || 'Şehir'}/KİRALAMA`;
      };
      $('#pName', el).oninput = updPlaceholder;
      $('#pCountry', el).onchange = e => {
        if (!used) $('#pCur', el).value = Countries.get(e.target.value).currency;
        updPlaceholder();
        useHint();
      };
      updPlaceholder();
      const useHint = () => {
        $('#pUseHint', el).textContent = {
          rental: 'Vergi raporlarına girer; kira anımsatıcıları çalışır.',
          own: 'Vergi raporlarına girmez; sadece gider ve anımsatıcı takibi.',
          land: 'Vergi raporlarına girmez; emlak vergisi gibi giderler takip edilir.',
        }[$('#pUse', el).value];
        specToggle(el, $('#pCountry', el).value, $('#pUse', el).value);
      };
      $('#pUse', el).onchange = useHint;
      useHint();
      $('#pSave', el).onclick = async () => {
        if (
          $('#pUse', el).value !== useOf(p) &&
          !isRental({ ...p, use: $('#pUse', el).value }) &&
          leaseData(p).leases.some(c => leaseEnd(c) >= todayISO())
        )
          return toast(L('Önce aktif sözleşmeyi sonlandırın.', 'End the active lease first.'));
        if (p.taxLocks?.length && $('#pUse', el).value !== useOf(p))
          return toast(
            L('Kullanımı değiştirmek için vergi dönemini açın.', 'Unlock tax periods before changing use.'),
          );
        const name = $('#pName', el).value.trim().replace(/\s+/g, ' ');
        if (!name) return toast('Ad gerekli');
        if (/[\\/:*?"<>|]/.test(name)) return toast('Ad şu karakterleri içeremez: \\ / : * ? " < > |');
        if (
          D.props.some(x => x.id !== p.id && x.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'))
        )
          return toast('Bu adda bir mülk zaten var');
        const country = $('#pCountry', el).value;
        const folderRaw = $('#pFolder', el)
          .value.trim()
          .replace(/\\/g, '/')
          .replace(/\/{2,}/g, '/')
          .replace(/^\/+|\/+$/g, '');
        if (folderRaw.split('/').some(part => part === '.' || part === '..'))
          return toast('Klasör yolunda . veya .. kullanılamaz');
        const folder = folderRaw || `${Countries.get(country).folder}/${name}/KİRALAMA`;
        const icon = $('input[name="pIcon"]:checked', el)?.value || 'house';
        let spec;
        try {
          spec = readSpec(el, specOf(p));
        } catch (e) {
          return toast(e.message);
        }
        await save('props', {
          ...p,
          id: p.id || uid(),
          name,
          use: $('#pUse', el).value,
          country,
          currency: used ? p.currency : $('#pCur', el).value,
          folder,
          icon,
          tz: $('#pTZ', el).value || '',
          propertyType: $('#pType', el).value,
          ...(Object.keys(spec).length || p.spec ? { spec } : {}),
          order: p.order ?? D.props.length,
        });
        closeModal();
        toast('Kaydedildi');
        render();
      };
      if (isEdit)
        $('#pArchive', el).onclick = async () => {
          if (
            !p.archived &&
            (D.loans.some(l => l.propertyId === p.id && !l.closed) ||
              D.recurring.some(
                r =>
                  r.propertyId === p.id && r.active !== false && (!r.end || r.end >= todayISO().slice(0, 7)),
              ))
          )
            return toast(
              L('Önce aktif kredileri ve tekrarları kapatın.', 'Close active loans and recurrences first.'),
            );
          if (!confirm(L('Mülk arşiv durumu değişsin mi?', 'Change archive status?'))) return;
          await save('props', { ...p, archived: !p.archived });
          closeModal();
          S.propOpen = null;
          S.showArchived = false;
          render();
        };
      if (isEdit)
        $('#pDel', el).onclick = () => withBack(() => propForm(p), () => propertyDeleteDialog(p));
    },
  );
}

/** Eski kayıtları yeni yapıya taşı: ülke adları → US/TR/AU, emoji ikonlar → SVG anahtarları */
async function migrateData() {
  let n = 0;
  // Tarihi gelecekte olan kayıt onay bekler (kutuyla onaylanır)
  const today = todayISO();
  const pend = [];
  for (const t of await DB.all('tx'))
    if (
      !t.deleted &&
      t.type !== 'foreign-tax' &&
      typeof t.date === 'string' &&
      t.date > today &&
      !t.pending &&
      !t.early &&
      !isPeriodLocked(t.propertyId, t.date)
    )
      pend.push({ ...t, pending: true, updatedAt: Date.now() });
  if (pend.length) {
    await DB.insertAll('tx', pend, { replace: true });
    await loadAll();
  }
  // Sahiplik oranlarında eski ad anahtarlarını genel o1/o2 anahtarlarına çevir
  const own = [];
  for (const p of await DB.all('props')) {
    if (p.deleted) continue;
    const x = normalizeOwnership(p);
    if (x) own.push(x);
  }
  if (own.length) {
    await DB.insertAll('props', own, { replace: true });
    await loadAll();
  }
  await migrateLeases();
  // Kredi ödemelerine taksit numarası ver (v0.2 geçişi)
  const seq = loanAssignSeqChanges();
  if (seq.length) {
    await DB.insertAll('tx', seq, { replace: true });
    await loadAll();
  }
  for (const p of await DB.all('props')) {
    const code = Countries.normalize(p.country);
    const icon = p.icon === undefined ? undefined : HomeIcons.legacy(p.icon);
    if ((code && code !== p.country) || (icon !== undefined && icon !== p.icon)) {
      await DB.put('props', {
        ...p,
        country: code || p.country,
        ...(icon !== undefined ? { icon } : {}),
        updatedAt: Date.now(),
      });
      n++;
    }
  }
  if (n) await loadAll();
  return n;
}

// ---------------- Yedek / içe aktarma (senkronizasyonun da temeli) ----------------
async function exportJSON() {
  const data = { app: 'kira-defteri', version: 1, exportedAt: new Date().toISOString() };
  for (const s of ['props', 'recurring', 'tx', 'reminders', 'loans']) data[s] = await DB.all(s);
  data.docs = (await DB.all('docs')).map(({ blob, ...m }) => m);
  if (Assets.env) data.varliklar = Assets.env; // şifreli haliyle
  await deliver(
    new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }),
    `Varlık Defteri Yedek ${todayISO()}.json`,
  );
}
/** Kayıtları birleştir: id eşleşirse updatedAt'i büyük olan kazanır */
async function mergeRecords(storeName, incoming) {
  let n = 0;
  for (const rec of incoming || []) {
    if (!rec || typeof rec.id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(rec.id)) continue;
    const cur = await DB.get(storeName, rec.id);
    if (!cur || (rec.updatedAt || 0) > (cur.updatedAt || 0)) {
      if (storeName === 'docs' && cur && cur.blob && !rec.blob) rec.blob = cur.blob;
      if (!rec.updatedAt) rec.updatedAt = Date.now();
      await DB.put(storeName, rec, true);
      n++;
    }
  }
  return n;
}
async function importJSON(file) {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'kira-defteri') throw new Error('Bu dosya Varlık Defteri yedeği değil');
    validateBackup(data);
    let n = 0;
    for (const s of ['props', 'recurring', 'tx', 'reminders', 'loans']) n += await mergeRecords(s, data[s]);
    n += await mergeRecords(
      'docs',
      (data.docs || []).filter(d => d && ['cloud', 'done'].includes(d.status)),
    );
    if (data.varliklar) await Assets.restore(data.varliklar);
    await loadAll();
    await migrateData();
    toast(
      `${n} kayıt içe aktarıldı${D.invalid?.length ? ` · ${D.invalid.length} kaydın tarihi geçersiz, gösterilmiyor` : ''}`,
      D.invalid?.length ? 6000 : 2600,
    );
    S.view = 'ozet';
    render();
    Sync.schedule();
    fillMissingRates().catch(console.warn);
  } catch (e) {
    toast('İçe aktarılamadı: ' + e.message, 4000);
  }
}

// ---------------- Anımsatıcılar ----------------
const addDays = (iso, n) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const REPEATS = { none: 'Tek sefer', monthly: 'Her ay', yearly: 'Her yıl' };

/** Bir anımsatıcının [from, to] aralığındaki tekrar tarihleri */
function occurrences(c, from, to) {
  const out = [];
  const [cy, cm, cd] = c.date.split('-').map(Number);
  if (c.repeat === 'monthly') {
    let [y, m] = (from > c.date ? from : c.date).split('-').map(Number);
    while (ymKey(y, m) <= to.slice(0, 7)) {
      const d = `${ymKey(y, m)}-${pad(Math.min(cd, lastDay(y, m)))}`;
      if (d >= c.date && d >= from && d <= to) out.push(d);
      m++;
      if (m > 12) {
        m = 1;
        y++;
      }
    }
  } else if (c.repeat === 'yearly') {
    for (let y = Math.max(cy, Number(from.slice(0, 4))); y <= Number(to.slice(0, 4)); y++) {
      const d = `${y}-${pad(cm)}-${pad(Math.min(cd, lastDay(y, cm)))}`;
      if (d >= c.date && d >= from && d <= to) out.push(d);
    }
  } else if (c.date >= from && c.date <= to) out.push(c.date);
  return out;
}
const offsetsOf = c => {
  const o = Array.isArray(c.offsets) ? c.offsets.filter(n => Number.isInteger(n) && n >= 0 && n <= 730) : [];
  return o.length ? [...new Set(o)].sort((a, b) => b - a) : [0];
};

/** Önümüzdeki günlerin anımsatıcıları: [{id, tarih, metin, custom?}] — tutar içermez */
function computeReminders(today = todayISO(), days = 60) {
  const end = addDays(today, days);
  const out = [];
  out.push(...Loans.reminders(today, end), ...leaseReminders(today, end), ...Assets.reminders(today, end));
  const months = [];
  let [y, m] = addDays(today, -40).split('-').map(Number);
  while (ymKey(y, m) <= addMonthKey(end.slice(0, 7), 1)) {
    months.push([y, m]);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  for (const r of D.recurring) {
    if (r.active === false) continue;
    const p = propById(r.propertyId);
    if (!p) continue;
    const income = r.type === 'in';
    if (income && !isRental(p)) continue;
    for (const [yy, mm] of months) {
      const k = ymKey(yy, mm);
      const occ = recurrenceAt(r, k);
      if (!occ || p.archived) continue;
      const linked = (txIndex().rec.get(r.id + '|' + k) || [])[0];
      if (!linked && occTaken(r, k)) continue;
      if (linked && !linked.pending) continue;
      // onay bekleyen kayıt varsa onun tarihi esas alınır (tarih değişince anımsatıcı da kayar)
      const due = linked ? linked.date : occ.date;
      const tarih = income ? addDays(due, 3) : due;
      if (tarih < today || tarih > end) continue;
      const rent = income && r.category === 'Kira';
      const metin = income
        ? rent
          ? L(
              `${p.name}: kira yatmadı (vadesi ${fmtDate(due)})`,
              `${p.name}: rent not received (due ${fmtDate(due)})`,
            )
          : L(
              `${p.name}: ${r.desc} yatmadı (vadesi ${fmtDate(due)})`,
              `${p.name}: ${r.desc} not received (due ${fmtDate(due)})`,
            )
        : L(
            `${p.name}: ${r.desc} bugün ödenecek${r.end === k ? ' (son taksit)' : ''}`,
            `${p.name}: ${r.desc} due today${r.end === k ? ' (final instalment)' : ''}`,
          );
      out.push({ id: `${r.type}:${r.id}:${k}`, tarih, metin, ...(linked ? { t: linked } : { x: { r: occ.r, p, key: k, dueDate: occ.date } }) });
    }
  }
  // tekrarlayana bağlı olmayan, onay bekleyen kayıtlar
  for (const t of D.tx) {
    if (t.loanId) continue;
    if (!t.pending || (t.recurringId && D.recurring.some(r => r.id === t.recurringId && r.active !== false)))
      continue;
    const p = propById(t.propertyId);
    if (!p) continue;
    const income = t.type === 'in';
    const tarih = income ? addDays(t.date, 3) : t.date;
    if (tarih < today || tarih > end) continue;
    const metin = income
      ? L(
          `${p.name}: ${t.desc} yatmadı (beklenen ${fmtDate(t.date)})`,
          `${p.name}: ${t.desc} not received (expected ${fmtDate(t.date)})`,
        )
      : L(`${p.name}: ${t.desc} bugün ödenecek`, `${p.name}: ${t.desc} due today`);
    out.push({ id: `t:${t.id}:${t.date}`, tarih, metin, t });
  }
  for (const c of D.reminders) {
    if (c.active === false || !/^\d{4}-\d{2}-\d{2}$/.test(c.date || '')) continue;
    const p = c.propertyId ? propById(c.propertyId) : null;
    const pre = p ? p.name + ': ' : '';
    const offs = offsetsOf(c);
    for (const d of occurrences(c, today, addDays(end, Math.max(...offs)))) {
      if (c.done?.includes(d)) continue;
      for (const n of offs) {
        const tarih = addDays(d, -n);
        if (tarih < today || tarih > end) continue;
        const metin =
          n === 0
            ? L(`${pre}${c.title} — bugün`, `${pre}${c.title} — today`)
            : L(
                `${pre}${c.title} — ${n} gün kaldı (${fmtDate(d)})`,
                `${pre}${c.title} — in ${n} days (${fmtDate(d)})`,
              );
        out.push({ id: `c:${c.id}:${d}:${n}`, tarih, metin, custom: c.id, d });
      }
    }
  }
  // Planlı depozito taksitleri: vadeden 3 gün sonra hâlâ alınmadıysa (tutar yazılmaz)
  for (const p of D.props) {
    if (p.archived) continue;
    for (const { x } of depositItems(p)) {
      if (!x.planned) continue;
      const tarih = addDays(x.date, 3);
      if (tarih < today || tarih > end) continue;
      out.push({
        id: `dep:${x.id}`,
        tarih,
        metin: L(`${p.name}: depozito taksiti alınmadı (vadesi ${fmtDate(x.date)})`, `${p.name}: deposit instalment not received (due ${fmtDate(x.date)})`),
      });
    }
  }
  return out.sort((a, b) => a.tarih.localeCompare(b.tarih) || a.metin.localeCompare(b.metin, 'tr'));
}

/** tick verilirse satırın başına kutu konur (i: listedeki sıra) */
const reminderRow = (x, i, tick = false) => `<div class="due${x.custom || x.asset ? ' clickable' : ''}" ${x.custom ? `data-rem="${esc(x.custom)}"` : x.asset ? `data-rem="as:${esc(x.asset)}"` : ''}>
  ${tick ? (x.t || x.x || x.d || x.asset ? `<label class="rem-tick"><input type="checkbox" data-remtick="${i}" aria-label="${esc(x.metin)}: ${L('yapıldı', 'done')}"></label>` : '<span class="rem-tick"></span>') : ''}<div><div class="t" data-no-i18n>${esc(x.metin)}</div><div class="s">${fmtDate(x.tarih)}${x.tarih === todayISO() ? ` · <span>bugün</span>` : ''}</div></div>${x.custom || x.asset ? '<span class="muted">›</span>' : ''}</div>`;
/** Kendi anımsatıcının bir tarihini yapıldı / yapılmadı say. En son 24 tarih tutulur */
async function markReminder(id, d, on) {
  const c = await DB.get('reminders', id);
  if (!c || c.deleted) return;
  const done = (c.done || []).filter(x => x !== d);
  if (on) done.push(d);
  await save('reminders', { ...c, done: done.sort().slice(-24) });
}
/** Kutu: para kaydıysa Kayıtlar'daki kutuyla aynı onay, kendi anımsatıcınsa "yapıldı" */
async function tickReminder(x) {
  if (x.asset) return openAsset(x.asset); // bakiye girilince kendiliğinden kalkar
  if (x.d) {
    await markReminder(x.custom, x.d, true);
    toast(L('Yapıldı olarak işaretlendi', 'Marked as done'));
    return render();
  }
  if (x.t) return confirmTx(x.t);
  const lease = x.x.r.leaseId && leaseData(x.x.p).leases.find(z => z.id === x.x.r.leaseId);
  // Son ayın kirası peşin alındıysa ikinci kez gelir yazılmasın
  if (lease && x.x.key === leaseLastPeriod(lease) && leaseDeposit(x.x.p, lease).last > 0.004) return rentForm(x.x.p, lease, x.x.key);
  return confirmPlanned(x.x);
}

/** Özet'teki kısa liste: önümüzdeki 14 gün, en fazla 5 */
function remindersCardHTML() {
  const list = computeReminders(todayISO(), 14);
  return `<div class="card">${list.length ? list.slice(0, 5).map(x => reminderRow(x)).join('') : '<div class="empty" style="padding:10px">Önümüzdeki 14 günde anımsatıcı yok</div>'}
    ${list.length > 5 ? `<p class="small muted" style="margin:6px 0 0"><span>ve</span> ${list.length - 5} <span>tane daha</span></p>` : ''}</div>`;
}

function viewHatirlat() {
  const list = computeReminders(todayISO(), 60);
  const action = actionNotices();
  const next = c => occurrences(c, todayISO(), addDays(todayISO(), 800))[0] || null;
  const mine = [...D.reminders].sort((a, b) => (next(a) || '9999').localeCompare(next(b) || '9999'));
  const g = GoogleRem.configured(),
    day = todayISO(),
    row = (c, d) => ({ custom: c.id, d, tarih: d, metin: (propById(c.propertyId) ? propById(c.propertyId).name + ': ' : '') + c.title }),
    // Son 30 günde günü geçmiş ve işaretlenmemiş kendi anımsatıcıların
    late = D.reminders.filter(c => c.active !== false && /^\d{4}-\d{2}-\d{2}$/.test(c.date || '')).flatMap(c => occurrences(c, addDays(day, -30), addDays(day, -1)).filter(d => !c.done?.includes(d)).map(d => row(c, d))),
    doneList = D.reminders.flatMap(c => (c.done || []).filter(d => d >= addDays(day, -30)).map(d => row(c, d))).sort((a, b) => b.tarih.localeCompare(a.tarih)),
    rows = [...late, ...list];
  $('#view').innerHTML =
    `<div class="record-heading"><h2>Anımsatıcılar</h2><button class="btn primary" id="remNew">Anımsatıcı ekle</button></div>
    ${g ? '' : `<div class="alert"><span>E-posta için Google bağlantısı kurulmadı.</span> <button class="link" id="remToSettings">Ayarlar</button></div>`}
    ${action.length ? `<div class="section-title">${L('İşlem bekliyor', 'Action required')} <span class="tag warn">${action.length}</span></div><div class="card act-card">${noticeGroupsHTML(action)}</div>` : ''}${late.length ? `<div class="section-title">${L('Günü geçti, işaretlenmedi', 'Past due, not ticked')}</div><div class="card">${late.map((x, i) => reminderRow(x, i, true)).join('')}</div>` : ''}<div class="section-title">Önümüzdeki 60 gün</div>
    <div class="card">${list.length ? list.map((x, i) => reminderRow(x, late.length + i, true)).join('') : '<div class="empty" style="padding:10px">Önümüzdeki 60 günde anımsatıcı yok</div>'}</div>
    ${doneList.length ? `<details class="card rem-done"><summary>${L('Yapılanlar', 'Done')} (${doneList.length})</summary>${doneList.map(x => `<label class="due"><span class="rem-tick"><input type="checkbox" checked data-remundo="${esc(x.custom)}|${x.d}"></span><span><span class="t" data-no-i18n>${esc(x.metin)}</span><br><span class="s">${fmtDate(x.tarih)}</span></span></label>`).join('')}</details>` : ''}
    <div class="section-title">Anımsatıcılarım</div>
    <div class="card">${
      mine.length
        ? mine
            .map(c => {
              const p = propById(c.propertyId);
              const n = next(c);
              return `<div class="due clickable" data-rem="${esc(c.id)}">
      <div><div class="t" data-no-i18n>${esc((p ? p.name + ': ' : '') + c.title)}</div>
      <div class="s"><span>${REPEATS[c.repeat] || REPEATS.none}</span> · ${n ? fmtDate(n) : '<span>geçmiş</span>'} · ${offsetsOf(c).join(', ')} <span>gün önce</span>${c.active === false ? ' · <span>pasif</span>' : ''}${p ? '' : ' · <span>kişisel</span>'}</div></div>
      <span class="muted">›</span></div>`;
            })
            .join('')
        : '<div class="empty" style="padding:10px">Henüz anımsatıcı eklemedin</div>'
    }</div>
    <p class="muted small">${L('Kutuyu işaretlersen kira ya da gider Kayıtlar’daki gibi işlenir; kendi eklediğin anımsatıcı yapıldı sayılır.', 'Ticking a rent or cost books it just like in Entries; your own reminder is marked as done.')}</p><p class="muted small">Otomatik anımsatıcılar: kira vadeden 3 gün sonra (yatmadıysa), kredi ve diğer tekrarlayan giderler ödeme günü (ödenmediyse).</p>
    <button class="fab" id="fab" aria-label="Anımsatıcı ekle">+</button>`;
  bindNoticeGroups(action);
  $('#remNew').onclick = $('#fab').onclick = () => reminderForm();
  $('#remToSettings') &&
    ($('#remToSettings').onclick = () => {
      S.view = 'ayar';
      render();
    });
  $$('[data-rem]').forEach(x => (x.onclick = e => e.target.closest('.rem-tick') || openReminder(x.dataset.rem)));
  $$('[data-remtick]').forEach(
    c =>
      (c.onchange = async () => {
        c.checked = false; // kutu, kayıt gerçekten oluşunca satırla birlikte gider
        c.disabled = true;
        await tickReminder(rows[+c.dataset.remtick]);
        c.disabled = false;
      }),
  );
  $$('[data-remundo]').forEach(
    c =>
      (c.onchange = async () => {
        const [id, d] = c.dataset.remundo.split('|');
        await markReminder(id, d, false);
        toast(L('Yeniden listeye alındı', 'Back on the list'));
        render();
      }),
  );
}

function reminderForm(init = {}) {
  const isEdit = !!init.id;
  const r = {
    title: '',
    propertyId: '',
    date: todayISO(),
    repeat: 'none',
    offsets: [0],
    active: true,
    ...init,
  };
  openModal(
    `<div class="spread"><h3>${isEdit ? 'Anımsatıcıyı düzenle' : 'Yeni anımsatıcı'}</h3><button class="link" id="mClose">Kapat</button></div>
    <label class="fld"><span>Ne anımsatılsın?</span><input class="inp" id="mTitle" value="${esc(r.title)}" maxlength="100" placeholder="Örn. DASK yenileme, kontrat bitiyor, doktor randevusu"></label>
    <label class="fld"><span>Mülk</span><select class="sel" id="mProp"><option value="">Genel / kişisel</option>${propertyOptions(D.props, r.propertyId)}</select></label>
    <div class="fields2"><label class="fld"><span>Tarih</span><input class="inp" type="date" id="mDate" value="${esc(r.date)}"></label>
    <label class="fld"><span>Tekrar</span><select class="sel" id="mRepeat">${Object.entries(REPEATS)
      .map(([k, v]) => `<option value="${k}" ${k === r.repeat ? 'selected' : ''}>${v}</option>`)
      .join('')}</select></label></div>
    <label class="fld"><span>Kaç gün önce anımsatılsın? (virgülle birden fazla)</span><input class="inp" id="mOffsets" inputmode="numeric" value="${esc(offsetsOf(r).join(', '))}" placeholder="30, 7, 0"></label>
    <p class="muted small" style="margin-top:-6px">0 = o gün. Örnek: 30, 7, 0 → bir ay önce, bir hafta önce ve o gün.</p>
    <label class="checks"><label><input type="checkbox" id="mActive" ${r.active !== false ? 'checked' : ''}> Aktif</label></label>
    <p class="muted small">E-postada sadece bu metin ve mülk adı yazar; tutar gönderilmez.</p>
    <div class="row" style="justify-content:space-between">${isEdit ? '<button class="btn danger" id="mDel">Sil</button>' : '<span></span>'}${isEdit ? `<button class="btn" id="mCal">📅 ${L('Takvime ekle', 'Add to calendar')}</button>` : ''}<button class="btn primary" id="mSave">Kaydet</button></div>`,
    el => {
      $('#mClose', el).onclick = closeModal;
      $('#mCal', el) && ($('#mCal', el).onclick = () => withBack(() => reminderForm(init), () => calendarDialog(reminderEvent(D.reminders.find(r => r.id === init.id) || init))));
      $('#mSave', el).onclick = async () => {
        const title = $('#mTitle', el).value.trim().replace(/\s+/g, ' ');
        const date = $('#mDate', el).value;
        if (!title) return toast('Ne anımsatılacağını yaz');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return toast('Geçerli bir tarih seç');
        const raw = $('#mOffsets', el).value.trim();
        const parts = raw ? raw.split(/[\s,;]+/).filter(Boolean) : ['0'];
        if (parts.some(x => !/^\d{1,3}$/.test(x) || Number(x) > 730))
          return toast('Gün sayıları 0 ile 730 arasında olmalı');
        const offsets = [...new Set(parts.map(Number))].sort((a, b) => b - a);
        await save('reminders', {
          ...r,
          id: r.id || uid(),
          title,
          date,
          propertyId: $('#mProp', el).value || null,
          repeat: $('#mRepeat', el).value,
          offsets,
          active: $('#mActive', el).checked,
        });
        closeModal();
        toast('Anımsatıcı kaydedildi');
        render();
      };
      if (isEdit)
        $('#mDel', el).onclick = async () => {
          if (await confirmBox('Anımsatıcı silinsin mi?')) {
            await softDelete('reminders', { ...r });
            render();
          }
        };
    },
  );
}

/** Google Apps Script'e anımsatıcı listesini gönderir (cihaz başına ayar) */
const GoogleRem = {
  timer: null,
  busy: false,
  get conf() {
    return store('googleRem') || {};
  },
  set conf(v) {
    store('googleRem', v);
  },
  configured() {
    const c = this.conf;
    return !!(c.url && c.key);
  },
  viaSync() {
    return PCloud.connected() && PCloud.conf.folderId !== undefined;
  },
  /** pCloud bağlıysa eşitleme bittikten sonra gönderilir (bayat veri gitmesin); değilse kısa gecikmeyle */
  schedule() {
    if (!this.configured() || this.viaSync()) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.push(false).catch(console.warn), 3000);
  },
  validUrl(v) {
    try {
      const u = new URL(v);
      return (
        u.protocol === 'https:' &&
        u.hostname === 'script.google.com' &&
        /^\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(u.pathname) &&
        !u.search &&
        !u.hash
      );
    } catch {
      return false;
    }
  },
  async post(body) {
    const c = this.conf;
    const opts = {
      method: 'POST',
      body: JSON.stringify({ anahtar: c.key, cihaz: who(), dil: window.I18N ? I18N.lang : 'tr', ...body }),
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    };
    try {
      const r = await fetch(c.url, opts);
      const j = await r.json();
      if (!j.ok)
        throw new Error(
          j.hata === 'yetkisiz'
            ? 'Anahtar yanlış (Script özelliklerindeki KIRA_ANAHTAR ile aynı olmalı)'
            : j.hata || 'Google kabul etmedi',
        );
      return { verified: true, ...j };
    } catch (e) {
      if (!(e instanceof TypeError)) throw e;
      await fetch(c.url, { ...opts, mode: 'no-cors' }); // yanıt okunamıyor ama istek gider
      return { verified: false };
    }
  },
  async push(force) {
    if (!this.configured()) return;
    if (this.busy) {
      this.again = true;
      return;
    }
    const list = computeReminders().map(({ id, tarih, metin, kime }) => ({ id, tarih, metin, ...(kime ? { kime } : {}) }));
    const hash = strHash(I18N.lang + JSON.stringify(list));
    const c = this.conf;
    if (!force && c.lastHash === hash && Date.now() - (c.lastAt || 0) < 12 * 3600e3) return;
    this.busy = true;
    try {
      const r = await this.post({ hatirlatmalar: list });
      this.conf = {
        ...this.conf,
        lastHash: hash,
        lastAt: Date.now(),
        lastCount: list.length,
        lastError: null,
        verified: r.verified,
      };
      if (force)
        toast(`${list.length} anımsatıcı Google'a gönderildi${r.verified ? '' : ' (yanıt doğrulanamadı)'}`);
    } catch (e) {
      this.conf = { ...this.conf, lastError: e.message + ' · ' + new Date().toLocaleString(I18N.locale()) };
      if (force) toast('Google: ' + e.message, 6000);
    } finally {
      this.busy = false;
      if (this.again) {
        this.again = false;
        setTimeout(() => this.push(false).catch(console.warn), 500);
      }
      const card = $('#grCard');
      if (card && !card.contains(document.activeElement)) {
        card.innerHTML = googleCardHTML();
        bindGoogleCard();
      }
    }
  },
};

function googleCardHTML() {
  const c = GoogleRem.conf;
  return `<p class="small" style="margin-top:0">Anımsatıcılar her sabah 09:00'da e-postayla gelir. Google'a sadece kısa metin ve tarih gider, tutar gitmez.</p>
    <label class="fld"><span>Apps Script web uygulaması adresi</span><input class="inp" id="grUrl" value="${esc(c.url || '')}" placeholder="https://script.google.com/macros/s/…/exec" autocapitalize="off" autocorrect="off"></label>
    <label class="fld"><span>Gizli anahtar (KIRA_ANAHTAR)</span><input class="inp" id="grKey" type="password" value="${esc(c.key || '')}" autocapitalize="off" autocorrect="off" autocomplete="off"></label>
    <div class="row"><button class="btn" id="grSave">Kaydet</button><button class="btn" id="grTest" ${GoogleRem.configured() ? '' : 'disabled'}>Test e-postası</button><button class="btn" id="grPush" ${GoogleRem.configured() ? '' : 'disabled'}>Listeyi şimdi gönder</button></div>
    ${c.lastAt ? `<p class="small muted" style="margin:8px 0 0">Son gönderim: ${new Date(c.lastAt).toLocaleString(I18N.locale())} · ${c.lastCount} anımsatıcı${c.verified === false ? ' · yanıt doğrulanamadı' : ''}</p>` : ''}
    ${c.lastError ? `<p class="small late" style="margin:6px 0 0">Son hata: ${esc(c.lastError)}</p>` : ''}`;
}
function bindGoogleCard() {
  const el = $('#grCard');
  if (!el) return;
  $('#grSave', el).onclick = () => {
    const url = $('#grUrl', el).value.trim();
    const key = $('#grKey', el).value.trim();
    if (!url && !key) {
      GoogleRem.conf = {};
      toast('Google anımsatıcıları kapatıldı');
      el.innerHTML = googleCardHTML();
      bindGoogleCard();
      return;
    }
    if (!GoogleRem.validUrl(url))
      return toast('Adres https://script.google.com/macros/s/…/exec biçiminde olmalı');
    if (!/^[A-Za-z0-9_-]{16,200}$/.test(key))
      return toast('Anahtar geçersiz görünüyor (anahtarOlustur ile üretileni yapıştır)');
    GoogleRem.conf = { ...GoogleRem.conf, url, key, lastHash: null };
    toast('Kaydedildi');
    el.innerHTML = googleCardHTML();
    bindGoogleCard();
  };
  $('#grTest', el).onclick = async e => {
    e.currentTarget.disabled = true;
    try {
      const r = await GoogleRem.post({ test: true });
      toast(
        r.verified
          ? 'Test e-postası gönderildi, gelen kutunu kontrol et'
          : 'İstek gönderildi; e-posta gelirse bağlantı tamam',
      );
    } catch (err) {
      toast('Google: ' + err.message, 6000);
    } finally {
      e.currentTarget && (e.currentTarget.disabled = false);
    }
  };
  $('#grPush', el).onclick = () => GoogleRem.push(true);
}

// ---------------- Haftalık yedek ----------------
const BACKUP_DIR = '_veri/yedekler';
const BACKUP_KEEP = 8;
/** Uygulama verisi (JSON) + güncel Excel'ler pCloud'a tarihli olarak; son 8 hafta tutulur. Belgeler (fatura, foto) yedeğe girmez. */
async function weeklyBackup(force) {
  const c0 = PCloud.conf;
  if (!PCloud.connected() || c0.folderId === undefined) return false;
  if (!force && c0.lastBackup && Date.now() - c0.lastBackup < 7 * 86400e3) return false;
  try {
    await Forecast.load();
    const folder = await PCloud.ensurePath(BACKUP_DIR);
    const date = todayISO();
    const data = await Sync.snapshot();
    data.exportedAt = new Date().toISOString();
    await PCloud.upload(
      folder,
      `${date} Veri.json`,
      new Blob([JSON.stringify(data)], { type: 'application/json' }),
    );
    const now = new Date();
    const y = now.getFullYear();
    const periods = [
      { kind: 'cal', year: y },
      { kind: 'fy', year: now.getMonth() + 1 >= 7 ? y + 1 : y },
    ];
    const files = [];
    for (const period of periods) {
      const label = periodLabel(period);
      for (const p of D.props) {
        const o = houseBook(p, period);
        files.push({
          name: `${label}/${o.filename}`,
          data: new Uint8Array(await o.wb.toBlob().arrayBuffer()),
        });
      }
      const sm = summaryBook(period);
      files.push({
        name: `${label}/${sm.filename}`,
        data: new Uint8Array(await sm.wb.toBlob().arrayBuffer()),
      });
    }
    await PCloud.upload(folder, `${date} Excel.zip`, MiniXLSX.zip(files));
    // Eski yedekleri temizle (son 8 tarih kalır)
    const list = (await PCloud.call('listfolder', { folderid: folder })).metadata.contents || [];
    const re = /^(\d{4}-\d{2}-\d{2}) (Veri\.json|Excel\.zip)$/;
    const dates = [...new Set(list.filter(f => !f.isfolder && re.test(f.name)).map(f => f.name.slice(0, 10)))]
      .sort()
      .reverse();
    const keep = new Set(dates.slice(0, BACKUP_KEEP));
    for (const f of list) {
      const m = !f.isfolder && re.exec(f.name);
      if (m && !keep.has(m[1])) await PCloud.remove(f.fileid);
    }
    const c = PCloud.conf;
    c.lastBackup = Date.now();
    c.lastBackupError = null;
    PCloud.conf = c;
    if (force) toast(`Yedek alındı: ${date}`);
    return true;
  } catch (e) {
    const c = PCloud.conf;
    c.lastBackupError = e.message + ' · ' + new Date().toLocaleString(I18N.locale());
    PCloud.conf = c;
    if (force) toast('Yedek alınamadı: ' + e.message, 6000);
    return false;
  }
}

// ---------------- pCloud eşitleme ----------------
const Sync = {
  busy: false,
  timer: null,
  error: null,
  pending: false,
  retried: false,
  /** Excel arşivi ve haftalık yedek: veri eşitlendikten sonra arkada sürer, yeni eşitlemeyi bekletmez.
   *  (İlk eşitlemede 60'tan fazla dosya yükler; önceden bu sürede simge dönüp duruyordu.) */
  archiving: null,
  archiveNext: null,
  archiveStop: false,
  archive(period) {
    if (period) this.archiveNext = period;
    if (this.archiving) return this.archiving;
    const work = async () => {
      let n = 0;
      try {
        while (this.archiveNext) {
          const next = this.archiveNext;
          this.archiveNext = null;
          n = await syncWorkbooks(next, () => this.archiveStop);
          if (this.archiveStop) return void (this.archiveNext ||= next);
        }
        if (n) toast(L(`${n} Excel güncellendi`, `${n} Excel files updated`));
      } catch (e) {
        console.warn(e);
        const c = PCloud.conf;
        if (!c.token) return;
        c.lastError = `${L('Excel arşivi', 'Excel archive')}: ${e.message} · ${new Date().toLocaleString(I18N.locale())}`;
        PCloud.conf = c;
        toast(L('Veriler eşitlendi, Excel arşivi yüklenemedi: ', 'Data synced; the Excel archive failed: ') + e.message, 6000);
      }
      if (!this.archiveStop) await weeklyBackup(false); // hata eşitlemeyi durdurmaz, kartta gösterilir
    };
    this.archiving = work().finally(() => {
      this.archiving = null;
      this.archiveStop = false;
      refreshStatus();
    });
    refreshStatus();
    return this.archiving;
  },
  schedule() {
    if (!PCloud.connected() || PCloud.conf.folderId === undefined) return;
    this.pending = true;
    if (this.busy) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(false), 2500);
  },
  statusText() {
    if (!PCloud.connected()) return '☁︎ bağlı değil';
    if (PCloud.conf.folderId === undefined) return '☁︎ klasör seç';
    if (this.busy) return '☁︎ eşitleniyor…';
    if (this.error) return '☁︎ hata — tekrar dene';
    const t = PCloud.conf.lastSync;
    return t
      ? '☁︎ ' + new Date(t).toLocaleTimeString(I18N.locale(), { hour: '2-digit', minute: '2-digit' })
      : '☁︎ eşitle';
  },
  async snapshot() {
    const data = { app: 'kira-defteri', version: 1 };
    for (const s of ['props', 'recurring', 'tx', 'reminders', 'loans'])
      data[s] = (await DB.all(s)).sort((a, b) => a.id.localeCompare(b.id));
    data.docs = (await DB.all('docs')).map(({ blob, ...m }) => m).sort((a, b) => a.id.localeCompare(b.id));
    return data;
  },
  /** Boş kalan eski belge klasörlerini (ay klasörü ve üstündeki eski klasör) sil. Dolu klasöre dokunmaz. */
  async cleanupFolder(folderid) {
    // Sadece eski yapıya ait boş klasörler: "Masraf Belgeleri/[ay]", "Masraf Belgeleri", "Kiracı Bilgileri ve Sözleşmeler"
    let meta = (await PCloud.call('listfolder', { folderid })).metadata;
    for (let depth = 0; depth < 2 && meta; depth++) {
      if (meta.contents?.length) return;
      const parent = meta.parentfolderid ? (await PCloud.call('listfolder', { folderid: meta.parentfolderid })).metadata : null;
      const isOld = DOC_OLD_DIRS.includes(meta.name) || (/^\d{2}$/.test(meta.name) && DOC_OLD_DIRS.includes(parent?.name));
      if (!isOld) return;
      await PCloud.call('deletefolder', { folderid: meta.folderid });
      meta = parent && { ...parent, contents: (parent.contents || []).filter(x => x.folderid !== meta.folderid) };
    }
  },
  /** Silinen/taşınan belgelerin pCloud kopyası. Dosya artık uygulama klasöründe değilse (ör. Crypto'ya taşındıysa) dokunulmaz. */
  async cloudOps() {
    let n = 0;
    for (const d of (await DB.all('docs')).filter(x => x.cloudOp && x.cloudFileId)) {
      try {
        let parent = null;
        try {
          parent = (await PCloud.call('stat', { fileid: d.cloudFileId })).metadata?.parentfolderid;
        } catch (e) {
          if (!(e.code === 2009 || e.code === 2002)) throw e;
        } // dosya yok: zaten silinmiş/taşınmış
        if (d.cloudOp === 'delete') {
          // Dosya, belgenin bilinen klasörlerinden birindeyse silinir (taşıma yarım kaldıysa eski yerinde de olabilir)
          if (parent !== null) {
            let match = null;
            for (const path of [d.path, d.cloudFromPath].filter(Boolean)) {
              const id = await PCloud.findPath(path);
              if (id !== null && id === parent) match = id;
            }
            if (match === null) {
              (this.docErrors ||= []).push(
                L(`${d.filename}: pCloud'da beklenen klasörde değil, silinmedi`, `${d.filename}: not in the expected pCloud folder, not deleted`),
              );
            } else {
              await PCloud.remove(d.cloudFileId);
              n++;
              await this.cleanupFolder(match).catch(() => {});
            }
          }
          delete d.cloudOp;
          delete d.cloudFromPath;
          d.updatedAt = Date.now();
          await DB.put('docs', d);
          continue;
        }
        const expected =
          parent === null ? null : await PCloud.ensurePath(d.cloudFromPath || d.path);
        if (parent !== null && parent === expected) {
          await PCloud.call('renamefile', {
              fileid: d.cloudFileId,
              tofolderid: await PCloud.ensurePath(d.path),
            });
          n++;
          await this.cleanupFolder(expected).catch(() => {});
        } else if (d.cloudOp === 'move') {
          d.status = d.blob ? 'pending' : d.status;
        }
        delete d.cloudOp;
        delete d.cloudFromPath;
        d.updatedAt = Date.now();
        await DB.put('docs', d);
      } catch (e) {
        (this.docErrors ||= []).push(`${d.filename} (${e.message})`);
      }
    }
    if (n) await loadAll();
    return n;
  },
  /** Tamamen silinen mülklerin pCloud klasörü: içindekilerle birlikte silinir.
   *  Aynı klasörü (ya da alt/üst klasörünü) kullanan yaşayan bir mülk veya belge varsa klasöre dokunulmaz;
   *  o durumda silinen belgelerin dosyaları zaten tek tek silinmiştir. */
  async folderOps() {
    const m = await DB.get('meta', 'cloudFolderOps');
    if (!m?.list?.length) return 0;
    const left = [];
    let n = 0;
    for (const op of m.list) {
      const path = String(op.path || '').replace(/^\/+|\/+$/g, '');
      if (!path || path.split('/').some(x => !x || x === '.' || x === '..')) continue;
      const under = x => !!x && (x === path || x.startsWith(path + '/') || path.startsWith(x + '/'));
      if (D.props.some(p => under(p.folder)) || D.docs.some(d => under(d.path))) continue;
      try {
        const id = await PCloud.findPath(path);
        if (id !== null && id !== PCloud.conf.folderId) {
          await PCloud.call('deletefolderrecursive', { folderid: id });
          PCloud.goneFolders.add(id);
          n++;
          // Boş kalan üst klasörler de (ör. "TR/Ev 1/KİRALAMA" silinince boş kalan "TR/Ev 1").
          // pCloud az önce silinen klasörü bir süre listede gösterebilir: onu saymıyoruz.
          // Kök klasöre ve içinde başka bir şey olan klasöre dokunulmaz.
          const segs = path.split('/');
          let gone = id;
          for (let i = segs.length - 1; i >= 1; i--) {
            const up = segs.slice(0, i).join('/');
            if (D.props.some(p => under(p.folder) || (p.folder || '').startsWith(up + '/')) || D.docs.some(d => (d.path || '').startsWith(up + '/'))) break;
            const upId = await PCloud.findPath(up);
            if (upId === null || upId === PCloud.conf.folderId) break;
            const meta = (await PCloud.call('listfolder', { folderid: upId })).metadata;
            if ((meta.contents || []).some(x => !(x.isfolder && (x.folderid === gone || PCloud.goneFolders.has(x.folderid))))) break;
            await PCloud.call('deletefolderrecursive', { folderid: upId });
            PCloud.goneFolders.add(upId);
            for (const k of Object.keys(PCloud._ids)) if (k === '/' + up || k.startsWith('/' + up + '/')) delete PCloud._ids[k];
            gone = upId;
          }
        }
        for (const k of Object.keys(PCloud._ids)) if (k === '/' + path || k.startsWith('/' + path + '/')) delete PCloud._ids[k];
      } catch (e) {
        left.push(op);
        (this.docErrors ||= []).push(`${path} (${e.message})`);
      }
    }
    await DB.put('meta', { id: 'cloudFolderOps', list: left });
    return n;
  },
  async uploadDocs() {
    let n = 0;
    const failed = [];
    for (const m of D.docs.filter(d => d.status === 'pending' && d.hasBlob)) {
      const d = await DB.get('docs', m.id);
      if (!d || !d.blob) continue;
      let bytes;
      try {
        bytes = await d.blob.arrayBuffer();
      } catch (e) {
        // cihazdaki kopya bozulmuş: belge kurtarılamaz, yeniden eklenmeli
        d.status = 'error';
        d.error = 'Cihazdaki dosya okunamadı, belgeyi yeniden ekle';
        d.blob = null;
        d.updatedAt = Date.now();
        await DB.put('docs', d);
        failed.push(d.filename);
        continue;
      }
      try {
        const folder = await PCloud.ensurePath(d.path);
        const metadata = await PCloud.upload(
          folder,
          d.filename,
          new Blob([bytes], { type: d.mime || 'application/octet-stream' }),
        );
        if (!metadata?.fileid) throw new Error('pCloud belgeyi doğrulamadı.');
        d.cloudFileId = metadata.fileid;
        d.blob = null;
        d.status = 'cloud';
        d.error = null;
        d.updatedAt = Date.now();
        await DB.put('docs', d);
        n++;
      } catch (e) {
        failed.push(`${d.filename} (${e.message})`);
      } // tekrar denenecek
    }
    if (n || failed.length) await loadAll();
    this.docErrors = failed;
    return n;
  },
  async run(manual) {
    if (this.busy || !PCloud.connected() || PCloud.conf.folderId === undefined) return;
    const selectedPeriod = { ...S.period };
    this.busy = true;
    this.pending = false;
    this.error = null;
    clearTimeout(this.timer);
    refreshStatus();
    let step = 'Klasör';
    let changed = false;
    try {
      const vid = await PCloud.ensurePath(PCloud.DATA_DIR);
      step = 'Belge yükleme';
      let merged = 0;
      let committed = false;
      const docs = await this.uploadDocs();
      if (docs || (this.docErrors || []).length) changed = true;
      step = 'Belge silme/taşıma';
      if (await purgeOrphanDocs()) changed = true;
      if (await this.cloudOps()) changed = true;
      // Silinen evin klasörü, arkadaki Excel yüklemesiyle yeniden oluşmasın
      if (this.archiving && (await DB.get('meta', 'cloudFolderOps'))?.list?.length) {
        this.archiveStop = true;
        await this.archiving;
      }
      if (await this.folderOps()) changed = true;
      for (let attempt = 0; attempt < 3; attempt++) {
        step = 'Veri dosyasını bulma';
        const before = await PCloud.findFile(vid, PCloud.DATA_FILE);
        if (before) {
          step = 'Veri dosyasını okuma (köprü)';
          let remote;
          try {
            remote = JSON.parse(await PCloud.readText(before.fileid));
          } catch (e) {
            if (e instanceof SyntaxError) throw new Error('Uzak veri dosyası bozuk (JSON okunamadı)');
            throw e;
          }
          if (
            !remote ||
            remote.app !== 'kira-defteri' ||
            !['props', 'recurring', 'tx', 'docs', 'reminders', 'loans'].every(
              k => remote[k] === undefined || Array.isArray(remote[k]),
            )
          )
            throw new Error('Uzak veri dosyası tanınmadı');
          validateBackup(remote);
          await syncBaseline(remote, true);
          for (const s of ['props', 'recurring', 'tx', 'docs', 'reminders', 'loans'])
            merged += await mergeRecords(s, remote[s]);
          if (merged) FX.schedule();
          if (merged) {
            await loadAll();
            await migrateData();
            changed = true;
          }
        }
        step = 'Birleştirme';
        const local = JSON.stringify(await this.snapshot());
        step = 'Veri dosyasını kontrol';
        const after = await PCloud.findFile(vid, PCloud.DATA_FILE);
        if (before?.hash !== after?.hash || before?.fileid !== after?.fileid) continue;
        const prevHash = PCloud.conf.lastHash;
        if (before && prevHash === before.hash && PCloud.conf.lastLocal === strHash(local)) {
          committed = true;
          break;
        }
        step = 'Veri dosyasını yükleme';
        const meta = await PCloud.upload(
          vid,
          PCloud.DATA_FILE,
          new Blob([local], { type: 'application/json' }),
        );
        await syncBaseline(JSON.parse(local));
        const c = PCloud.conf;
        c.lastHash = meta.hash;
        c.lastLocal = strHash(local);
        PCloud.conf = c;
        committed = true;
        break;
      }
      if (!committed) throw new Error('Başka bir cihaz veri dosyasını değiştirdi. Yeniden eşitle.');
      step = 'Ek veri (enflasyon/altın)';
      try {
        if (await ExtraData.sync(vid)) changed = true;
        if (await Infl.sync(vid)) changed = true;
      } catch (e) {
        console.warn(e);
      }
      try {
        if (await World.sync(vid)) changed = true;
      } catch (e) {
        console.warn(e);
      }
      try {
        if (await Shared.sync(vid)) changed = true;
      } catch (e) {
        console.warn(e);
      }
      try {
        if (await Assets.sync(vid)) changed = true;
      } catch (e) {
        console.warn(e);
      }
      this.retried = false;
      const c = PCloud.conf;
      c.lastSync = Date.now();
      c.lastError = null;
      PCloud.conf = c;
      const de = this.docErrors || [];
      if (manual || merged || docs || de.length)
        toast(
          `${de.length ? 'Eşitleme tamamlanamadı' : 'Eşitlendi'}${merged ? ` · ${merged} değişiklik geldi` : ''}${docs ? ` · ${docs} belge yüklendi` : ''}${de.length ? ` · ${de.length} belge yüklenemedi` : ''}`,
          de.length ? 5000 : 3000,
        );
      this.archive(manual ? selectedPeriod : null);
    } catch (e) {
      const msg = `${step}: ${e.message}`;
      this.error = new Error(msg);
      console.warn(e);
      const c = PCloud.conf;
      c.lastError = msg + ' · ' + new Date().toLocaleString(I18N.locale());
      PCloud.conf = c;
      if (e.late && !this.retried) this.retried = this.pending = true; // bağlantı takıldıysa bir kez kendiliğinden dene
      if (manual) toast('Eşitlenemedi — ' + msg, 7000);
      changed = true;
    } finally {
      this.busy = false;
      refreshStatus(changed || manual);
      if (this.pending) this.schedule();
      if (!this.error && !this.pending) GoogleRem.push(false).catch(console.warn);
    }
  },
};
function strHash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16) + ':' + str.length;
}
function refreshStatus(rerender = false) {
  const b = $('#syncNow');
  if (b) {
    b.disabled = Sync.busy;
    b.classList.toggle('spinning', !!Sync.busy);
    b.title = Sync.busy ? 'Eşitleniyor…' : Sync.statusText();
    b.setAttribute('aria-label', Sync.busy ? 'Eşitleniyor' : 'Eşitle');
    const c = PCloud.conf,
      err = !!(c.lastError || (Sync.docErrors || []).length);
    $('.dot', b).hidden = !err;
    const g = $('#openSettings .dot');
    if (g) g.hidden = !(err || c.lastBackupError || (c.token && c.folderId === undefined));
  }
  if (Sync.busy || !$('#modal').classList.contains('hidden')) return;
  if (S.view === 'ayar') {
    const c = $('#pcCard');
    if (c && !c.contains(document.activeElement)) {
      c.innerHTML = pcloudCardHTML();
      bindPcloudCard();
    }
  } else if (rerender && D.props.length) softRender();
}

// ---------------- Başlat ----------------
let fillingRates = false;
/** Kur ihtiyacı: elle girilen kura dokunulmaz. Tarih geçmişse gerçek kur, gelecekse ≈ tahmin. */
const isManualRate = t => !!t.rateManual || t.rateSource === 'Elle';
function rateNeed(t, today = todayISO()) {
  if ((t.pending && t.loanId) || isPeriodLocked(t.propertyId, t.date)) return null;
  if (t.monthOnly || !t.date || isManualRate(t)) return null;
  const has = t.rate != null && t.rate !== '';
  if (t.date > today) return !has || t.rateEst ? 'est' : null;
  if (!has || t.rateEst) return 'real';
  // tarih değiştiyse (kur başka bir güne aitse) yeniden al: hafta sonu/tatil için 5 gün pay
  if (t.rateDate && (t.rateDate > t.date || (new Date(t.date) - new Date(t.rateDate)) / 864e5 > 5))
    return 'real';
  return null;
}
/** Eksik / tahmini / eski kurları tamamlar. Değişen kayıt sayısını döner. */
async function fillMissingRates({ quiet = true } = {}) {
  if (fillingRates) return 0;
  fillingRates = true;
  let count = 0;
  const today = todayISO();
  const lookups = new Map();
  try {
    const need = [...D.tx, ...D.taxes].filter(t => rateNeed(t, today));
    if (need.some(t => rateNeed(t, today) === 'est')) await Forecast.load();
    const updates = [];
    for (const entry of need) {
      const kind = rateNeed(entry, today);
      let patch = null;
      if (kind === 'est') {
        const est = Forecast.rate(entry.currency, entry.date.slice(0, 7));
        if (est)
          patch = {
            rate: Number(est.toFixed(6)),
            rateEst: true,
            rateSource: L('≈ tahmin', '≈ estimate'),
            rateDate: '',
          };
      } else {
        const key = `${entry.currency}:${entry.date}`;
        if (!lookups.has(key)) lookups.set(key, await Rates.get(entry.currency, entry.date));
        const result = lookups.get(key);
        if (result && !(entry.date === today && result.rateDate !== today && entry.currency !== 'AUD'))
          patch = { rate: result.rate, rateEst: false, rateSource: result.source, rateDate: result.rateDate };
        else if (!entry.rate || entry.rateEst) {
          // gerçek kur yoksa (çevrimdışı ya da bugün yayımlanmadı) en azından tahmin
          const est = Forecast.rate(entry.currency, entry.date.slice(0, 7));
          if (est && !entry.rateEst)
            patch = {
              rate: Number(est.toFixed(6)),
              rateEst: true,
              rateSource: L('≈ tahmin', '≈ estimate'),
              rateDate: '',
            };
        }
      }
      // Aynı kuru yeniden yazmak kaydı "değişmiş" gösterir: her açılışta boşuna yükleme ve öteki cihazın düzeltmesini ezme
      if (patch && Object.keys(patch).some(k => (entry[k] ?? '') !== (patch[k] ?? ''))) updates.push({ id: entry.id, date: entry.date, currency: entry.currency, patch });
    }
    if (updates.length) {
      count = await new Promise((resolve, reject) => {
        const transaction = DB.db.transaction('tx', 'readwrite');
        const target = transaction.objectStore('tx');
        let n = 0;
        for (const u of updates) {
          const request = target.get(u.id);
          request.onsuccess = () => {
            const current = request.result;
            if (
              !current ||
              current.deleted ||
              current.date !== u.date ||
              current.currency !== u.currency ||
              isManualRate(current) ||
              isPeriodLocked(current.propertyId, current.date)
            )
              return;
            target.put({ ...current, ...u.patch, updatedAt: Date.now() });
            n++;
          };
        }
        transaction.oncomplete = () => resolve(n);
        transaction.onabort = () => reject(transaction.error);
      });
    }
    // Alış gününün kuru alınamamışsa (çevrimdışı kayıt) sonradan tamamla.
    // updatedAt değişmez: başka cihazdan ya da yedekten gelen daha yeni ev kaydını ezmesin
    for (const p of D.props) {
      if (!(p.acq?.price > 0) || !Mortgage.valid(p.acq.date) || p.acq.rates?.USD > 0) continue;
      const fx = await valueFX(p.acq.date),
        now = await DB.get('props', p.id);
      if (!fx.rates || !now || now.deleted || now.acq?.date !== p.acq.date) continue;
      await DB.put('props', { ...now, acq: { ...now.acq, rates: fx.rates, rateDate: fx.rateDate } }, true);
      count++;
    }
  } finally {
    fillingRates = false;
    if (count) {
      await loadAll();
      Sync.schedule();
      if ($('#modal').classList.contains('hidden')) softRender();
    }
  }
  if (!quiet)
    toast(
      count
        ? L(`${count} kaydın kuru güncellendi`, `${count} rates updated`)
        : L('Güncellenecek kur yok (çevrimdışı olabilir)', 'No rates to update (you may be offline)'),
    );
  return count;
}

async function syncAndFillRates() {
  await Sync.run(false);
  await fillMissingRates();
  // Ayda bir RentCast (anahtar bu cihazdaysa ve ilk sorgu elle yapıldıysa)
  RentCast.auto().catch(console.warn);
}

async function init() {
  watchFileInputs();
  try {
    AppIcons.apply();
  } catch {}
  await DB.open();
  await PCloud.restore();
  let justConnected = false;
  try {
    justConnected = PCloud.handleRedirect();
  } catch (e) {
    setTimeout(() => toast(e.message, 5000), 500);
  }
  if (justConnected) await PCloud.persist();
  if (PCloud.connected()) {
    try {
      const saved = await DB.get('meta', 'pcOwner');
      const owner = justConnected
        ? (await PCloud.userinfo()).userid
        : PCloud.conf.verifiedOwner ||
          PCloud.conf.uid ||
          PCloud.conf.email ||
          (await PCloud.userinfo()).userid;
      if (owner) PCloud.conf = { ...PCloud.conf, verifiedOwner: owner };
      if (!owner || (saved && String(saved.owner) !== String(owner)))
        throw Error(
          L(
            'Farklı hesap. Yerel verileri ayırmak için başka bir tarayıcı profili kullanın.',
            'Account mismatch. Use a separate browser profile.',
          ),
        );
      await DB.put('meta', { id: 'pcOwner', owner });
    } catch (err) {
      justConnected = false;
      await PCloud.disconnect();
      setTimeout(() => toast(err.message, 6000), 700);
    }
  }
  await localCheckpoint();
  if (store('workerUrl') && !PCloud.bridge())
    setTimeout(
      () =>
        toast(
          L('Köprü için Ayarlar’dan adresi tekrar doğrulayın.', 'Reconfirm your bridge in Settings.'),
          7000,
        ),
      1200,
    );
  try {
    if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
  } catch {}
  await loadAll();
  await Shared.load();
  await Assets.load().catch(console.warn);
  // Projeksiyonun enflasyon ve kur yolu
  await Promise.all([Infl.load(), World.load()]).catch(console.warn);
  const migrated = await migrateData();
  // Açık bir pencerenin ya da yarım formun yerine geçmesin: boşalana kadar bekler
  const askRelocate = () => (!$('#modal').classList.contains('hidden') || S.view === 'leaseform' ? setTimeout(askRelocate, 4000) : docsRelocationPrompt());
  setTimeout(askRelocate, 1500);
  FX.schedule(4000);
  if (migrated) setTimeout(() => toast(`${migrated} mülk yeni ülke kodlarına (US/TR/AU) taşındı`, 4000), 600);
  if (D.invalid?.length)
    setTimeout(
      () =>
        toast(`${D.invalid.length} kaydın tarihi geçersiz; listede gösterilmiyor (yedekte duruyor).`, 6000),
      1200,
    );
  buildPeriodSelect();
  $('#openSettings').onclick = () => {
    if (S.view === 'ayar' || !leaveLeaseForm()) return;
    closeModal();
    S.view = 'ayar';
    S.propOpen = null;
    Nav.push();
    render();
    window.scrollTo(0, 0);
  };
  $('#syncNow').onclick = () => {
    if (PCloud.connected() && PCloud.conf.folderId !== undefined) Sync.run(true);
    else $('#openSettings').click();
  };
  $$('.tabbar button').forEach(
    b =>
      (b.onclick = () => {
        if (!leaveLeaseForm()) return;
        S.sorting = false;
        S.invTab = S.invC = '';
        if (!Nav.tab(b.dataset.view)) return; // popstate tamamlar
        render();
        window.scrollTo(0, 0);
      }),
  );
  Nav.init();
  window.addEventListener('popstate', e => {
    Nav.pops++;
    const st = e.state;
    if (Help.close() || closeTimelineFull()) return Nav.push();
    if (!$('#modal').classList.contains('hidden')) {
      modalStepBack();
      Nav.push();
      return;
    }
    if (!Nav.pendingTab && !leaveLeaseForm()) {
      Nav.push();
      return;
    }
    if (Nav.pendingTab) {
      S.view = Nav.pendingTab;
      Nav.pendingTab = null;
      S.propOpen = null;
      try {
        history.replaceState({ app: 1, depth: 1, view: S.view, prop: null }, '');
      } catch {}
      render();
      window.scrollTo(0, 0);
      return;
    }
    if (!st?.app || st.base) {
      // Yığının dibi: uygulamadan çıkma, bulunduğun sekmenin köküne dön
      S.propOpen = null;
      if (SUB_VIEWS.includes(S.view)) S.view = 'kayit';
      try {
        history.pushState({ app: 1, depth: 1, view: S.view, prop: null }, '');
      } catch {}
      render();
      window.scrollTo(0, 0);
      return;
    }
    S.view = st.view || 'kayit';
    S.invTab = st.it || '';
    S.invC = st.ic || '';
    S.propOpen = st.prop && propById(st.prop) ? st.prop : null;
    if (!S.propOpen && SUB_VIEWS.includes(S.view)) S.view = 'kayit';
    if (!S.propOpen && S.view === 'amort') S.view = 'yatirim';
    if (S.propOpen) S.propId = S.propOpen;
    render();
    window.scrollTo(0, 0);
  });
  // Mülk sayfasında soldan sağa kaydırınca geri
  let sw = null;
  document.addEventListener(
    'touchstart',
    e => {
      const t = e.touches[0];
      sw =
        (S.propOpen || (S.view === 'yatirim' && S.invTab)) && t.clientX < 40 && $('#modal').classList.contains('hidden')
          ? { x: t.clientX, y: t.clientY }
          : null;
    },
    { passive: true },
  );
  document.addEventListener(
    'touchend',
    e => {
      if (!sw) return;
      const t = e.changedTouches[0];
      if (t.clientX - sw.x > 80 && Math.abs(t.clientY - sw.y) < 60) {
        // iOS'un kendi geri hareketi de çalışıyorsa çift geri gitme: kısa süre bekle, popstate gelmediyse geri git
        const before = Nav.pops;
        setTimeout(() => {
          if (Nav.pops === before) S.propOpen ? closeProperty() : $('#invBack')?.click();
        }, 300);
      }
      sw = null;
    },
    { passive: true },
  );
  render();
  if (justConnected) {
    try {
      const u = await PCloud.userinfo();
      const c = PCloud.conf;
      c.email = u.email;
      PCloud.conf = c;
      const f = await PCloud.findAppFolder();
      if (f) PCloud.setFolder(f);
      toast(f ? `Bağlandı: ${u.email}` : `Bağlandı: ${u.email} — klasörü seç`, 4000);
    } catch (e) {
      toast('Bağlantı hatası: ' + e.message, 5000);
    }
    S.view = 'ayar';
    render();
  }
  const refresh = () =>
    syncAndFillRates()
      .then(() => {
        if (!GoogleRem.viaSync()) return GoogleRem.push(false);
      })
      .catch(console.warn);
  refresh();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh();
  });
  window.addEventListener('online', refresh);
  if ('serviceWorker' in navigator && window.isSecureContext && ['https:', 'http:'].includes(location.protocol))
    navigator.serviceWorker.register('sw.js').catch(() => {});
}
let lastErrorToast = 0;
function reportError(err) {
  console.error(err);
  const now = Date.now();
  if (now - lastErrorToast < 4000) return;
  lastErrorToast = now;
  const msg = (err && (err.message || err.reason?.message || String(err.reason || err))) || 'Bilinmeyen hata';
  try {
    toast('Beklenmeyen hata: ' + String(msg).slice(0, 140), 6000);
  } catch {}
}
window.addEventListener('error', e => reportError(e.error || e.message));
window.addEventListener('unhandledrejection', e => reportError(e.reason));
init().catch(e => {
  document.body.innerHTML = `<p style="padding:20px">Uygulama başlatılamadı: ${esc(e.message)}</p>`;
});
