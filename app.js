/* Mülk Defteri — çekirdek uygulama + pCloud eşitleme.
   Veri cihazda IndexedDB'de durur. Her kayıtta updatedAt + deleted alanı var:
   senkronizasyonda "yenisi kazanır" birleştirmesi için. */
'use strict';

const APP_VERSION = '0.9.0';
/** Mülk türü: kiralık evler vergi raporuna girer; kendi evimiz ve arsa girmez */
const USES = { rental: 'Kiralık', own: 'Kendi evimiz', land: 'Arsa' };
const useOf = (p) => (p && USES[p.use] ? p.use : 'rental');
const isRental = (p) => useOf(p) === 'rental';
/** Üretilen cümleler için dil seçimi (TR, EN) */
const L = (tr, en) => (window.I18N && I18N.lang === 'en' ? en : tr);
/** Ülke rozeti: emoji bayraklar Windows'ta harf olarak görünüyor, bu yüzden renkli kod rozeti */
const countryBadge = (code) => { const c = Countries.normalize(code); return c ? `<span class="cbadge cb-${c}" title="${esc(Countries.label(c))}">${c}</span>` : esc(code || ''); };
const CURS = { TRY: { label: 'TL', sym: '₺' }, USD: { label: 'USD', sym: '$' }, AUD: { label: 'AUD', sym: 'A$' } };
const DOC_EXPENSE_DIR = 'Masraf Belgeleri';
const DOC_CONTRACT_DIR = 'Kiracı Bilgileri ve Sözleşmeler';
const { AYLAR, periodMonths, periodLabel } = window.KiraExport;

// ---------------- Yardımcılar ----------------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const pad = (n) => String(n).padStart(2, '0');
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const ymKey = (y, m) => `${y}-${pad(m)}`;
const fmtNum = (n) => (n === null || n === undefined || n === '' || isNaN(n) ? '–' : Number(n).toLocaleString(I18N.locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fmtMoney = (n, cur) => `${fmtNum(n)} ${CURS[cur]?.sym || cur}`;
const fmtDate = (iso) => (iso ? (I18N.lang === 'en' ? iso.split('-').reverse().join('/') : iso.split('-').reverse().join('.')) : '');
const parseAmount = (v) => {
  if (v === null || v === undefined) return null;
  let s = String(v).trim().replace(/\s/g, '');
  if (!s) return null;
  // "7.380,29" (TR) veya "7380.29" ikisini de kabul et
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return isFinite(n) ? n : NaN;
};
const r2 = (x) => Math.round(x * 100) / 100;
const lastDay = (y, m) => new Date(y, m, 0).getDate();
const safeName = (s) => String(s).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 50);
function store(k, v) { try { if (v === undefined) return JSON.parse(localStorage.getItem(k)); localStorage.setItem(k, JSON.stringify(v)); } catch { return undefined; } }

// ---------------- IndexedDB ----------------
const DB = {
  db: null,
  stores: ['props', 'recurring', 'tx', 'docs', 'rates', 'meta', 'reminders'],
  open() {
    return new Promise((res, rej) => {
      const rq = indexedDB.open('kiraDefteri', 2);
      rq.onupgradeneeded = () => { for (const s of this.stores) if (!rq.result.objectStoreNames.contains(s)) rq.result.createObjectStore(s, { keyPath: 'id' }); };
      rq.onsuccess = () => { this.db = rq.result; res(); };
      rq.onerror = () => rej(rq.error);
    });
  },
  tx(store, mode = 'readonly') { return this.db.transaction(store, mode).objectStore(store); },
  all(store) { return new Promise((res, rej) => { const r = this.tx(store).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
  get(store, id) { return new Promise((res, rej) => { const r = this.tx(store).get(id); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
  put(store, obj) { return new Promise((res, rej) => { const r = this.tx(store, 'readwrite').put(obj); r.onsuccess = () => res(obj); r.onerror = () => rej(r.error); }); },
  insertAll(store, records, { replace = false } = {}) {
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
  clear(store) { return new Promise((res, rej) => { const r = this.tx(store, 'readwrite').clear(); r.onsuccess = () => res(); r.onerror = () => rej(r.error); }); },
};
// Kayıt kaydet (zaman damgasıyla)
async function save(storeName, obj) { obj.updatedAt = Date.now(); await DB.put(storeName, obj); await loadAll(); if (storeName !== 'rates') { Sync.schedule(); GoogleRem.schedule(); } return obj; }
const who = () => store('who') || (PCloud.conf.email ? PCloud.conf.email.split('@')[0] : 'Ben');
async function softDelete(storeName, obj) { obj.deleted = true; return save(storeName, obj); }

// Bellekteki kopya
const D = { props: [], recurring: [], tx: [], taxes: [], docs: [], reminders: [] };
async function loadAll() {
  for (const s of ['props', 'recurring', 'tx', 'reminders']) D[s] = (await DB.all(s)).filter((x) => !x.deleted);
  const validDate = (x) => typeof x.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.date);
  D.invalid = D.tx.filter((x) => !validDate(x));
  D.tx = D.tx.filter(validDate);
  D.taxes = D.tx.filter((x) => x.type === 'foreign-tax');
  D.tx = D.tx.filter((x) => x.type !== 'foreign-tax');
  // belgelerin blob'larını belleğe almıyoruz
  D.docs = (await DB.all('docs')).filter((x) => !x.deleted).map(({ blob, ...m }) => ({ ...m, hasBlob: !!blob }));
  D.props.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name, 'tr'));
}
const propById = (id) => D.props.find((p) => p.id === id);

// ---------------- Kurlar ----------------
/* Şimdilik Avrupa Merkez Bankası verisi (Frankfurter). Cloudflare Worker hazır olunca
   Ayarlar > Kur adresi doldurulur: USD→AUD için RBA, TL→AUD için TCMB×RBA çapraz. */
const Rates = {
  async forDay(date) {
    const today = todayISO();
    const q = date;
    const cacheId = 'd:' + q;
    const cached = await DB.get('rates', cacheId);
    if (cached) return cached;
    const endpoint = store('workerUrl');
    let rec;
    if (endpoint) {
      try {
        const r = await fetch(`${endpoint.replace(/\/$/, '')}/rates?date=${q}`);
        if (r.ok) { const j = await r.json(); if (j.USD_AUD && j.TRY_AUD) rec = { id: cacheId, date: j.date, USD: j.USD_AUD, TRY: j.TRY_AUD, source: j.source || 'Kur servisi' }; }
      } catch {}
    }
    if (!rec) {
      const r = await fetch(`https://api.frankfurter.dev/v1/${q}?base=USD&symbols=AUD,TRY`);
      if (!r.ok) throw new Error('Kur alınamadı (' + r.status + ')');
      const j = await r.json();
      rec = { id: cacheId, date: j.date, USD: j.rates.AUD, TRY: j.rates.AUD / j.rates.TRY, source: 'ECB' };
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rec.date) || rec.date > date ||
        !Number.isFinite(rec.USD) || rec.USD <= 0 || !Number.isFinite(rec.TRY) || rec.TRY <= 0) return null;
    if (date < today || rec.date === date) await DB.put('rates', rec);
    return rec;
  },
  /** {rate, source, rateDate} ya da null (çevrimdışı) */
  async get(currency, date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > todayISO()) return null;
    if (currency === 'AUD') return { rate: 1, source: '-', rateDate: date };
    try {
      const d = await this.forDay(date);
      if (!d || !Number.isFinite(d[currency]) || d[currency] <= 0) return null;
      return { rate: Number(d[currency].toFixed(6)), source: `${d.source} ${fmtDate(d.date)}`, rateDate: d.date };
    } catch (e) { console.warn(e); return null; }
  },
};

// ---------------- Dönem ----------------
const S = {
  view: 'ozet',
  period: store('period') || { kind: 'cal', year: new Date().getFullYear() },
  propId: store('lastHome') || null,
  monthIdx: null,
};
function curMonthIdx() {
  const now = new Date(); const ms = periodMonths(S.period);
  const i = ms.findIndex((m) => m.y === now.getFullYear() && m.m === now.getMonth() + 1);
  return i >= 0 ? i : 0;
}
function buildPeriodSelect() {
  const sel = $('#periodSel'); const y = new Date().getFullYear();
  const opts = [];
  for (let k = y + 1; k >= y - 3; k--) opts.push({ kind: 'cal', year: k });
  for (let k = y + 1; k >= y - 2; k--) opts.push({ kind: 'fy', year: k });
  sel.innerHTML = '<optgroup label="Takvim yılı">' +
    opts.filter((o) => o.kind === 'cal').map((o) => `<option value="cal:${o.year}">${o.year}</option>`).join('') +
    '</optgroup><optgroup label="AU mali yılı (Tem–Haz)">' +
    opts.filter((o) => o.kind === 'fy').map((o) => `<option value="fy:${o.year}">${periodLabel(o)}</option>`).join('') + '</optgroup>';
  sel.value = `${S.period.kind}:${S.period.year}`;
  sel.onchange = () => { const [kind, year] = sel.value.split(':'); S.period = { kind, year: +year }; store('period', S.period); S.monthIdx = null; render(); };
}

// ---------------- Tekrarlayan kayıtlar ----------------
function dueItems() {
  const now = new Date(); const curKey = ymKey(now.getFullYear(), now.getMonth() + 1);
  const months = periodMonths(S.period);
  const out = [];
  for (const r of D.recurring) {
    if (r.active === false) continue;
    const p = propById(r.propertyId); if (!p) continue;
    for (const mo of months) {
      const k = ymKey(mo.y, mo.m);
      if (k > curKey) continue; // gelecek aylar bekleyen sayılmaz
      if (r.start && k < r.start) continue;
      if (r.end && k > r.end) continue;
      if ((r.skips || []).includes(k)) continue;
      if (D.tx.some((t) => t.recurringId === r.id && t.recurPeriod === k)) continue;
      const day = Math.min(r.day || 1, lastDay(mo.y, mo.m));
      const dueDate = `${k}-${pad(day)}`;
      out.push({ r, p, key: k, dueDate, late: dueDate < todayISO() && k < curKey });
    }
  }
  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}
function remainingInstallments(r) {
  if (!r.end) return null;
  const now = new Date(); let y = now.getFullYear(), m = now.getMonth() + 1; let n = 0;
  while (ymKey(y, m) <= r.end) { if (!D.tx.some((t) => t.recurringId === r.id && t.recurPeriod === ymKey(y, m))) n++; m++; if (m > 12) { m = 1; y++; } if (n > 600) break; }
  return n;
}

/** Bir ayın henüz kayda dönmemiş tekrarlayan kalemleri (planlı / bekleyen). key: 'YYYY-MM' */
function plannedForMonth(k, propId) {
  const [y, m] = k.split('-').map(Number); const out = [];
  for (const r of D.recurring) {
    if (r.active === false || (propId && r.propertyId !== propId)) continue;
    const p = propById(r.propertyId); if (!p) continue;
    if ((r.start && k < r.start) || (r.end && k > r.end) || (r.skips || []).includes(k)) continue;
    if (D.tx.some((t) => t.recurringId === r.id && t.recurPeriod === k)) continue;
    out.push({ r, p, key: k, dueDate: `${k}-${pad(Math.min(r.day || 1, lastDay(y, m)))}` });
  }
  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.r.desc.localeCompare(b.r.desc, 'tr'));
}
/** Dönemde bu aydan itibaren beklenen (henüz onaylanmamış) kalemler; tahmini kurla */
function plannedInPeriod(period, propId) {
  const cur = todayISO().slice(0, 7); const out = [];
  for (const mo of periodMonths(period)) {
    const k = ymKey(mo.y, mo.m); if (k < cur) continue;
    for (const x of plannedForMonth(k, propId)) out.push({ ...x, rate: Forecast.rate(x.p.currency, k) });
  }
  return out;
}

// ---------------- Kur tahmini ----------------
/* Son 12 ayın ECB kurlarından aylık ortalamalar; ortalama aylık değişim oranı (bileşik) ileriye taşınır.
   Sadece gösterim ve Excel TAHMİN sayfası içindir: kayda asla tahmini kur yazılmaz. */
const Forecast = {
  data: store('forecast') || null,
  loading: null,
  months: 12,
  fresh() { return this.data && this.data.fetched === todayISO(); },
  async load() {
    if (this.fresh() || this.loading) return this.loading;
    this.loading = (async () => {
      try {
        const end = todayISO(); const start = addDays(end, -380);
        const r = await fetch(`https://api.frankfurter.dev/v1/${start}..${end}?base=USD&symbols=AUD,TRY`);
        if (!r.ok) throw new Error(r.status);
        const j = await r.json(); const byMonth = {};
        for (const [d, v] of Object.entries(j.rates || {})) {
          if (!(v.AUD > 0 && v.TRY > 0)) continue;
          const k = d.slice(0, 7); (byMonth[k] ||= { USD: [], TRY: [] });
          byMonth[k].USD.push(v.AUD); byMonth[k].TRY.push(v.AUD / v.TRY);
        }
        const keys = Object.keys(byMonth).sort();
        if (keys.length < 3) throw new Error('az veri');
        const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length;
        const monthly = {}; for (const k of keys) monthly[k] = { USD: avg(byMonth[k].USD), TRY: avg(byMonth[k].TRY) };
        const span = keys.slice(-(this.months + 1)); // son 12 ay (12 aralık)
        const growth = {};
        for (const c of ['USD', 'TRY']) {
          const a = monthly[span[0]][c], b = monthly[span[span.length - 1]][c];
          growth[c] = Math.pow(b / a, 1 / (span.length - 1)) - 1;
        }
        const lastDates = Object.keys(j.rates).sort(); const lastDay = lastDates[lastDates.length - 1];
        const lv = j.rates[lastDay];
        this.data = { fetched: todayISO(), base: lastDay.slice(0, 7), last: { USD: lv.AUD, TRY: lv.AUD / lv.TRY }, growth, monthly };
        store('forecast', this.data);
        if (['kayit', 'ozet'].includes(S.view) && $('#modal').classList.contains('hidden')) render();
      } catch (e) { console.warn('Kur tahmini alınamadı', e); }
      finally { this.loading = null; }
    })();
    return this.loading;
  },
  /** Ay için ≈ kur (AUD karşılığı). Geçmiş ay: o ayın ortalaması; gelecek: son kur × (1+g)^n */
  rate(currency, k) {
    if (currency === 'AUD') return 1;
    const d = this.data; if (!d || !d.last?.[currency]) return null;
    if (d.monthly?.[k]?.[currency] && k < todayISO().slice(0, 7)) return d.monthly[k][currency];
    const [by, bm] = d.base.split('-').map(Number); const [y, m] = k.split('-').map(Number);
    const n = Math.max(0, (y - by) * 12 + (m - bm));
    return d.last[currency] * Math.pow(1 + d.growth[currency], n);
  },
  note() {
    const d = this.data; if (!d) return '';
    const pc = (c) => `${c === 'TRY' ? 'TL' : c} ${d.growth[c] >= 0 ? '+' : ''}${(d.growth[c] * 100).toFixed(2)}%${L('/ay', '/month')}`;
    return L(`≈ tahmini kur: son 12 ayın ECB kurlarına göre aylık eğilim (${pc('USD')}, ${pc('TRY')})`,
      `≈ estimated rate: monthly trend of the last 12 months of ECB rates (${pc('USD')}, ${pc('TRY')})`);
  },
};

// ---------------- Toplamlar ----------------
function txInPeriod(propId) {
  const keys = new Set(periodMonths(S.period).map((m) => ymKey(m.y, m.m)));
  return D.tx.filter((t) => (!propId || t.propertyId === propId) && keys.has(t.date.slice(0, 7)));
}
function sums(list) {
  const s = { in: 0, out: 0, inA: 0, outA: 0, missingRate: 0 };
  for (const t of list) {
    if (t.amount === null || t.amount === undefined) continue;
    s[t.type] += t.amount;
    if (t.rate) s[t.type + 'A'] += t.amount * t.rate; else s.missingRate++;
  }
  return s;
}

// ---------------- Arayüz altyapısı ----------------
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.add('hidden'), ms); }
function openModal(html, onMount) {
  const m = $('#modal'); $('#modalBody').innerHTML = html; m.classList.remove('hidden');
  m.onclick = (e) => { if (e.target === m) closeModal(); };
  onMount && onMount($('#modalBody'));
}
function closeModal() { $('#modal').classList.add('hidden'); $('#modalBody').innerHTML = ''; }
function confirmBox(msg) {
  return new Promise((res) => {
    openModal(`<h3>${esc(msg)}</h3><div class="row" style="justify-content:flex-end;margin-top:14px">
      <button class="btn" id="cNo">Vazgeç</button><button class="btn primary" id="cYes">Evet</button></div>`, (el) => {
      $('#cNo', el).onclick = () => { closeModal(); res(false); };
      $('#cYes', el).onclick = () => { closeModal(); res(true); };
    });
  });
}
async function deliver(blob, filename) {
  const file = new File([blob], filename, { type: blob.type });
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOS && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function render() {
  const records = ['kayit', 'tekrar', 'ortak'].includes(S.view);
  document.documentElement.dataset.country = records && S.view !== 'ortak' ? Countries.normalize(propById(S.propId)?.country) || '' :
    S.view === 'vergi' ? (S.taxCountry || 'AU') : '';
  $$('.tabbar button').forEach((b) => {
    const active = b.dataset.view === S.view || (records && b.dataset.view === 'kayit');
    b.classList.toggle('active', active);
    if (active) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  const v = $('#view');
  if (!D.props.length && S.view !== 'ayar') { v.innerHTML = viewWelcome(); bindWelcome(); return; }
  ({ ozet: viewOzet, kayit: viewKayit, tekrar: viewTekrar, ayar: viewAyar, ortak: viewOrtak, vergi: viewVergi, hatirlat: viewHatirlat })[S.view]();
  v.focus({ preventScroll: true });
}

// ---------------- Hoş geldin ----------------
function viewWelcome() {
  return `<div class="card" style="margin-top:10px">
    <h2>Hoş geldin 👋</h2>
    <p>Başlamak için ya hazırladığımız <b>kurulum dosyasını</b> içe aktar ya da ilk mülkünü elle ekle.</p>
    <div class="grid" style="margin-top:12px">
      <label class="btn primary block" style="text-align:center">Kurulum / yedek dosyasını içe aktar
        <input type="file" id="wImport" accept="application/json,.json" hidden></label>
      <button class="btn block" id="wAdd">Mülk ekle</button>
    </div>
  </div>
  <p class="credit">Designed by Ersin PEKDOGAN · v${APP_VERSION}</p>`;
}
function bindWelcome() {
  $('#wAdd').onclick = () => propForm();
  $('#wImport').onchange = (e) => importJSON(e.target.files[0]);
}

// ---------------- ÖZET ----------------
function viewOzet() {
  const due = dueItems();
  const card = (p) => {
    const s = sums(txInPeriod(p.id));
    const net = s.in - s.out;
    const rental = isRental(p);
    return `<div class="card item" data-prop="${p.id}" data-c="${esc(Countries.normalize(p.country) || '')}">
      <div><div class="t"><span class="mini-ico">${HomeIcons.svg(p.icon)}</span>${esc(p.name)} ${countryBadge(p.country)}${rental ? '' : ` <span class="tag">${USES[useOf(p)]}</span>`}</div>
      <div class="s">${rental ? `<span>Gelir</span> ${fmtMoney(s.in, p.currency)} · ` : ''}<span>Gider</span> ${fmtMoney(s.out, p.currency)}</div></div>
      <div style="text-align:right"><div class="t ${rental ? (net >= 0 ? 'pos' : 'neg') : ''}">${fmtMoney(rental ? net : -s.out, p.currency)}</div>
      <div class="s">${fmtMoney(rental ? s.inA - s.outA : -s.outA, 'AUD')}</div></div></div>`;
  };
  const rentals = D.props.filter(isRental), others = D.props.filter((p) => !isRental(p));
  const cards = rentals.map(card).join('');
  const inPeriod = txInPeriod(null);
  const all = sums(inPeriod.filter((t) => isRental(propById(t.propertyId))));
  const otherOut = sums(inPeriod.filter((t) => !isRental(propById(t.propertyId))));
  $('#view').innerHTML = `
    <h2>${esc(periodLabel(S.period))} ${S.period.kind === 'fy' ? '<span class="tag">AU mali yılı</span>' : ''}</h2>
    <div class="stats">
      <div class="card stat"><div class="lbl">Gelir (AUD)</div><div class="val pos">${fmtNum(all.inA)}</div></div>
      <div class="card stat"><div class="lbl">Gider (AUD)</div><div class="val neg">${fmtNum(all.outA)}</div></div>
      <div class="card stat"><div class="lbl">Net (AUD)</div><div class="val">${fmtNum(all.inA - all.outA)}</div></div>
    </div>
    <p class="muted small" style="margin:6px 0 0">Kiralık mülkler</p>
    ${all.missingRate ? `<div class="alert" style="margin-top:10px">${all.missingRate} kaydın kuru eksik; AUD toplamına dahil değil.</div>` : ''}
    <div class="section-title">Bekleyenler ${due.length ? `<span class="tag warn">${due.length}</span>` : ''}</div>
    ${due.length ? [...new Set(due.map((d) => d.key))].map((k) => {
      const items = due.map((d, i) => ({ d, i })).filter((x) => x.d.key === k);
      const [y, m] = k.split('-');
      return `<div class="card" style="margin-bottom:10px">
        <div class="spread"><h3 style="margin:0">${AYLAR[+m - 1]} ${y}</h3>
        <button class="btn small" data-payall="${k}">Tümünü onayla (${items.length})</button></div>
        ${items.map(({ d, i }) => `<div class="due">
          <div><div class="t">${esc(d.p.name)} · ${esc(d.r.desc)}</div>
          <div class="s ${d.late ? 'late' : ''}">${fmtDate(d.dueDate)} · ${fmtMoney(d.r.amount, d.p.currency)}${d.late ? ' · gecikmiş' : ''}</div></div>
          <div class="acts"><button class="btn small" data-skip="${i}">Atla</button>
          <button class="btn small primary" data-pay="${i}">${d.r.type === 'in' ? 'Yattı' : 'Ödendi'}</button></div>
        </div>`).join('')}</div>`;
    }).join('') : '<div class="card"><div class="empty" style="padding:12px">Bekleyen kayıt yok 👍</div></div>'}
    ${expectedCardHTML(all)}
    <div class="section-title spread"><span>Yaklaşan hatırlatmalar</span><button class="btn small" id="remAll">Tümü</button></div>
    ${remindersCardHTML()}
    <div class="section-title">Kiralık mülkler</div>
    <div class="list">${cards || '<div class="card muted small">Kiralık mülk yok</div>'}</div>
    ${others.length ? `<div class="section-title spread"><span>Kendi evimiz ve arsalar</span><span class="small muted">${fmtMoney(otherOut.outA, 'AUD')}</span></div>
    <div class="list">${others.map(card).join('')}</div>` : ''}
    <p class="credit">Designed by Ersin PEKDOGAN · v${APP_VERSION}</p>`;
  $$('[data-pay]').forEach((b) => (b.onclick = () => payDue(due[+b.dataset.pay])));
  $$('[data-payall]').forEach((b) => (b.onclick = async () => {
    const k = b.dataset.payall; const items = due.filter((d) => d.key === k);
    if (!(await confirmBox(`${AYLAR[+k.slice(5) - 1]} ${k.slice(0, 4)}: ${items.length} kayıt tanımlı tutarlarla, vade tarihleriyle onaylansın mı?`))) return;
    b.disabled = true; b.textContent = 'Kaydediliyor…';
    let noRate = 0;
    for (const d of items) {
      const date = d.dueDate > todayISO() ? todayISO() : d.dueDate;
      const r = await Rates.get(d.p.currency, date); if (!r) noRate++;
      await save('tx', {
        id: uid(), type: d.r.type, propertyId: d.p.id, currency: d.p.currency, date, category: d.r.category, desc: d.r.desc,
        amount: d.r.amount, rate: r ? r.rate : null, rateSource: r ? r.source : '', rateDate: r ? r.rateDate : '',
        recurringId: d.r.id, recurPeriod: d.key, createdBy: who(),
      });
    }
    toast(`${items.length} kayıt onaylandı${noRate ? ` · ${noRate} kaydın kuru eksik` : ''}`); render();
  }));
  $$('[data-skip]').forEach((b) => (b.onclick = async () => {
    const d = due[+b.dataset.skip];
    if (!(await confirmBox(`${d.p.name} · ${d.r.desc} (${d.key}) atlansın mı?`))) return;
    d.r.skips = [...(d.r.skips || []), d.key]; await save('recurring', d.r); render();
  }));
  $$('[data-prop]').forEach((c) => (c.onclick = () => { S.propId = c.dataset.prop; S.view = 'kayit'; render(); }));
  $('#remAll').onclick = () => { S.view = 'hatirlat'; render(); };
  $$('[data-rem]').forEach((x) => (x.onclick = () => reminderForm(D.reminders.find((r) => r.id === x.dataset.rem))));
}

/** Planlı/bekleyen kalemi onayla: tarih = işaretlendiği gün, kur = o günün kuru */
async function confirmPlanned(x) {
  const date = todayISO();
  const r = await Rates.get(x.p.currency, date);
  await save('tx', {
    id: uid(), type: x.r.type, propertyId: x.p.id, currency: x.p.currency, date, category: x.r.category, desc: x.r.desc,
    amount: x.r.amount, rate: r ? r.rate : null, rateSource: r ? r.source : '', rateDate: r ? r.rateDate : '',
    recurringId: x.r.id, recurPeriod: x.key, createdBy: who(),
  });
  toast(`${x.r.desc}: ${x.r.type === 'in' ? 'yattı' : 'ödendi'} olarak kaydedildi (${fmtDate(date)})${r ? '' : ' · kur eksik'}`, 4000);
  render();
}

/** Özet: dönemin geri kalanında beklenen gelir/gider (kendi para biriminde ve ≈ AUD) */
function expectedCardHTML(actual) {
  const plan = plannedInPeriod(S.period).filter((x) => isRental(x.p) || x.r.type === 'out');
  if (!plan.length) return '';
  if (!Forecast.fresh()) Forecast.load();
  const byCur = {}; let inA = 0, outA = 0, rentalNetA = 0, missing = 0;
  for (const x of plan) {
    const c = (byCur[x.p.currency] ||= { in: 0, out: 0 });
    c[x.r.type] += x.r.amount;
    if (x.rate) {
      const a = x.r.amount * x.rate;
      if (x.r.type === 'in') inA += a; else outA += a;
      if (isRental(x.p)) rentalNetA += x.r.type === 'in' ? a : -a;
    } else missing++;
  }
  const rows = Object.entries(byCur).map(([cur, v]) => `<div class="spread"><span>${CURS[cur].label}</span>
    <span><span class="pos">+${fmtMoney(v.in, cur)}</span> · <span class="neg">−${fmtMoney(v.out, cur)}</span></span></div>`).join('');
  const last = periodMonths(S.period).slice(-1)[0];
  return `<div class="section-title">Beklenen (${AYLAR[last.m - 1]} ${last.y} sonuna kadar)</div>
    <div class="card list">${rows}
      ${missing === plan.length ? '' : `<div class="spread"><span>≈ AUD</span><span><span class="pos">+${fmtMoney(inA, 'AUD')}</span> · <span class="neg">−${fmtMoney(outA, 'AUD')}</span></span></div>
      <div class="spread"><strong>Dönem sonu tahmini net (kiralık, ≈ AUD)</strong><strong>${fmtMoney(actual.inA - actual.outA + rentalNetA, 'AUD')}</strong></div>`}
      <p class="muted small" style="margin:0">${plan.length} planlı kalem · ${esc(Forecast.data ? Forecast.note() : 'Tahmini kur alınamadı (çevrimdışı?)')}</p>
    </div>`;
}

function payDue(d) {
  const t = todayISO();
  // Geçmiş aylar için vade tarihi, bu ay için bugün öneriliyor (formda değiştirilebilir)
  const date = d.key < t.slice(0, 7) ? d.dueDate : (d.dueDate > t ? d.dueDate : t);
  txForm({
    type: d.r.type, propertyId: d.p.id, category: d.r.category, desc: d.r.desc, amount: d.r.amount,
    date, recurringId: d.r.id, recurPeriod: d.key,
  }, { title: `${d.r.type === 'in' ? 'Yattı' : 'Ödendi'} · ${d.key}` });
}

// ---------------- KAYITLAR ----------------
function viewKayit() {
  if (!S.propId || !propById(S.propId)) S.propId = D.props[0].id;
  document.documentElement.dataset.country = Countries.normalize(propById(S.propId).country) || '';
  const months = periodMonths(S.period);
  if (S.monthIdx === null) {
    const saved = store('lastMonth');
    S.monthIdx = saved?.period === periodLabel(S.period) && Number.isInteger(saved.index) && months[saved.index] ? saved.index : curMonthIdx();
  }
  const mo = months[S.monthIdx]; const p = propById(S.propId);
  const k = ymKey(mo.y, mo.m);
  const list = D.tx.filter((t) => t.propertyId === p.id && t.date.startsWith(k))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.ek || 'zz').localeCompare(b.ek || 'zz'));
  const curKey = todayISO().slice(0, 7);
  const planned = plannedForMonth(k, p.id);
  const plannedRows = (type) => planned.filter((x) => x.r.type === type).map((x) => {
    const est = Forecast.rate(p.currency, k);
    const state = k > curKey ? 'planlı' : x.dueDate < todayISO() ? 'gecikti' : 'bekleyen';
    return `<tr class="planned">
      <td><label class="tick"><input type="checkbox" data-tick="${esc(x.r.id)}" aria-label="${type === 'in' ? 'Yattı' : 'Ödendi'}">
        <span><span class="pdesc">${esc(x.r.desc)}</span> <span class="tag ${state === 'gecikti' ? 'warn' : ''}">${state}</span>
        <span class="small muted" style="display:block">${fmtDate(x.dueDate)} · ${esc(x.r.category || '')}</span></span></label></td>
      <td class="num">${fmtMoney(x.r.amount, p.currency)}<div class="small muted">${est ? '≈ ' + fmtMoney(x.r.amount * est, 'AUD') : ''}</div></td></tr>`;
  }).join('');
  const table = (type) => {
    const rows = list.filter((t) => t.type === type);
    const s = sums(rows);
    const pr = plannedRows(type);
    return `<div class="card sec-${type}"><h3>${type === 'in' ? 'GELİR' : 'GİDER'}</h3>
      ${rows.length || pr ? `<table class="ledger"><tbody>${pr}${rows.map((t) => `
        <tr class="clickable" data-tx="${t.id}">
          <td><div>${esc(t.desc)}${t.ek ? `<span class="tag">${esc(t.ek)}</span>` : ''}${t.sharedId ? '<span class="tag">ortak</span>' : ''}</div>
          <div class="small muted">${t.monthOnly ? esc(t.date.slice(0, 7)) + ' · gün belirsiz' : fmtDate(t.date)} · ${esc(t.category || '')}${t.createdBy ? ' · ' + esc(t.createdBy) : ''}</div></td>
          <td class="num">${t.amount === null ? '<span class="tag warn">tutar yok</span>' : fmtMoney(t.amount, p.currency)}
          <div class="small muted">${t.rate ? fmtMoney(t.amount * t.rate, 'AUD') : 'kur yok'}</div></td></tr>`).join('')}
        <tr class="total"><td>TOPLAM</td><td class="num">${fmtMoney(s[type], p.currency)}<div class="small muted">${fmtMoney(s[type + 'A'], 'AUD')}</div></td></tr>
      </tbody></table>` : '<div class="empty" style="padding:10px">Kayıt yok</div>'}</div>`;
  };
  if (planned.length && !Forecast.fresh()) Forecast.load();
  $('#view').innerHTML = `
    <div class="record-heading" style="margin-top:0"><h2>Kayıtlar</h2>${D.props.length > 1 ? `<button class="btn small" id="sortBtn">${S.sorting ? 'Bitti' : 'Sırala'}</button>` : ''}</div>
    ${S.sorting ? '<p class="muted small" style="margin-top:-6px">Kartları sürükleyip bırak, sonra "Bitti"ye bas.</p>' : ''}
    <div class="home-cards${S.sorting ? ' sorting' : ''}" id="homeCards">
      ${D.props.map((home) => {
        const totals = sums(D.tx.filter((row) => row.propertyId === home.id && row.date.startsWith(k)));
        return `<button class="home-card" data-p="${esc(home.id)}" data-c="${esc(Countries.normalize(home.country) || '')}" aria-pressed="${home.id === p.id}">
          <span class="home-symbol" aria-hidden="true">${HomeIcons.svg(home.icon)}</span>
          <strong>${esc(home.name)}</strong><span class="small muted home-meta">${countryBadge(home.country)} ${fmtMoney(totals.in - totals.out, home.currency)}</span></button>`;
      }).join('')}
    </div>
    <div class="chips" id="monthChips" style="margin-top:6px">${months.map((m, i) => `<button class="chip ${i === S.monthIdx ? 'active' : ''}" data-m="${i}">${m.name.slice(0, 3)} ${String(m.y).slice(2)}</button>`).join('')}</div>
    <div class="record-heading"><h2>${esc(mo.name)} ${mo.y} · ${esc(p.name)}</h2>
      <div class="row"><button class="btn" id="recordDocument">Belge ekle</button><button class="btn" id="openRecurring">Tekrarlayan${D.recurring.some((r) => r.propertyId === p.id) ? ' kayıtlar' : ' ekle'}</button></div></div>
    <div class="grid two">${isRental(p) || list.some((t) => t.type === 'in') || planned.some((x) => x.r.type === 'in') ? table('in') : ''}${table('out')}</div>
    ${planned.length ? `<p class="muted small">☐ İşaretleyince kayıt, işaretlediğin günün tarihi ve kuruyla oluşur; o ayın hatırlatması da iptal olur.${Forecast.data ? ' ' + esc(Forecast.note()) + '.' : ''}</p>` : ''}
    ${(() => {
      const documents = D.docs.filter((doc) => doc.propertyId === p.id && (doc.date?.startsWith(k) ||
        doc.path?.startsWith(`${p.folder}/${mo.y}/${DOC_EXPENSE_DIR}/${pad(mo.m)}`)));
      return documents.length ? `<div class="section-title">Belgeler</div><div class="card list">${documents.map((doc) =>
        `<div class="spread doc-row"><span class="document-name">${esc(doc.filename)}</span><span class="row" style="gap:6px;flex-wrap:nowrap"><span class="tag ${doc.status === 'cloud' ? 'in' : 'warn'}">${doc.status === 'cloud' ? 'Eşitlendi' : doc.status === 'error' ? 'Yüklenemedi' : doc.status === 'done' ? 'Arşivlendi' : 'Yükleme bekliyor'}</span>
          <button class="btn small" data-docmenu="${esc(doc.id)}" aria-label="Belge işlemleri">⋯</button></span></div>`).join('')}</div>` : '';
    })()}
    <button class="fab" id="fab" aria-label="Kayıt ekle">+</button>`;
  const documentDate = todayISO().startsWith(k) ? todayISO() : `${k}-01`;
  const sortBtn = $('#sortBtn');
  if (sortBtn) sortBtn.onclick = () => { S.sorting = !S.sorting; render(); };
  if (S.sorting) enableCardSorting($('#homeCards'));
  $$('[data-p]').forEach((b) => {
    b.onclick = () => { if (S.sorting) return; S.propId = b.dataset.p; store('lastHome', S.propId); render(); };
    b.ondragover = (event) => {
      if (Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault();
    };
    b.ondrop = (event) => {
      event.preventDefault();
      const file = event.dataTransfer.files[0];
      if (file) propertyDocumentForm(documentDate, b.dataset.p, file);
    };
  });
  $('#openRecurring').onclick = () => {
    if (D.recurring.some((r) => r.propertyId === p.id)) { S.view = 'tekrar'; render(); }
    else recForm({ propertyId: p.id });
  };
  $$('[data-m]').forEach((b) => (b.onclick = () => { S.monthIdx = +b.dataset.m; store('lastMonth', { period: periodLabel(S.period), index: S.monthIdx }); render(); }));
  const act = $('#monthChips .active'); act && act.scrollIntoView({ inline: 'center', block: 'nearest' });
  $$('[data-tx]').forEach((r) => (r.onclick = () => txForm(D.tx.find((t) => t.id === r.dataset.tx))));
  $$('[data-docmenu]').forEach((b) => (b.onclick = () => docMenu(D.docs.find((d) => d.id === b.dataset.docmenu))));
  $$('[data-tick]').forEach((c) => (c.onchange = async () => {
    const x = planned.find((it) => it.r.id === c.dataset.tick); if (!x) return;
    c.disabled = true; await confirmPlanned(x);
  }));
  $('#recordDocument').onclick = () => propertyDocumentForm(documentDate);
  $('#fab').onclick = () => {
    const t = todayISO();
    const date = t.startsWith(k) ? t : `${k}-01`;
    txForm({ type: 'out', propertyId: p.id, date });
  };
}

/** Sıralama modu: kartları parmakla / fareyle sürükle. Sıra props.order olarak kaydedilir ve eşitlenir. */
function enableCardSorting(box) {
  let drag = null;
  const cards = () => $$('.home-card[data-p]', box);
  box.onpointerdown = (e) => {
    const card = e.target.closest('.home-card[data-p]'); if (!card) return;
    e.preventDefault();
    const r = card.getBoundingClientRect();
    const ghost = card.cloneNode(true); ghost.classList.add('drag-ghost');
    Object.assign(ghost.style, { width: r.width + 'px', height: r.height + 'px', left: r.left + 'px', top: r.top + 'px' });
    document.body.appendChild(ghost); card.classList.add('dragging');
    drag = { card, ghost, dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId };
    try { box.setPointerCapture(e.pointerId); } catch {}
  };
  box.onpointermove = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.ghost.style.left = e.clientX - drag.dx + 'px'; drag.ghost.style.top = e.clientY - drag.dy + 'px';
    const over = cards().find((c) => { if (c === drag.card) return false; const r = c.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; });
    if (over) {
      const list = cards(); const after = list.indexOf(over) > list.indexOf(drag.card);
      box.insertBefore(drag.card, after ? over.nextSibling : over);
    }
    // kenara yaklaşınca sayfayı kaydır
    if (e.clientY < 90) window.scrollBy(0, -12); else if (e.clientY > innerHeight - 110) window.scrollBy(0, 12);
  };
  const end = async (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.ghost.remove(); drag.card.classList.remove('dragging'); drag = null;
    const ids = cards().map((c) => c.dataset.p);
    const now = Date.now(); const changed = [];
    ids.forEach((id, i) => { const p = propById(id); if (p && p.order !== i) changed.push({ ...p, order: i, updatedAt: now }); });
    if (!changed.length) return;
    await DB.insertAll('props', changed, { replace: true }); await loadAll(); Sync.schedule();
  };
  box.onpointerup = end; box.onpointercancel = end;
}

// ---------------- Kayıt formu ----------------
function nextEk(propertyId, ym, excludeTxId) {
  let max = 0;
  for (const t of D.tx) if (t.propertyId === propertyId && t.date.startsWith(ym) && t.id !== excludeTxId && t.ek) {
    const n = parseInt(String(t.ek).replace(/\D/g, ''), 10); if (n > max) max = n;
  }
  return 'Ek' + (max + 1);
}
function docPath(p, date, kind = 'expense') {
  const y = date.slice(0, 4), m = date.slice(5, 7);
  return kind === 'contract' ? `${p.folder}/${y}/${DOC_CONTRACT_DIR}` : `${p.folder}/${y}/${DOC_EXPENSE_DIR}/${m}`;
}

function txForm(init, opts = {}) {
  const isEdit = !!init.id;
  const t = { type: 'out', category: '', desc: '', amount: null, ...init };
  const group = t.sharedId ? D.tx.filter((row) => row.sharedId === t.sharedId) : [];
  const sharedEdit = group.length > 0;
  if (sharedEdit) {
    t.desc = t.sharedDesc || t.desc;
    t.amount = Number.isFinite(t.sharedTotal) ? t.sharedTotal : group.reduce((sum, row) => sum + row.amount, 0);
  }
  const p0 = propById(t.propertyId) || D.props[0];
  const existingDoc = isEdit ? D.docs.find((d) => d.txId === t.id || (t.sharedId && (d.sharedId === t.sharedId || group.some((row) => row.id === d.txId)))) : null;
  const descs = [...new Set(D.tx.filter((x) => x.type === t.type).map((x) => x.desc))].slice(0, 80);
  openModal(`
    <div class="spread"><h3>${esc(opts.title || (isEdit ? 'Kaydı düzenle' : 'Yeni kayıt'))}</h3><button class="link" id="fClose">Kapat</button></div>
    <div class="seg" id="fType">
      <button data-t="in" class="${t.type === 'in' ? 'on-in' : ''}">Gelir</button>
      <button data-t="out" class="${t.type === 'out' ? 'on-out' : ''}">Gider</button>
    </div>
    <label class="fld"><span>Mülk</span><select class="sel" id="fProp" ${isEdit && t.sharedId ? 'disabled' : ''}>
      ${D.props.map((p) => `<option value="${p.id}" ${p.id === p0.id ? 'selected' : ''}>${esc(p.name)} (${CURS[p.currency].label})</option>`).join('')}</select></label>
    <div class="fields2 transaction-date">
      <label class="fld"><span>Tarih (paranın yattığı/çıktığı gün)</span><input class="inp" type="date" id="fDate" value="${t.date}"></label>
      <label class="fld"><span>Kategori</span><select class="sel" id="fCat"></select></label>
    </div>
    <label class="fld"><span>Açıklama</span><input class="inp" id="fDesc" list="descList" value="${esc(t.desc)}" placeholder="Örn. Kira, HOA Fee, Musluk Tamiri" autocomplete="off">
      <datalist id="descList">${descs.map((d) => `<option value="${esc(d)}">`).join('')}</datalist></label>
    <div class="fields2">
      <label class="fld"><span id="fAmtLbl">Meblağ</span><input class="inp" id="fAmt" inputmode="decimal" value="${t.amount ?? ''}" placeholder="0,00"></label>
      <label class="fld"><span id="fRateLbl">Kur →AUD</span><input class="inp" id="fRate" inputmode="decimal" value="${t.rate ?? ''}"></label>
    </div>
    <div class="ratebox" id="fRateInfo">${t.rateSource ? 'Kaynak: ' + esc(t.rateSource) : ''}</div>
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
    </div>`, (el) => {
    let type = t.type;
    const fillCats = () => {
      const sel = $('#fCat', el);
      const categories = Categories.keys(type, useOf(curProp()), t.category);
      sel.innerHTML = categories.map((c) => `<option value="${esc(c)}" ${c === t.category ? 'selected' : ''}>${esc(c)}</option>`).join('');
      if (!t.category) sel.value = type === 'in' ? 'Kira' : 'Diğer';
    };
    const curProp = () => propById($('#fProp', el).value);
    const updLabels = () => {
      const p = curProp(); const c = CURS[p.currency].label;
      $('#fAmtLbl', el).textContent = `${sharedEdit || opts.shared ? 'Toplam meblağ' : 'Meblağ'} (${c})`;
      $('#fRateLbl', el).textContent = `Kur ${c}→AUD`;
    };
    let rateSource = t.rateSource || '', rateDate = t.rateDate || '';
    const loadRate = async (force) => {
      if (!force && $('#fRate', el).value) return;
      const p = curProp(); const d = $('#fDate', el).value; if (!d) return;
      if (force) { rateSource = ''; rateDate = ''; }
      if (d > todayISO()) { $('#fRateInfo', el).textContent = ''; return; }
      const before = $('#fRate', el).value;
      $('#fRateInfo', el).textContent = 'Kur alınıyor…';
      const r = await Rates.get(p.currency, d);
      if ($('#fDate', el).value !== d || curProp()?.currency !== p.currency || $('#fRate', el).value !== before) return;
      if (r) { $('#fRate', el).value = r.rate; rateSource = r.source; rateDate = r.rateDate; $('#fRateInfo', el).textContent = 'Kaynak: ' + r.source; }
      else { $('#fRateInfo', el).textContent = 'Kur alınamadı (çevrimdışı?). Elle girebilir ya da boş bırakıp sonra tamamlayabilirsin.'; }
    };
    // Bölüştürme: aynı para birimindeki evler; pay eşit dağılır, elle de değiştirilebilir
    let manualShares = sharedEdit && group.some((row, i, a) => Math.abs(row.amount - a[0].amount) > 0.011);
    // Ortak gider sadece ABD evleri arasında (aynı para birimi)
    const sameCur = () => D.props.filter((x) => x.currency === curProp().currency && (Countries.normalize(x.country) === 'US' || group.some((row) => row.propertyId === x.id)));
    const shareVisible = () => {
      const can = Countries.normalize(curProp().country) === 'US' && sameCur().length >= 2;
      $('#fShareBox', el).hidden = !(sharedEdit || (can && !isEdit && (type === 'out' || opts.shared)));
      $('#fSharedLbl', el).textContent = 'Diğer ABD evleriyle bölüştür';
    };
    const shareUpd = () => {
      const p = curProp();
      const box = $('#fShareProps', el);
      if (box.dataset.cur !== p.currency) {
        box.dataset.cur = p.currency; manualShares = sharedEdit && manualShares;
        box.innerHTML = sameCur().map((x) => {
          const old = group.find((row) => row.propertyId === x.id);
          const on = sharedEdit ? !!old : true;
          return `<div class="share-row"><label><input type="checkbox" value="${esc(x.id)}" ${on ? 'checked' : ''}> ${esc(x.name)}</label>
            <input class="inp" data-share="${esc(x.id)}" inputmode="decimal" value="${old ? old.amount : ''}" ${on ? '' : 'disabled'}></div>`;
        }).join('');
        $$('input[type=checkbox]', box).forEach((i) => (i.onchange = () => { $(`[data-share="${i.value}"]`, box).disabled = !i.checked; if (!i.checked) $(`[data-share="${i.value}"]`, box).value = ''; manualShares = false; shareUpd(); }));
        $$('[data-share]', box).forEach((i) => (i.oninput = () => { manualShares = true; shareSummary(); }));
      }
      const chosen = $$('input[type=checkbox]:checked', box).map((i) => i.value);
      const amt = parseAmount($('#fAmt', el).value);
      if (!manualShares && chosen.length && amt) {
        const parts = splitAmount(amt, chosen.length);
        chosen.forEach((id, i) => { $(`[data-share="${id}"]`, box).value = String(parts[i]).replace('.', ','); });
      }
      shareSummary();
    };
    const shareParts = () => $$('#fShareProps input[type=checkbox]:checked', el).map((i) => ({ p: propById(i.value), amount: parseAmount($(`[data-share="${i.value}"]`, el).value) }));
    const shareSummary = () => {
      const amt = parseAmount($('#fAmt', el).value); const parts = shareParts();
      if (!amt || !parts.length) { $('#fSplit', el).textContent = 'Tutarı ve evleri seç.'; return; }
      const sum = r2(parts.reduce((a, x) => a + (x.amount || 0), 0)); const diff = r2(amt - sum);
      $('#fSplit', el).textContent = `${manualShares ? 'Elle pay' : 'Eşit pay'} · ${parts.length} ev${Math.abs(diff) >= 0.01 ? ` · dağıtılmayan: ${fmtNum(diff)}` : ' ✓'}`;
    };
    fillCats(); updLabels(); shareVisible();
    if (sharedEdit) shareUpd();
    $$('#fType button', el).forEach((b) => (b.onclick = () => {
      type = b.dataset.t; t.category = '';
      $$('#fType button', el).forEach((x) => (x.className = x.dataset.t === type ? (type === 'in' ? 'on-in' : 'on-out') : ''));
      fillCats(); shareVisible();
    }));
    $('#fProp', el).onchange = () => { t.category = $('#fCat', el).value; fillCats(); updLabels(); shareVisible(); $('#fRate', el).value = ''; loadRate(true); if (!$('#fShareOpts', el).hidden) shareUpd(); };
    $('#fDate', el).onchange = () => { $('#fRate', el).value = ''; loadRate(true); };
    $('#fAmt', el).oninput = () => { if (!$('#fShareOpts', el).hidden) shareUpd(); };
    $('#fShared', el) && ($('#fShared', el).onchange = (e) => { $('#fShareOpts', el).hidden = !e.target.checked; if (e.target.checked) shareUpd(); });
    $('#fClose', el).onclick = closeModal;
    loadRate(false);

    $('#fSave', el).onclick = async () => {
      const p = curProp();
      const date = $('#fDate', el).value;
      const desc = $('#fDesc', el).value.trim();
      const amount = parseAmount($('#fAmt', el).value);
      const rateIn = parseAmount($('#fRate', el).value);
      if (!date) return toast('Tarih gerekli');
      if (!desc) return toast('Açıklama gerekli');
      if (!Number.isFinite(amount) || amount <= 0) return toast('Meblağ pozitif bir sayı olmalı');
      if (rateIn !== null && (!Number.isFinite(rateIn) || rateIn <= 0)) return toast('Kur pozitif bir sayı olmalı');
      const file = $('#fFile', el).files[0] || null;
      let document;
      try { if (file) document = await checkedDocument(file); }
      catch (error) { toast(error.message); return; }
      const base = {
        type, date, desc, category: $('#fCat', el).value, amount, rate: rateIn,
        rateSource: rateIn === null ? '' : rateSource || 'Elle', rateDate: rateIn === null ? '' : rateDate || date,
        recurringId: t.recurringId || null, recurPeriod: t.recurPeriod || null,
      };
      if (!isEdit) base.createdBy = who(); else base.editedBy = who();
      const sharedOn = sharedEdit || (!isEdit && (opts.shared || (type === 'out' && $('#fShared', el).checked)));
      if (sharedOn) {
        const parts = shareParts(); const chosen = parts.map((x) => x.p);
        if (chosen.length < 2) return toast('Ortak kayıt için aynı para biriminden en az iki ev seç.');
        if (!amount) return toast('Ortak gider için tutar gerekli');
        if (parts.some((x) => !Number.isFinite(x.amount) || x.amount <= 0)) return toast('Her evin payı pozitif bir tutar olmalı');
        if (Math.abs(r2(parts.reduce((a, x) => a + x.amount, 0)) - amount) >= 0.01) return toast('Payların toplamı toplam tutara eşit olmalı');
        base.shares = parts.map((x) => x.amount);
        const sharedId = t.sharedId || uid();
        const sharedEk = file ? `OG-${sharedId.slice(0, 8)}` : null;
        const { entries, removed } = sharedEdits(group, chosen, base, sharedId, sharedEk);
        await DB.insertAll('tx', [...entries, ...removed], { replace: true });
        if (file) {
          await attachDoc(entries[0], chosen[0], file, document);
          if (existingDoc) await deleteDoc(existingDoc.id);
        } else if (existingDoc && removed.some((row) => row.id === existingDoc.txId)) {
          const stored = await DB.get('docs', existingDoc.id);
          if (stored && !stored.deleted) await save('docs', { ...stored, sharedId, txId: entries[0].id, propertyId: entries[0].propertyId });
        }
        await loadAll();
        Sync.schedule();
        closeModal(); toast(`Ortak ${type === 'in' ? 'gelir' : 'gider'} ${chosen.length} eve bölündü`); render(); return;
      }
      const rec = { ...t, ...base, id: t.id || uid(), propertyId: p.id, currency: p.currency,
        monthOnly: !!t.monthOnly && date === t.date && !$('#fExact', el)?.checked };
      // ay veya mülk değiştiyse Ek numarası yeniden
      if (rec.ek && isEdit && (init.propertyId !== rec.propertyId || init.date.slice(0, 7) !== date.slice(0, 7))) rec.ek = nextEk(rec.propertyId, date.slice(0, 7), rec.id);
      if (file && !rec.ek) rec.ek = nextEk(rec.propertyId, date.slice(0, 7), rec.id);
      await save('tx', rec);
      if (file) { if (existingDoc) await deleteDoc(existingDoc.id); await attachDoc(rec, p, file, document); }
      else if (existingDoc && isEdit) await updateDocPath(existingDoc.id, rec, p);
      closeModal(); toast(isEdit ? 'Güncellendi' : 'Kaydedildi'); render();
    };
    if (isEdit) $('#fDel', el).onclick = async () => {
      const group = t.sharedId ? D.tx.filter((x) => x.sharedId === t.sharedId) : [t];
      const msg = group.length > 1 ? `Bu ortak gider ${group.length} evde kayıtlı. Hepsi silinsin mi?` : 'Bu kayıt silinsin mi?';
      if (!(await confirmBox(msg))) return;
      for (const g of group) {
        await softDelete('tx', { ...g });
        for (const d of D.docs.filter((x) => x.txId === g.id)) await deleteDoc(d.id);
      }
      toast('Silindi'); render();
    };
  });
}

function sharedEdits(group, properties, base, sharedId, sharedEk) {
  const previous = new Map(group.map((row) => [row.propertyId, row]));
  const sameAllocation = group.length === properties.length &&
    properties.every((property) => previous.has(property.id)) &&
    Math.round(group.reduce((sum, row) => sum + row.amount, 0) * 100) === Math.round(base.amount * 100);
  const parts = base.shares || splitAmount(base.amount, properties.length);
  const updatedAt = Date.now();
  const kind = base.type === 'in' ? 'gelir' : 'gider';
  const entries = properties.map((property, index) => {
    const old = previous.get(property.id);
    const { shares, ...rest } = base;
    return { ...old, ...rest, id: old?.id || uid(), propertyId: property.id, currency: property.currency,
      amount: base.shares ? parts[index] : sameAllocation ? old.amount : parts[index], sharedId, sharedTotal: base.amount, sharedDesc: base.desc,
      desc: `${base.desc} - ortak ${kind} (${properties.length} ev)`, ek: sharedEk || old?.ek || null, updatedAt };
  });
  const selected = new Set(properties.map((property) => property.id));
  const removed = group.filter((row) => !selected.has(row.propertyId)).map((row) => ({ ...row, deleted: true, updatedAt }));
  return { entries, removed };
}

function splitAmount(total, n) {
  const base = Math.floor((total / n) * 100) / 100;
  const parts = Array(n).fill(base);
  parts[n - 1] = r2(total - base * (n - 1));
  return parts;
}

async function checkedDocument(file) {
  if (!file || !file.size || file.size > 25 * 1024 * 1024) throw new Error('En fazla 25 MB büyüklüğünde bir belge seç.');
  const header = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const text = new TextDecoder().decode(header);
  const format = text.startsWith('%PDF-') ? ['pdf', 'application/pdf'] :
    header[0] === 255 && header[1] === 216 && header[2] === 255 ? ['jpg', 'image/jpeg'] :
      header[0] === 137 && text.slice(1, 4) === 'PNG' ? ['png', 'image/png'] :
        text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP' ? ['webp', 'image/webp'] :
          text.slice(4, 8) === 'ftyp' && /^(heic|heix|mif1)$/.test(text.slice(8, 12)) ? ['heic', 'image/heic'] : null;
  if (!format) throw new Error('PDF, JPEG, PNG, WebP veya HEIC belge seç.');
  return { extension: format[0], mime: format[1], blob: new Blob([await file.arrayBuffer()], { type: format[1] }) };
}
async function attachDoc(tx, p, file, document) {
  const id = uid();
  const shared = !!tx.sharedId;
  const filename = `${tx.ek}_${safeName(tx.sharedDesc || tx.desc)}_${id.slice(0, 8)}.${document.extension}`;
  const path = shared ? `Ortak Giderler/${tx.date.slice(0, 4)}/Masraf Belgeleri/${tx.date.slice(5, 7)}` : docPath(p, tx.date);
  await save('docs', { id, txId: tx.id, sharedId: tx.sharedId || null, propertyId: p.id, kind: 'expense', date: tx.date,
    path, filename, mime: document.mime, size: file.size, blob: document.blob, status: 'pending', createdBy: who(), createdAt: Date.now() });
}
/** Belge menüsü: sil / başka mülke taşı. pCloud'daki dosya bir sonraki eşitlemede silinir/taşınır. */
function docMenu(doc) {
  if (!doc) return;
  const tx = doc.txId ? D.tx.find((t) => t.id === doc.txId) : null;
  const movable = !doc.txId && !doc.sharedId;
  const others = D.props.filter((p) => p.id !== doc.propertyId);
  openModal(`<div class="spread"><h3>Belge</h3><button class="link" id="dmClose">Kapat</button></div>
    <p class="document-name" style="margin-top:0">${esc(doc.filename)}</p>
    <p class="muted small">${esc(propById(doc.propertyId)?.name || '')} · ${fmtDate(doc.date)}${tx ? ' · ' + esc(tx.desc) : ''}</p>
    ${movable && others.length ? `<label class="fld"><span>Başka mülke taşı</span><select class="sel" id="dmProp">${propertyOptions(others)}</select></label>
      <button class="btn block" id="dmMove">Taşı</button>` : tx ? '<p class="muted small">Bu belge bir kayda bağlı; mülkünü değiştirmek için kaydı düzenle.</p>' : ''}
    <div class="row" style="justify-content:space-between;margin-top:14px"><button class="btn danger" id="dmDel">Belgeyi sil</button></div>`, (el) => {
    $('#dmClose', el).onclick = closeModal;
    $('#dmDel', el).onclick = async () => {
      if (!(await confirmBox(`"${doc.filename}" silinsin mi? pCloud'daki kopyası da silinir (Crypto'ya taşıdıklarına dokunulmaz).`))) return;
      await deleteDoc(doc.id); toast('Belge silindi'); render();
    };
    $('#dmMove', el) && ($('#dmMove', el).onclick = async () => {
      const target = propById($('#dmProp', el).value); if (!target) return;
      const d = await DB.get('docs', doc.id); if (!d) return;
      const fromPath = d.cloudFromPath || d.path;
      d.propertyId = target.id; d.path = docPath(target, d.date, d.kind || 'expense');
      if (d.status === 'cloud' && d.cloudFileId) { d.cloudOp = 'move'; d.cloudFromPath = fromPath; }
      await save('docs', d); closeModal(); toast(`Belge ${target.name} mülküne taşındı`); render();
    });
  });
}
/** Belgeyi sil; pCloud'a yüklenmişse dosyayı silme işi eşitlemeye bırakılır */
async function deleteDoc(id) {
  const d = await DB.get('docs', id); if (!d || d.deleted) return;
  d.blob = null; d.deleted = true;
  if (d.cloudFileId && d.status === 'cloud') d.cloudOp = 'delete';
  await save('docs', d);
}

async function updateDocPath(docId, tx, p) {
  const d = await DB.get('docs', docId); if (!d) return;
  if (!d.blob || d.sharedId) return;
  const ext = d.filename.split('.').pop();
  const path = docPath(p, tx.date), filename = `${tx.ek}_${safeName(tx.sharedDesc || tx.desc)}.${ext}`;
  if (d.path !== path || d.filename !== filename) { d.path = path; d.filename = filename; d.status = 'pending'; await save('docs', d); }
}

// ---------------- TEKRARLAYAN ----------------
function viewTekrar() {
  const groups = D.props.filter((p) => p.id === S.propId).map((p) => {
    const rs = D.recurring.filter((r) => r.propertyId === p.id);
    return `<div class="card"><h3>${esc(p.name)}</h3>${rs.length ? rs.map((r) => {
      const rem = remainingInstallments(r);
      return `<div class="item due" data-r="${r.id}">
        <div><div class="t">${esc(r.desc)} ${r.active === false ? '<span class="tag">pasif</span>' : ''}<span class="tag ${r.type}">${r.type === 'in' ? 'gelir' : 'gider'}</span></div>
        <div class="s">Her ayın ${r.day}'i · ${r.start ? 'başlangıç ' + r.start : ''}${r.end ? ' · son ' + r.end + (rem !== null ? ` (${rem} kaldı)` : '') : ''}</div></div>
        <div class="t">${fmtMoney(r.amount, p.currency)}</div></div>`;
    }).join('') : '<div class="muted small">Tekrarlayan kayıt yok</div>'}</div>`;
  }).join('');
  $('#view').innerHTML = `<button class="link" id="recordsBack">‹ Kayıtlar</button><h2>Tekrarlayan kayıtlar</h2>
    <p class="muted small" style="margin-top:-6px">Kira, aidat/HOA ve kredi gibi her ay tekrar edenler. Her ay Özet ekranında "bekleyen" olarak çıkar; sen "Yattı/Ödendi" dersin.</p>
    <div class="list">${groups}</div><button class="fab" id="fab" aria-label="Ekle">+</button>`;
  $$('[data-r]').forEach((x) => (x.onclick = () => recForm(D.recurring.find((r) => r.id === x.dataset.r))));
  $('#fab').onclick = () => recForm({});
  $('#recordsBack').onclick = () => { S.view = 'kayit'; render(); };
}
function recForm(init) {
  const isEdit = !!init.id; const now = new Date();
  const r = { type: 'in', category: 'Kira', desc: 'Kira', amount: null, day: 1, start: ymKey(now.getFullYear(), now.getMonth() + 1), end: '', active: true, propertyId: S.propId || D.props[0].id, ...init };
  openModal(`<div class="spread"><h3>${isEdit ? 'Tekrarlayanı düzenle' : 'Yeni tekrarlayan'}</h3><button class="link" id="rClose">Kapat</button></div>
    <div class="seg" id="rType"><button data-t="in" class="${r.type === 'in' ? 'on-in' : ''}">Gelir</button><button data-t="out" class="${r.type === 'out' ? 'on-out' : ''}">Gider</button></div>
    <label class="fld"><span>Mülk</span><select class="sel" id="rProp">${D.props.map((p) => `<option value="${p.id}" ${p.id === r.propertyId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
    <div class="fields2"><label class="fld"><span>Kategori</span><select class="sel" id="rCat"></select></label>
    <label class="fld"><span>Açıklama</span><input class="inp" id="rDesc" value="${esc(r.desc)}"></label></div>
    <div class="fields2"><label class="fld"><span>Tutar</span><input class="inp" id="rAmt" inputmode="decimal" value="${r.amount ?? ''}"></label>
    <label class="fld"><span>Ayın kaçı</span><input class="inp" id="rDay" type="number" min="1" max="31" value="${r.day}"></label></div>
    <div class="fields2"><label class="fld"><span>Başlangıç ayı</span><input class="inp" id="rStart" type="month" value="${r.start || ''}"></label>
    <label class="fld"><span>Son ay (kredi bitişi vb., opsiyonel)</span><input class="inp" id="rEnd" type="month" value="${r.end || ''}"></label></div>
    <label class="checks"><label><input type="checkbox" id="rActive" ${r.active !== false ? 'checked' : ''}> Aktif</label></label>
    <p class="muted small">Tutar değişirse (ör. kira artışı) buradan güncelle; geçmiş kayıtlar değişmez.</p>
    <div class="row" style="justify-content:space-between">${isEdit ? '<button class="btn danger" id="rDel">Sil</button>' : '<span></span>'}<button class="btn primary" id="rSave">Kaydet</button></div>`, (el) => {
    let type = r.type;
    const fill = () => { $('#rCat', el).innerHTML = Categories.keys(type, useOf(propById($('#rProp', el).value)), r.category).map((c) => `<option value="${esc(c)}" ${c === r.category ? 'selected' : ''}>${esc(c)}</option>`).join(''); };
    fill();
    $('#rProp', el).onchange = () => { r.category = $('#rCat', el).value; fill(); };
    $$('#rType button', el).forEach((b) => (b.onclick = () => { type = b.dataset.t; r.category = type === 'in' ? 'Kira' : 'Kredi'; $$('#rType button', el).forEach((x) => (x.className = x.dataset.t === type ? (type === 'in' ? 'on-in' : 'on-out') : '')); fill(); }));
    $('#rClose', el).onclick = closeModal;
    $('#rSave', el).onclick = async () => {
      const amount = parseAmount($('#rAmt', el).value);
      if (!amount) return toast('Tutar gerekli');
      const day = Math.max(1, Math.min(31, parseInt($('#rDay', el).value, 10) || 1));
      const rec = { ...r, id: r.id || uid(), type, propertyId: $('#rProp', el).value, category: $('#rCat', el).value, desc: $('#rDesc', el).value.trim() || 'Kira', amount, day, start: $('#rStart', el).value, end: $('#rEnd', el).value, active: $('#rActive', el).checked };
      await save('recurring', rec); closeModal(); toast('Kaydedildi'); render();
    };
    if (isEdit) $('#rDel', el).onclick = async () => { if (await confirmBox('Silinsin mi? (Geçmiş kayıtlar kalır)')) { await softDelete('recurring', { ...r }); render(); } };
  });
}

// ---------------- EXCEL ----------------
function viewOrtak() {
  const groups = KiraExport.sharedGroups(D.tx, S.period);
  const cards = groups.map((parts) => {
    const first = parts[0];
    const allocations = parts.map((t) => `<div class="spread"><span>${esc(propById(t.propertyId)?.name || '?')}</span><strong>${fmtNum(t.amount)} ${esc(t.currency)}</strong></div>`).join('');
    return `<article class="card"><div class="spread"><h3>${esc(first.sharedDesc || first.desc)}</h3><strong>${fmtNum(first.sharedTotal)} ${esc(first.currency)}</strong></div>
      <p class="muted small">${esc(first.date)}</p><div class="list">${allocations}</div>
      <button class="btn" type="button" data-edit-shared="${esc(first.id)}">Düzenle</button></article>`;
  }).join('');
  $('#view').innerHTML = `<button class="link" id="recordsBack">‹ Kayıtlar</button><div class="record-heading"><h2>Ortak gelir ve giderler</h2>
    <div class="row"><button class="btn" id="sharedIncome">Gelir ekle</button><button class="btn primary" id="sharedExpense">Gider ekle</button></div></div>
    <div class="grid two">${cards || '<p class="muted">Bu dönemde ortak kayıt yok.</p>'}</div>`;
  $('#recordsBack').onclick = () => { S.view = 'kayit'; render(); };
  const openShared = (type) => {
    txForm({ type, propertyId: S.propId, date: todayISO() }, { shared: true, title: type === 'in' ? 'Ortak gelir ekle' : 'Ortak gider ekle' });
    $('#fShared').checked = true;
    $('#fShareBox').hidden = false;
    $('#fShared').dispatchEvent(new Event('change'));
    $('#fShared').closest('label').hidden = true;
  };
  $('#sharedIncome').onclick = () => openShared('in');
  $('#sharedExpense').onclick = () => openShared('out');
  $$('[data-edit-shared]').forEach((button) => {
    button.onclick = () => {
      const row = D.tx.find((entry) => entry.id === button.dataset.editShared);
      if (row) txForm(row, { title: 'Ortak kaydı düzenle' });
    };
  });
}

function propertyOptions(properties = D.props, selected) {
  return properties.map((p) => `<option value="${esc(p.id)}" ${selected === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
}

function viewVergi() {
  const jurisdiction = S.taxCountry || 'AU';
  const profile = RentalTax.profiles[jurisdiction];
  const eligible = D.props.filter((p) => isRental(p) && profile.countries.includes(Countries.normalize(p.country)));
  const year = S.taxYear ?? (profile.kind === 'fy' && Number(todayISO().slice(5, 7)) >= 7 ? Number(todayISO().slice(0, 4)) + 1 : Number(todayISO().slice(0, 4)));
  const selected = S.taxHomes ?? eligible.map((p) => p.id);
  const properties = eligible.filter((p) => selected.includes(p.id));
  const docsByTx = new Map(D.docs.filter((doc) => doc.txId).map((doc) => [doc.txId, doc]));
  const docsByGroup = new Map(D.docs.filter((doc) => doc.sharedId).map((doc) => [doc.sharedId, doc]));
  const entries = [...D.tx, ...D.taxes].map((entry) => {
    const document = docsByTx.get(entry.id) || docsByGroup.get(entry.sharedId);
    return document ? { ...entry, documentPath: `${document.path}/${document.filename}`, documentId: document.id } : entry;
  });
  const data = RentalTax.report(properties, entries, jurisdiction, year);
  const total = (type) => data.rows.filter((row) => row.type === type && row.reportingAmount !== null)
    .reduce((sum, row) => sum + Math.round(row.reportingAmount * 100), 0) / 100;
  const missing = data.rows.filter((row) => row.reportingAmount === null || row.monthOnly);
  $('#view').innerHTML = `<h2>Vergi hazırlığı</h2>
    <div class="home-cards tax-countries">${Object.entries(RentalTax.profiles).map(([code, item]) => `
      <button class="home-card" data-jurisdiction="${code}" aria-pressed="${code === jurisdiction}">
        <span class="home-symbol" aria-hidden="true">${countryBadge(code)}</span>
        <strong>${item.label}</strong><span class="small muted">${item.kind === 'fy' ? 'Temmuz–Haziran' : 'Ocak–Aralık'}</span>
      </button>`).join('')}</div>
    <div class="card grid">
      <div class="fields2">
        <label class="fld"><span>${profile.kind === 'fy' ? 'Mali yılın bitiş yılı' : 'Takvim yılı'}</span><input class="inp" id="taxYear" type="number" min="1900" max="2200" value="${year}"></label>
        <p class="small muted">${profile.kind === 'fy' ? `1 Temmuz ${year - 1} – 30 Haziran ${year}` : `1 Ocak – 31 Aralık ${year}`}</p>
      </div>
      <label class="fld"><span>Mükellef / rapor etiketi</span><input class="inp" id="taxpayer" value="${esc(S.taxpayer || '')}" placeholder="Örn. Ersin veya Sibel"></label>
      <fieldset class="tax-homes"><legend>Rapora dahil evler</legend>
        ${eligible.map((p) => `<label><input type="checkbox" data-tax-home value="${esc(p.id)}" ${selected.includes(p.id) ? 'checked' : ''}> ${esc(p.name)}</label>`).join('') || '<span class="muted">Bu ülke için ev bulunamadı.</span>'}
      </fieldset>
      <div class="row"><button class="btn primary" id="taxExport" ${data.rows.length ? '' : 'disabled'}>Excel indir</button>
        <button class="btn" id="taxBundle" ${data.rows.length ? '' : 'disabled'}>Excel ve belgeleri indir</button>
        <button class="btn" id="taxAdd" ${eligible.length ? '' : 'disabled'}>Ödenen vergi ekle</button></div>
    </div>
    <h3 class="section-title">${esc(KiraExport.periodLabel(data.period))} · ${esc(profile.currency)}</h3>
    <div class="stats">${[['Gelir', 'in'], ['Gider', 'out'], ['Ödenen vergi', 'foreign-tax']].map(([label, type]) =>
      `<div class="card stat"><div class="lbl">${label}</div><div class="val">${fmtNum(total(type))}</div></div>`).join('')}</div>
    ${missing.length ? `<div class="card tax-review"><h3>İncelenecek kayıtlar · ${missing.length}</h3>
      <p class="muted small">Kur eksikse tutar özete girmez. Excel çıktısında işlem ve kur bilgileri görünür.</p>
      <div class="list">${missing.slice(0, 60).map((row) => `<div class="spread"><span>${esc(row.property.name)} · ${esc(row.desc)} · ${esc(row.monthOnly ? row.date.slice(0, 7) : row.date)}</span><button class="btn" data-tax-edit="${esc(row.id)}">Düzenle</button></div>`).join('')}</div></div>` : ''}
    ${data.rows.some((row) => row.type === 'foreign-tax') ? `<div class="card tax-review"><h3>Vergi ödemeleri</h3>
      <div class="list">${data.rows.filter((row) => row.type === 'foreign-tax').map((row) => `<div class="spread"><span>${esc(row.property.name)} · ${esc(row.date)} · ${fmtMoney(row.amount, row.currency)}</span><button class="btn" data-tax-edit="${esc(row.id)}">Düzenle</button></div>`).join('')}</div></div>` : ''}`;
  $$('[data-jurisdiction]').forEach((button) => {
    button.onclick = () => {
      if (button.dataset.jurisdiction === jurisdiction) return;
      S.taxCountry = button.dataset.jurisdiction; S.taxHomes = null; S.taxYear = null; render();
    };
  });
  $('#taxYear').onchange = (event) => {
    const value = Number(event.target.value);
    if (!Number.isInteger(value) || value < 1900 || value > 2200) return toast('Geçerli bir yıl seç.');
    S.taxYear = value;
    render();
  };
  $('#taxpayer').oninput = (event) => { S.taxpayer = event.target.value; };
  $$('[data-tax-home]').forEach((box) => { box.onchange = () => { S.taxHomes = $$('[data-tax-home]:checked').map((input) => input.value); render(); }; });
  $('#taxAdd').onclick = () => taxPaymentForm(eligible);
  $$('[data-tax-edit]').forEach((button) => {
    button.onclick = () => {
      const payment = D.taxes.find((entry) => entry.id === button.dataset.taxEdit);
      if (payment) taxPaymentForm(eligible, payment);
      else { const entry = D.tx.find((item) => item.id === button.dataset.taxEdit); if (entry) txForm(entry); }
    };
  });
  const reportName = () => `${profile.label} - ${KiraExport.periodLabel(data.period)}${S.taxpayer?.trim() ? ' - ' + safeName(S.taxpayer) : ''}`;
  $('#taxExport').onclick = () => deliver(RentalTax.workbook(data, S.taxpayer || '').toBlob(), `${reportName()}.xlsx`);
  $('#taxBundle').onclick = async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = 'Paket hazırlanıyor…';
    try {
      const blob = RentalTax.workbook(data, S.taxpayer || '').toBlob();
      const files = [{ name: `${reportName()}.xlsx`, data: new Uint8Array(await blob.arrayBuffer()) }];
      const skipped = [];
      let totalBytes = blob.size;
      const ids = new Set(data.rows.map((row) => row.documentId).filter(Boolean));
      for (const id of ids) {
        const doc = await DB.get('docs', id);
        try {
          if (!doc || !Number.isFinite(doc.size) || totalBytes + doc.size > 100 * 1024 * 1024) throw new Error('Boyut sınırı');
          const bytes = doc.blob ? new Uint8Array(await doc.blob.arrayBuffer()) : await downloadCloudDocument(doc, doc.size);
          totalBytes += bytes.length;
          const path = doc.path.split('/').map((part) => safeName(part)).filter((part) => part && part !== '.' && part !== '..');
          files.push({ name: ['Belgeler', ...path, safeName(doc.filename)].join('/'), data: bytes });
        } catch { skipped.push(doc?.filename || id); }
      }
      if (skipped.length) {
        files.push({ name: 'Pakete-eklenemeyen-belgeler.txt', data: new TextEncoder().encode(skipped.join('\n')) });
        toast(`${skipped.length} belge alınamadı. Belge listesi pakette.`);
      }
      await deliver(MiniXLSX.zip(files), `${reportName()}.zip`);
    } catch (error) { toast(error.message); }
    finally { button.disabled = false; button.textContent = 'Excel ve belgeleri indir'; }
  };
}

function taxPaymentForm(properties, entry = {}) {
  openModal(`<h3>Ödenen vergi</h3>
    <label class="fld"><span>Ev</span><select class="sel" id="taxHome">${propertyOptions(properties, entry.propertyId)}</select></label>
    <label class="fld"><span>Ödeme tarihi</span><input class="inp" id="taxDate" type="date" value="${esc(entry.date || todayISO())}"></label>
    <label class="fld"><span>Ödenen tutar (evin para birimi)</span><input class="inp" id="taxAmount" inputmode="decimal" value="${esc(entry.amount ?? '')}"></label>
    <label class="fld"><span>Açıklama / ilgili dönem</span><input class="inp" id="taxDescription" value="${esc(entry.desc || '')}"></label>
    <label class="fld"><span>Dekont</span><input class="inp" id="taxReceipt" type="file" accept="image/*,application/pdf,.heic"></label>
    <p class="small muted">Bir ödemeyi birden fazla eve dağıtıyorsan her evin yalnızca kendi payını gir.</p>
    <div class="row"><button class="btn primary" id="taxSave">Kaydet</button><button class="btn" id="taxCancel">Vazgeç</button>
      ${entry.id ? '<button class="btn danger" id="taxDelete">Sil</button>' : ''}</div>`, (el) => {
    $('#taxCancel', el).onclick = closeModal;
    if (entry.id) $('#taxDelete', el).onclick = async () => {
      if (!(await confirmBox('Vergi ödemesi silinsin mi?'))) return;
      await softDelete('tx', { ...entry });
      closeModal(); render();
    };
    $('#taxSave', el).onclick = async (event) => {
      const button = event.currentTarget;
      const property = propById($('#taxHome', el).value);
      const date = $('#taxDate', el).value;
      const amount = parseAmount($('#taxAmount', el).value);
      if (!property || !date || !Number.isFinite(amount) || amount <= 0) return toast('Ev, tarih ve pozitif tutar gerekli.');
      button.disabled = true;
      try {
        const file = $('#taxReceipt', el).files[0];
        const document = file ? await checkedDocument(file) : null;
        const rate = entry.date === date && entry.currency === property.currency && entry.rate ?
          { rate: entry.rate, source: entry.rateSource, rateDate: entry.rateDate } : await Rates.get(property.currency, date);
        const transaction = { ...entry, id: entry.id || uid(), type: 'foreign-tax', date, amount,
          propertyId: property.id, currency: property.currency, desc: $('#taxDescription', el).value.trim() || 'Vergi ödemesi',
          category: 'Gelir vergisi', rate: rate?.rate ?? null, rateSource: rate?.source, rateDate: rate?.rateDate,
          createdBy: entry.createdBy || who() };
        if (file) transaction.ek = `V-${transaction.id.slice(0, 8)}`;
        await save('tx', transaction);
        if (document) await attachDoc(transaction, property, file, document);
        closeModal(); render(); toast('Vergi ödemesi kaydedildi.');
      } catch (error) { toast(error.message); }
      finally { button.disabled = false; }
    };
  });
}

function propertyDocumentForm(defaultDate = todayISO(), propertyId = S.propId, droppedFile = null) {
  openModal(`<h3>Belge ekle</h3>
    <label class="fld"><span>Ev</span><select class="sel" id="docHome">${propertyOptions(D.props, propertyId)}</select></label>
    <div class="fields2">
      <label class="fld"><span>Belge türü</span><select class="sel" id="docKind"><option value="expense">Masraf belgesi</option><option value="contract">Kontrat veya kiracı belgesi</option></select></label>
      <label class="fld"><span>Belge tarihi</span><input class="inp" id="docDate" type="date" value="${esc(defaultDate)}"></label>
    </div>
    ${droppedFile ? `<p class="small muted">${esc(droppedFile.name)}</p>` : ''}
    <label class="fld"><span>${droppedFile ? 'Başka dosya seç' : 'Dosya'}</span><input class="inp" type="file" id="docFile" accept="image/*,application/pdf,.heic"></label>
    <div class="row"><button class="btn primary" id="docSave">Belgeyi ekle</button><button class="btn" id="docCancel">Vazgeç</button></div>`, (el) => {
    $('#docCancel', el).onclick = closeModal;
    $('#docSave', el).onclick = async (event) => {
      const button = event.currentTarget;
      const property = propById($('#docHome', el).value);
      const kind = $('#docKind', el).value;
      const date = $('#docDate', el).value;
      if (!property || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return toast('Ev ve geçerli bir tarih seç.');
      button.disabled = true;
      try {
        const file = $('#docFile', el).files[0] || droppedFile;
        const document = await checkedDocument(file);
        const id = uid();
        const name = safeName(file.name.replace(/\.[^.]+$/, '')) || 'Belge';
        await save('docs', { id, propertyId: property.id, kind, date, path: docPath(property, date, kind),
          filename: `${date}_${name}_${id.slice(0, 8)}.${document.extension}`, mime: document.mime, size: file.size,
          blob: document.blob, status: 'pending', createdBy: who(), createdAt: Date.now() });
        closeModal();
        toast('Belge cihazda kaydedildi. pCloud bağlıysa sıradaki eşitlemede yüklenir.');
        render();
      } catch (error) { toast(error.message); }
      finally { button.disabled = false; }
    };
  });
}

function legacyImportForm() {
  openModal(`<h3>Eski Excel defterini içe aktar</h3>
    <label class="fld"><span>Ev</span><select class="sel" id="importHome">${propertyOptions(D.props, S.propId)}</select></label>
    <label class="fld"><span>Takvim yılı</span><input class="inp" id="importYear" type="number" min="1900" max="2200" value="${S.period.year}"></label>
    <label class="fld"><span>Gelir gider dosyası</span><input class="inp" id="importFile" type="file" accept=".xlsx"></label>
    <p class="small muted" id="importStatus" role="status">Excel'de yalnızca ay varsa kayıt ay bazında alınır. Kesin gün ve kur sonradan doğrulanabilir.</p>
    <div class="row"><button class="btn primary" id="importRead">Kontrol et</button><button class="btn" id="importCancel">Vazgeç</button></div>`, (el) => {
    $('#importCancel', el).onclick = closeModal;
    $('#importRead', el).onclick = async (event) => {
      const button = event.currentTarget;
      const property = propById($('#importHome', el).value);
      const year = Number($('#importYear', el).value);
      const file = $('#importFile', el).files[0];
      if (!property || !file || !Number.isInteger(year) || year < 1900 || year > 2200) return toast('Ev, yıl ve Excel dosyasını seç.');
      button.disabled = true;
      try {
        const records = await RentalImport.read(file, year);
        const counts = new Map();
        const existing = await DB.all('tx');
        const existingIds = new Set(existing.map((row) => row.id));
        const existingSignatures = new Map();
        const signature = (record) => JSON.stringify([record.date.slice(0, 7), record.type,
          record.desc.trim().toLocaleLowerCase('tr'), Math.round(record.amount * 100)]);
        for (const row of existing.filter((entry) => entry.propertyId === property.id && entry.type !== 'foreign-tax' && !entry.deleted)) {
          const key = signature(row);
          existingSignatures.set(key, (existingSignatures.get(key) || 0) + 1);
        }
        const novel = [];
        for (const record of records) {
          const key = signature(record);
          const count = (counts.get(key) || 0) + 1;
          counts.set(key, count);
          const bytes = new TextEncoder().encode(JSON.stringify([property.id, key, count]));
          const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
            (byte) => byte.toString(16).padStart(2, '0')).join('');
          const id = 'legacy-' + hash;
          if (existingIds.has(id) || count <= (existingSignatures.get(key) || 0)) continue;
          novel.push({ ...record, id, propertyId: property.id, currency: property.currency, rate: null,
            category: record.type === 'in' && /^kira/i.test(record.desc) ? 'Kira' : 'Diğer',
            createdBy: who(), importFile: file.name, updatedAt: Date.now() });
        }
        const totals = (items, type) => items.filter((r) => r.type === type).reduce((sum, r) => sum + Math.round(r.amount * 100), 0) / 100;
        openModal(`<h3>${esc(property.name)} · ${year}</h3>
          <p>${records.length} işlem okundu. ${fmtMoney(totals(records, 'in'), property.currency)} gelir ve ${fmtMoney(totals(records, 'out'), property.currency)} gider.</p>
          <p>${novel.length} yeni kayıt · ${records.length - novel.length} mevcut veya daha önce içe alınmış kayıt</p>
          <div class="row"><button class="btn primary" id="importCommit" ${novel.length ? '' : 'disabled'}>İçe aktar</button><button class="btn" id="importBack">Vazgeç</button></div>`, (confirm) => {
          $('#importBack', confirm).onclick = closeModal;
          $('#importCommit', confirm).onclick = async (click) => {
            click.currentTarget.disabled = true;
            try {
              await DB.insertAll('tx', novel);
              await loadAll();
              Sync.schedule();
              closeModal();
              render();
              toast(`${novel.length} kayıt içe aktarıldı.`);
              fillMissingRates().catch(console.warn);
            } catch (error) { toast(error.message); }
          };
        });
      } catch (error) { $('#importStatus', el).textContent = error.message; }
      finally { button.disabled = false; }
    };
  });
}

/** Excel için planlı kalemler (TAHMİN sayfası) */
function planRows(prop, period) {
  const cur = todayISO().slice(0, 7);
  return plannedInPeriod(period, prop.id).map((x) => ({ dueDate: x.dueDate, type: x.r.type, category: x.r.category, desc: x.r.desc,
    amount: x.r.amount, rate: x.rate, state: x.key > cur ? 'planlı' : x.dueDate < todayISO() ? 'gecikti' : 'bekleyen' }));
}
function houseBook(prop, period) {
  return KiraExport.houseWorkbook(prop, period, D.tx.filter((t) => t.propertyId === prop.id), planRows(prop, period), Forecast.note());
}
function summaryBook(period) {
  const plans = {}; let any = false;
  for (const p of D.props) { plans[p.id] = planRows(p, period); if (plans[p.id].length) any = true; }
  return KiraExport.summaryWorkbook(D.props, D.tx, period, any ? plans : null, Forecast.note());
}

async function syncWorkbooks(selectedPeriod) {
  await Forecast.load();
  const periods = new Map([[periodLabel(selectedPeriod), selectedPeriod]]);
  const y0 = new Date().getFullYear();
  for (const year of [y0, y0 + 1]) if (D.props.some((p) => planRows(p, { kind: 'cal', year }).length)) periods.set(String(year), { kind: 'cal', year });
  for (const entry of D.tx) {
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
    for (const property of D.props) {
      const entries = D.tx.filter((entry) => entry.propertyId === property.id);
      if (!entries.some((entry) => KiraExport.inPeriod(entry, period)) && !planRows(property, period).length) continue;
      await upload(fiscal || `${property.folder}/${period.year}`, houseBook(property, period));
    }
    if (!D.tx.some((entry) => KiraExport.inPeriod(entry, period)) && !D.props.some((p) => planRows(p, period).length)) continue;
    await upload(fiscal || 'Özet', summaryBook(period));
    if (KiraExport.sharedGroups(D.tx, period).length) {
      await upload(`Ortak Giderler/${label}`, KiraExport.sharedWorkbook(D.props, D.tx, period));
    }
  }
  return count;
}

function viewAyar() {
  $('#view').innerHTML = `<h2>Ayarlar</h2>
    <div class="card appearance">
      <label for="aTheme">Görünüm</label>
      <select class="sel" id="aTheme">
        <option value="system">Cihaz ayarı</option>
        <option value="light">Gündüz</option>
        <option value="dark">Gece</option>
        <option value="glass">Cam · cihaz ayarı</option>
        <option value="glass-light">Cam · gündüz</option>
        <option value="glass-dark">Cam · gece</option>
      </select>
      <label for="aLang" style="margin-top:10px">Dil / Language</label>
      <select class="sel" id="aLang" data-no-i18n>
        <option value="tr">Türkçe</option>
        <option value="en">English</option>
      </select>
    </div>
    <div class="section-title">Mülkler</div>
    <div class="card"><div class="list">${D.props.map((p) => `<div class="item" data-ep="${p.id}">
      <div><div class="t"><span class="mini-ico">${HomeIcons.svg(p.icon)}</span>${esc(p.name)} ${countryBadge(p.country)} <span class="tag">${esc(CURS[p.currency]?.label || p.currency)}</span>${isRental(p) ? '' : ` <span class="tag">${USES[useOf(p)]}</span>`}</div><div class="s"><code class="path">${esc(p.folder)}</code></div></div><span class="muted">›</span></div>`).join('') || '<div class="muted">Henüz mülk yok</div>'}</div>
      <button class="btn block" id="aAdd" style="margin-top:12px">Mülk ekle</button></div>
    <div class="section-title">Google hatırlatmaları</div>
    <div class="card" id="grCard">${googleCardHTML()}</div>
    <div class="section-title">Köprü ve kurlar</div>
    <div class="card"><p style="margin-top:0" class="small">Köprü (Cloudflare Worker), pCloud'dan dosya okumak için gerekli. Kurlar şu an Avrupa Merkez Bankası'ndan; köprüye kur desteği eklenince RBA ve TCMB'den gelecek.</p>
      <label class="fld"><span>Köprü adresi</span><input class="inp" id="aRateEp" value="${esc(store('workerUrl') || '')}" placeholder="https://kira-defteri-kopru.xxx.workers.dev" autocapitalize="off" autocorrect="off"></label>
      <div class="row"><button class="btn" id="aRateSave">Kaydet ve dene</button><button class="btn" id="aRateTest">Bugünün kurunu test et</button></div>
      <div class="ratebox" id="aRateOut" style="margin-top:8px"></div></div>
    <div class="section-title">Yedek</div>
    <div class="card"><div class="grid">
      <button class="btn block" id="aLegacy" ${D.props.length ? '' : 'disabled'}>Eski Excel defterini içe aktar</button>
      <button class="btn block" id="aExp">Yedeği indir (JSON, belgeler hariç)</button>
      <label class="btn block" style="text-align:center">Yedek / kurulum dosyası içe aktar<input type="file" id="aImp" accept="application/json,.json" hidden></label>
    </div><p class="muted small">İçe aktarma birleştirir: aynı kayıt varsa yeni olan kazanır.</p></div>
    <div class="section-title">pCloud</div>
    <div class="card" id="pcCard">${pcloudCardHTML()}</div>
    <p class="credit">Mülk Defteri v${APP_VERSION} · Designed by Ersin PEKDOGAN</p>`;
  $('#aTheme').value = Appearance.preference;
  $('#aTheme').onchange = (event) => Appearance.set(event.target.value);
  $('#aLang').value = I18N.lang;
  $('#aLang').onchange = (event) => I18N.setLang(event.target.value);
  bindPcloudCard();
  bindGoogleCard();
  $$('[data-ep]').forEach((x) => (x.onclick = () => propForm(propById(x.dataset.ep))));
  $('#aAdd').onclick = () => propForm();
  $('#aRateSave').onclick = async () => {
    const v = $('#aRateEp').value.trim().replace(/\/+$/, '');
    const o = $('#aRateOut');
    if (!v) { store('workerUrl', null); o.textContent = 'Köprü adresi silindi.'; return; }
    let u; try { u = new URL(v); } catch { o.textContent = '✗ Geçerli bir adres değil.'; return; }
    if (u.protocol !== 'https:' || u.search || u.hash) { o.textContent = '✗ Adres https:// ile başlamalı ve ? veya # içermemeli.'; return; }
    store('workerUrl', u.origin + u.pathname.replace(/\/+$/, ''));
    o.textContent = 'Köprü deneniyor…';
    try { const j = await (await fetch(PCloud.bridge() + '/ping', { referrerPolicy: 'no-referrer', cache: 'no-store' })).json(); o.textContent = j.ok ? '✓ Köprü çalışıyor. Şimdi pCloud > Bağlantı testini çalıştır.' : '✗ Beklenmeyen yanıt'; }
    catch (e) { o.textContent = '✗ Köprüye ulaşılamadı: ' + e.message; }
  };
  $('#aRateTest').onclick = async () => {
    const o = $('#aRateOut'); o.textContent = 'Alınıyor…';
    const [u, t] = await Promise.all([Rates.get('USD', todayISO()), Rates.get('TRY', todayISO())]);
    o.textContent = u && t ? `1 USD = ${u.rate} AUD · 1 TL = ${t.rate} AUD · ${u.source}` : 'Kur alınamadı (internet bağlantısını kontrol et).';
  };
  $('#aExp').onclick = exportJSON;
  $('#aImp').onchange = (e) => importJSON(e.target.files[0]);
  $('#aLegacy').onclick = legacyImportForm;
}

function pcloudCardHTML() {
  const c = PCloud.conf;
  if (!c.token) return `<p class="small" style="margin-top:0">Bağlı değil. Uygulama için açtığın <b>sahte pCloud hesabıyla</b> giriş yap (ana hesabınla değil).</p>
    <button class="btn primary block" id="pcLogin">pCloud ile bağlan</button>
    <p class="muted small">Veriler şu an sadece bu cihazda. Bağlanınca diğer cihazlarla eşitlenir.</p>`;
  return `<div class="kv">
      <span class="k">Hesap</span><span>${esc(c.email || '…')}</span>
      <span class="k">Sunucu</span><span>${esc(c.host)}</span>
      <span class="k">Klasör</span><span>${c.folderId !== undefined ? esc(c.folderName) + (!['mülk defteri', 'kira defteri'].includes(c.folderName.toLocaleLowerCase('tr')) ? ' <span class="tag warn">beklenen: Mülk Defteri</span>' : '') : '<span class="late">seçilmedi</span>'}</span>
      <span class="k">Son eşitleme</span><span>${c.lastSync ? new Date(c.lastSync).toLocaleString(I18N.locale()) : '—'}</span>
      <span class="k">Köprü</span><span>${PCloud.bridge() ? '✓ girildi' : '<span class="late">girilmedi</span>'}</span>
      <span class="k">Son yedek</span><span>${c.lastBackup ? new Date(c.lastBackup).toLocaleDateString(I18N.locale()) : '—'}</span>
      ${c.lastBackupError ? `<span class="k">Yedek hatası</span><span class="late small">${esc(c.lastBackupError)}</span>` : ''}
      ${c.lastError ? `<span class="k">Son hata</span><span class="late small">${esc(c.lastError)}</span>` : ''}
      ${(Sync.docErrors || []).length ? `<span class="k">Belge hatası</span><span class="late small">${esc(Sync.docErrors.join(' · '))}</span>` : ''}
    </div>
    ${c.folderId === undefined ? `<label class="fld" style="margin-top:12px"><span>Paylaşılan klasörü seç</span><select class="sel" id="pcFolderSel"><option>Yükleniyor…</option></select></label>
      <button class="btn primary block" id="pcFolderOk">Bu klasörü kullan</button>` : ''}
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
  const el = $('#pcCard'); if (!el) return;
  $('#pcLogin', el) && ($('#pcLogin', el).onclick = () => PCloud.login());
  if (!PCloud.connected()) return;
  $('#pcWho', el).onchange = (e) => { store('who', e.target.value.trim() || null); toast('Kaydedildi'); };
  $('#pcSync', el).onclick = () => Sync.run(true);
  $('#pcTest', el).onclick = runPcloudTest;
  $('#pcBackup', el).onclick = async (e) => { e.currentTarget.disabled = true; await weeklyBackup(true); const c = $('#pcCard'); if (c) { c.innerHTML = pcloudCardHTML(); bindPcloudCard(); } };
  $('#pcOut', el).onclick = async () => { if (await confirmBox('pCloud bağlantısı kesilsin mi? (Cihazdaki veriler kalır)')) { PCloud.disconnect(); render(); } };
  const sel = $('#pcFolderSel', el);
  if (sel) {
    PCloud.rootFolders().then((fs) => {
      sel.innerHTML = fs.length ? fs.map((f) => `<option value="${f.folderid}">${esc(f.name)}${f.ismine === false ? ' (paylaşılan)' : ''}</option>`).join('') : '<option value="">Klasör yok — paylaşım davetini kabul ettin mi?</option>';
      const k = fs.find((f) => ['mülk defteri', 'kira defteri'].includes(f.name.toLocaleLowerCase('tr'))); if (k) sel.value = k.folderid;
      $('#pcFolderOk', el).onclick = async () => {
        const f = fs.find((x) => String(x.folderid) === sel.value); if (!f) return;
        PCloud.setFolder(f); toast('Klasör seçildi'); render(); Sync.run(true);
      };
    }).catch((e) => { sel.innerHTML = `<option>Hata: ${esc(e.message)}</option>`; });
  }
}
async function runPcloudTest() {
  const log = $('#pcLog'); log.style.display = 'block'; log.textContent = '';
  const line = (ok, msg) => { log.textContent += `${ok === null ? '…' : ok ? '✓' : '✗'} ${msg}\n`; };
  line(null, `Mülk Defteri v${APP_VERSION} · ${navigator.userAgent.includes('iPhone') ? 'iPhone' : navigator.platform}`);
  try { const u = await PCloud.userinfo(); line(true, `Giriş: ${u.email} · sunucu ${PCloud.conf.host}`); }
  catch (e) { line(false, 'Giriş: ' + e.message); return; }
  let folder;
  try {
    const fs = await PCloud.rootFolders();
    line(true, `Kök klasörler: ${fs.map((f) => f.name + (f.ismine === false ? '*' : '')).join(', ') || '(boş)'}`);
    folder = PCloud.conf.folderId !== undefined ? { folderid: PCloud.conf.folderId, name: PCloud.conf.folderName } : await PCloud.findAppFolder();
    if (!folder) { line(false, '"Mülk Defteri" klasörü bulunamadı. Klasörü açıp bu hesaba paylaş (davet kabul edilmeli).'); return; }
    line(true, `Klasör: ${folder.name} (id ${folder.folderid})`);
  } catch (e) { line(false, 'Klasör listesi: ' + e.message); return; }
  const prevFolder = PCloud.conf.folderId;
  if (prevFolder === undefined) PCloud.setFolder(folder);
  let fid, meta; const content = 'kira-defteri test ' + new Date().toISOString() + ' çğıöşü';
  try { fid = await PCloud.ensurePath(PCloud.DATA_DIR); line(true, `Klasör oluşturma: ${PCloud.DATA_DIR}`); } catch (e) { line(false, 'Klasör oluşturma: ' + e.message); return; }
  try { meta = await PCloud.upload(fid, '_test.txt', new Blob([content], { type: 'text/plain' })); line(true, `Yükleme: _test.txt (fileid ${meta.fileid})`); } catch (e) { line(false, 'Yükleme: ' + e.message); return; }
  let anyOk = false;
  for (const [n, fn] of Object.entries(PCloud.readMethods)) {
    try { const t = await fn(meta.fileid); const ok = t === content; anyOk = anyOk || ok; line(ok, `Okuma (${n}): ${ok ? 'içerik doğru' : 'beklenmeyen içerik: ' + t.slice(0, 80)}`); }
    catch (e) { line(false, `Okuma (${n}): ${e.message}`); }
  }
  line(anyOk, anyOk ? 'SONUÇ: okuma çalışıyor, eşitleme kullanılabilir.' : 'SONUÇ: hiçbir okuma yöntemi çalışmadı → Cloudflare Worker gerekecek.');
  try { await PCloud.remove(meta.fileid); line(true, 'Test dosyası silindi'); } catch (e) { line(false, 'Silme: ' + e.message); }
  if (prevFolder === undefined) { const c = PCloud.conf; delete c.folderId; delete c.folderName; PCloud.conf = c; }
  line(null, 'Test bitti. Bu sonuçları kopyalayıp Claude\'a gönderebilirsin.');
}

function propForm(init = {}) {
  const isEdit = !!init.id;
  const p = { name: '', country: 'TR', currency: 'TRY', folder: '', ...init };
  const code0 = Countries.normalize(p.country) || 'TR';
  const icon0 = HomeIcons.legacy(p.icon);
  const used = isEdit && (D.tx.some((t) => t.propertyId === p.id) || D.taxes.some((t) => t.propertyId === p.id));
  openModal(`<div class="spread"><h3>${isEdit ? 'Mülkü düzenle' : 'Yeni mülk'}</h3><button class="link" id="pClose">Kapat</button></div>
    <label class="fld"><span>Ad (Excel dosya adında kullanılır)</span><input class="inp" id="pName" value="${esc(p.name)}" placeholder="Örn. Buca" maxlength="40"></label>
    <fieldset class="icon-pick"><legend>Kart simgesi</legend>${HomeIcons.choices.map(({ id, label }) =>
      `<label title="${esc(label)}"><input type="radio" name="pIcon" value="${id}" ${id === icon0 ? 'checked' : ''}><span>${HomeIcons.svg(id)}</span></label>`).join('')}</fieldset>
    <label class="fld"><span>Mülk türü</span><select class="sel" id="pUse">${Object.entries(USES).map(([k, v]) => `<option value="${k}" ${k === useOf(p) ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <p class="muted small" id="pUseHint" style="margin-top:-6px"></p>
    <div class="fields2"><label class="fld"><span>Ülke</span><select class="sel" id="pCountry">${Countries.codes.map((c) =>
      `<option value="${c}" ${c === code0 ? 'selected' : ''}>${c} · ${esc(Countries.label(c))}</option>`).join('')}</select></label>
    <label class="fld"><span>Para birimi</span><select class="sel" id="pCur" ${used ? 'disabled' : ''}>${Object.keys(CURS).map((c) =>
      `<option value="${c}" ${c === p.currency ? 'selected' : ''}>${CURS[c].label}</option>`).join('')}</select></label></div>
    ${used ? '<p class="muted small" style="margin-top:-4px">Bu evin kayıtları olduğu için para birimi kilitli (eski kayıtların tutarları bozulmasın).</p>' : ''}
    <label class="fld"><span>pCloud klasörü (Gayrimenkul altındaki yol)</span><input class="inp" id="pFolder" value="${esc(p.folder)}" placeholder="${esc(Countries.get(code0).folder)}/Şehir/KİRALAMA" autocapitalize="off"></label>
    <p class="muted small">Belgeler: <code class="path">[klasör]/[yıl]/${DOC_EXPENSE_DIR}/[ay]</code>. Klasörü değiştirirsen yeni belgeler yeni yola gider; eski belgeler yerinde kalır.</p>
    <div class="row" style="justify-content:space-between">${isEdit ? '<button class="btn danger" id="pDel">Sil</button>' : '<span></span>'}<button class="btn primary" id="pSave">Kaydet</button></div>`, (el) => {
    $('#pClose', el).onclick = closeModal;
    const updPlaceholder = () => { $('#pFolder', el).placeholder = `${Countries.get($('#pCountry', el).value).folder}/${$('#pName', el).value.trim() || 'Şehir'}/KİRALAMA`; };
    $('#pName', el).oninput = updPlaceholder;
    $('#pCountry', el).onchange = (e) => { if (!used) $('#pCur', el).value = Countries.get(e.target.value).currency; updPlaceholder(); };
    updPlaceholder();
    const useHint = () => { $('#pUseHint', el).textContent = { rental: 'Vergi raporlarına girer; kira hatırlatmaları çalışır.', own: 'Vergi raporlarına girmez; sadece gider ve hatırlatma takibi.', land: 'Vergi raporlarına girmez; emlak vergisi gibi giderler takip edilir.' }[$('#pUse', el).value]; };
    $('#pUse', el).onchange = useHint; useHint();
    $('#pSave', el).onclick = async () => {
      const name = $('#pName', el).value.trim().replace(/\s+/g, ' ');
      if (!name) return toast('Ad gerekli');
      if (/[\\/:*?"<>|]/.test(name)) return toast('Ad şu karakterleri içeremez: \\ / : * ? " < > |');
      if (D.props.some((x) => x.id !== p.id && x.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'))) return toast('Bu adda bir mülk zaten var');
      const country = $('#pCountry', el).value;
      const folderRaw = $('#pFolder', el).value.trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/^\/+|\/+$/g, '');
      if (folderRaw.split('/').some((part) => part === '.' || part === '..')) return toast('Klasör yolunda . veya .. kullanılamaz');
      const folder = folderRaw || `${Countries.get(country).folder}/${name}/KİRALAMA`;
      const icon = $('input[name="pIcon"]:checked', el)?.value || 'house';
      await save('props', { ...p, id: p.id || uid(), name, use: $('#pUse', el).value, country, currency: used ? p.currency : $('#pCur', el).value, folder, icon, order: p.order ?? D.props.length });
      closeModal(); toast('Kaydedildi'); render();
    };
    if (isEdit) $('#pDel', el).onclick = async () => {
      if (used) return toast('Bu mülkün kayıtları var; önce onları sil.');
      const recs = D.recurring.filter((r) => r.propertyId === p.id);
      if (!(await confirmBox(`${p.name} silinsin mi?${recs.length ? ` (${recs.length} tekrarlayan kalem de silinir)` : ''}`))) return;
      for (const r of recs) await softDelete('recurring', { ...r });
      await softDelete('props', { ...p }); if (S.propId === p.id) S.propId = null; render();
    };
  });
}

/** Eski kayıtları yeni yapıya taşı: ülke adları → US/TR/AU, emoji ikonlar → SVG anahtarları */
async function migrateData() {
  let n = 0;
  for (const p of await DB.all('props')) {
    const code = Countries.normalize(p.country);
    const icon = p.icon === undefined ? undefined : HomeIcons.legacy(p.icon);
    if ((code && code !== p.country) || (icon !== undefined && icon !== p.icon)) {
      await DB.put('props', { ...p, country: code || p.country, ...(icon !== undefined ? { icon } : {}), updatedAt: Date.now() });
      n++;
    }
  }
  if (n) await loadAll();
  return n;
}

// ---------------- Yedek / içe aktarma (senkronizasyonun da temeli) ----------------
async function exportJSON() {
  const data = { app: 'kira-defteri', version: 1, exportedAt: new Date().toISOString() };
  for (const s of ['props', 'recurring', 'tx', 'reminders']) data[s] = await DB.all(s);
  data.docs = (await DB.all('docs')).map(({ blob, ...m }) => m);
  await deliver(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }), `Mülk Defteri Yedek ${todayISO()}.json`);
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
      await DB.put(storeName, rec); n++;
    }
  }
  return n;
}
async function importJSON(file) {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'kira-defteri') throw new Error('Bu dosya Mülk Defteri yedeği değil');
    let n = 0;
    for (const s of ['props', 'recurring', 'tx', 'reminders']) n += await mergeRecords(s, data[s]);
    n += await mergeRecords('docs', (data.docs || []).filter((d) => d && ['cloud', 'done'].includes(d.status)));
    await loadAll(); await migrateData(); toast(`${n} kayıt içe aktarıldı${D.invalid?.length ? ` · ${D.invalid.length} kaydın tarihi geçersiz, gösterilmiyor` : ''}`, D.invalid?.length ? 6000 : 2600); S.view = 'ozet'; render(); Sync.schedule();
  } catch (e) { toast('İçe aktarılamadı: ' + e.message, 4000); }
}

// ---------------- Hatırlatmalar ----------------
const addDays = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const REPEATS = { none: 'Tek sefer', monthly: 'Her ay', yearly: 'Her yıl' };

/** Bir hatırlatmanın [from, to] aralığındaki tekrar tarihleri */
function occurrences(c, from, to) {
  const out = []; const [cy, cm, cd] = c.date.split('-').map(Number);
  if (c.repeat === 'monthly') {
    let [y, m] = (from > c.date ? from : c.date).split('-').map(Number);
    while (ymKey(y, m) <= to.slice(0, 7)) { const d = `${ymKey(y, m)}-${pad(Math.min(cd, lastDay(y, m)))}`; if (d >= c.date && d >= from && d <= to) out.push(d); m++; if (m > 12) { m = 1; y++; } }
  } else if (c.repeat === 'yearly') {
    for (let y = Math.max(cy, Number(from.slice(0, 4))); y <= Number(to.slice(0, 4)); y++) { const d = `${y}-${pad(cm)}-${pad(Math.min(cd, lastDay(y, cm)))}`; if (d >= c.date && d >= from && d <= to) out.push(d); }
  } else if (c.date >= from && c.date <= to) out.push(c.date);
  return out;
}
const offsetsOf = (c) => { const o = Array.isArray(c.offsets) ? c.offsets.filter((n) => Number.isInteger(n) && n >= 0 && n <= 730) : []; return o.length ? [...new Set(o)].sort((a, b) => b - a) : [0]; };

/** Önümüzdeki günlerin hatırlatmaları: [{id, tarih, metin, custom?}] — tutar içermez */
function computeReminders(today = todayISO(), days = 60) {
  const end = addDays(today, days); const out = [];
  const months = [];
  let [y, m] = addDays(today, -40).split('-').map(Number);
  while (ymKey(y, m) <= end.slice(0, 7)) { months.push([y, m]); m++; if (m > 12) { m = 1; y++; } }
  for (const r of D.recurring) {
    if (r.active === false) continue;
    const p = propById(r.propertyId); if (!p) continue;
    const income = r.type === 'in';
    if (income && !isRental(p)) continue;
    for (const [yy, mm] of months) {
      const k = ymKey(yy, mm);
      if ((r.start && k < r.start) || (r.end && k > r.end) || (r.skips || []).includes(k)) continue;
      if (D.tx.some((t) => t.recurringId === r.id && t.recurPeriod === k)) continue;
      const due = `${k}-${pad(Math.min(r.day || 1, lastDay(yy, mm)))}`;
      const tarih = income ? addDays(due, 3) : due;
      if (tarih < today || tarih > end) continue;
      const rent = income && r.category === 'Kira';
      const metin = income
        ? (rent ? L(`${p.name}: kira yatmadı (vadesi ${fmtDate(due)})`, `${p.name}: rent not received (due ${fmtDate(due)})`)
          : L(`${p.name}: ${r.desc} yatmadı (vadesi ${fmtDate(due)})`, `${p.name}: ${r.desc} not received (due ${fmtDate(due)})`))
        : L(`${p.name}: ${r.desc} bugün ödenecek${r.end === k ? ' (son taksit)' : ''}`, `${p.name}: ${r.desc} due today${r.end === k ? ' (final instalment)' : ''}`);
      out.push({ id: `${r.type}:${r.id}:${k}`, tarih, metin });
    }
  }
  for (const c of D.reminders) {
    if (c.active === false || !/^\d{4}-\d{2}-\d{2}$/.test(c.date || '')) continue;
    const p = c.propertyId ? propById(c.propertyId) : null;
    const pre = p ? p.name + ': ' : '';
    const offs = offsetsOf(c);
    for (const d of occurrences(c, today, addDays(end, Math.max(...offs)))) {
      for (const n of offs) {
        const tarih = addDays(d, -n);
        if (tarih < today || tarih > end) continue;
        const metin = n === 0 ? L(`${pre}${c.title} — bugün`, `${pre}${c.title} — today`)
          : L(`${pre}${c.title} — ${n} gün kaldı (${fmtDate(d)})`, `${pre}${c.title} — in ${n} days (${fmtDate(d)})`);
        out.push({ id: `c:${c.id}:${d}:${n}`, tarih, metin, custom: c.id });
      }
    }
  }
  return out.sort((a, b) => a.tarih.localeCompare(b.tarih) || a.metin.localeCompare(b.metin, 'tr'));
}

const reminderRow = (x) => `<div class="due${x.custom ? ' clickable' : ''}" ${x.custom ? `data-rem="${esc(x.custom)}"` : ''}>
  <div><div class="t" data-no-i18n>${esc(x.metin)}</div><div class="s">${fmtDate(x.tarih)}${x.tarih === todayISO() ? ` · <span>bugün</span>` : ''}</div></div>${x.custom ? '<span class="muted">›</span>' : ''}</div>`;

/** Özet'teki kısa liste: önümüzdeki 14 gün, en fazla 5 */
function remindersCardHTML() {
  const list = computeReminders(todayISO(), 14);
  return `<div class="card">${list.length ? list.slice(0, 5).map(reminderRow).join('') : '<div class="empty" style="padding:10px">Önümüzdeki 14 günde hatırlatma yok</div>'}
    ${list.length > 5 ? `<p class="small muted" style="margin:6px 0 0"><span>ve</span> ${list.length - 5} <span>tane daha</span></p>` : ''}</div>`;
}

function viewHatirlat() {
  const list = computeReminders(todayISO(), 60);
  const next = (c) => occurrences(c, todayISO(), addDays(todayISO(), 800))[0] || null;
  const mine = [...D.reminders].sort((a, b) => (next(a) || '9999').localeCompare(next(b) || '9999'));
  const g = GoogleRem.configured();
  $('#view').innerHTML = `<div class="record-heading"><h2>Hatırlatmalar</h2><button class="btn primary" id="remNew">Hatırlatma ekle</button></div>
    ${g ? '' : `<div class="alert"><span>E-posta için Google bağlantısı kurulmadı.</span> <button class="link" id="remToSettings">Ayarlar</button></div>`}
    <div class="section-title">Önümüzdeki 60 gün</div>
    <div class="card">${list.length ? list.map(reminderRow).join('') : '<div class="empty" style="padding:10px">Önümüzdeki 60 günde hatırlatma yok</div>'}</div>
    <div class="section-title">Hatırlatmalarım</div>
    <div class="card">${mine.length ? mine.map((c) => { const p = propById(c.propertyId); const n = next(c); return `<div class="due clickable" data-rem="${esc(c.id)}">
      <div><div class="t" data-no-i18n>${esc((p ? p.name + ': ' : '') + c.title)}</div>
      <div class="s"><span>${REPEATS[c.repeat] || REPEATS.none}</span> · ${n ? fmtDate(n) : '<span>geçmiş</span>'} · ${offsetsOf(c).join(', ')} <span>gün önce</span>${c.active === false ? ' · <span>pasif</span>' : ''}${p ? '' : ' · <span>kişisel</span>'}</div></div>
      <span class="muted">›</span></div>`; }).join('') : '<div class="empty" style="padding:10px">Henüz hatırlatma eklemedin</div>'}</div>
    <p class="muted small">Otomatik hatırlatmalar: kira vadeden 3 gün sonra (yatmadıysa), kredi ve diğer tekrarlayan giderler ödeme günü (ödenmediyse).</p>
    <button class="fab" id="fab" aria-label="Hatırlatma ekle">+</button>`;
  $('#remNew').onclick = $('#fab').onclick = () => reminderForm();
  $('#remToSettings') && ($('#remToSettings').onclick = () => { S.view = 'ayar'; render(); });
  $$('[data-rem]').forEach((x) => (x.onclick = () => reminderForm(D.reminders.find((r) => r.id === x.dataset.rem))));
}

function reminderForm(init = {}) {
  const isEdit = !!init.id;
  const r = { title: '', propertyId: '', date: todayISO(), repeat: 'none', offsets: [0], active: true, ...init };
  openModal(`<div class="spread"><h3>${isEdit ? 'Hatırlatmayı düzenle' : 'Yeni hatırlatma'}</h3><button class="link" id="mClose">Kapat</button></div>
    <label class="fld"><span>Ne hatırlatılsın?</span><input class="inp" id="mTitle" value="${esc(r.title)}" maxlength="100" placeholder="Örn. DASK yenileme, kontrat bitiyor, doktor randevusu"></label>
    <label class="fld"><span>Mülk</span><select class="sel" id="mProp"><option value="">Genel / kişisel</option>${propertyOptions(D.props, r.propertyId)}</select></label>
    <div class="fields2"><label class="fld"><span>Tarih</span><input class="inp" type="date" id="mDate" value="${esc(r.date)}"></label>
    <label class="fld"><span>Tekrar</span><select class="sel" id="mRepeat">${Object.entries(REPEATS).map(([k, v]) => `<option value="${k}" ${k === r.repeat ? 'selected' : ''}>${v}</option>`).join('')}</select></label></div>
    <label class="fld"><span>Kaç gün önce hatırlatılsın? (virgülle birden fazla)</span><input class="inp" id="mOffsets" inputmode="numeric" value="${esc(offsetsOf(r).join(', '))}" placeholder="30, 7, 0"></label>
    <p class="muted small" style="margin-top:-6px">0 = o gün. Örnek: 30, 7, 0 → bir ay önce, bir hafta önce ve o gün.</p>
    <label class="checks"><label><input type="checkbox" id="mActive" ${r.active !== false ? 'checked' : ''}> Aktif</label></label>
    <p class="muted small">E-postada sadece bu metin ve mülk adı yazar; tutar gönderilmez.</p>
    <div class="row" style="justify-content:space-between">${isEdit ? '<button class="btn danger" id="mDel">Sil</button>' : '<span></span>'}<button class="btn primary" id="mSave">Kaydet</button></div>`, (el) => {
    $('#mClose', el).onclick = closeModal;
    $('#mSave', el).onclick = async () => {
      const title = $('#mTitle', el).value.trim().replace(/\s+/g, ' ');
      const date = $('#mDate', el).value;
      if (!title) return toast('Ne hatırlatılacağını yaz');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return toast('Geçerli bir tarih seç');
      const raw = $('#mOffsets', el).value.trim();
      const parts = raw ? raw.split(/[\s,;]+/).filter(Boolean) : ['0'];
      if (parts.some((x) => !/^\d{1,3}$/.test(x) || Number(x) > 730)) return toast('Gün sayıları 0 ile 730 arasında olmalı');
      const offsets = [...new Set(parts.map(Number))].sort((a, b) => b - a);
      await save('reminders', { ...r, id: r.id || uid(), title, date, propertyId: $('#mProp', el).value || null, repeat: $('#mRepeat', el).value, offsets, active: $('#mActive', el).checked });
      closeModal(); toast('Hatırlatma kaydedildi'); render();
    };
    if (isEdit) $('#mDel', el).onclick = async () => { if (await confirmBox('Hatırlatma silinsin mi?')) { await softDelete('reminders', { ...r }); render(); } };
  });
}

/** Google Apps Script'e hatırlatma listesini gönderir (cihaz başına ayar) */
const GoogleRem = {
  timer: null, busy: false,
  get conf() { return store('googleRem') || {}; },
  set conf(v) { store('googleRem', v); },
  configured() { const c = this.conf; return !!(c.url && c.key); },
  viaSync() { return PCloud.connected() && PCloud.conf.folderId !== undefined; },
  /** pCloud bağlıysa eşitleme bittikten sonra gönderilir (bayat veri gitmesin); değilse kısa gecikmeyle */
  schedule() {
    if (!this.configured() || this.viaSync()) return;
    clearTimeout(this.timer); this.timer = setTimeout(() => this.push(false).catch(console.warn), 3000);
  },
  validUrl(v) {
    try { const u = new URL(v); return u.protocol === 'https:' && u.hostname === 'script.google.com' && /^\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(u.pathname) && !u.search && !u.hash; } catch { return false; }
  },
  async post(body) {
    const c = this.conf;
    const opts = { method: 'POST', body: JSON.stringify({ anahtar: c.key, cihaz: who(), dil: window.I18N ? I18N.lang : 'tr', ...body }), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow', referrerPolicy: 'no-referrer', cache: 'no-store' };
    try {
      const r = await fetch(c.url, opts);
      const j = await r.json();
      if (!j.ok) throw new Error(j.hata === 'yetkisiz' ? 'Anahtar yanlış (Script özelliklerindeki KIRA_ANAHTAR ile aynı olmalı)' : (j.hata || 'Google kabul etmedi'));
      return { verified: true, ...j };
    } catch (e) {
      if (!(e instanceof TypeError)) throw e;
      await fetch(c.url, { ...opts, mode: 'no-cors' }); // yanıt okunamıyor ama istek gider
      return { verified: false };
    }
  },
  async push(force) {
    if (!this.configured() || this.busy) return;
    const list = computeReminders().map(({ id, tarih, metin }) => ({ id, tarih, metin }));
    const hash = strHash(I18N.lang + JSON.stringify(list));
    const c = this.conf;
    if (!force && c.lastHash === hash && Date.now() - (c.lastAt || 0) < 12 * 3600e3) return;
    this.busy = true;
    try {
      const r = await this.post({ hatirlatmalar: list });
      this.conf = { ...this.conf, lastHash: hash, lastAt: Date.now(), lastCount: list.length, lastError: null, verified: r.verified };
      if (force) toast(`${list.length} hatırlatma Google'a gönderildi${r.verified ? '' : ' (yanıt doğrulanamadı)'}`);
    } catch (e) {
      this.conf = { ...this.conf, lastError: e.message + ' · ' + new Date().toLocaleString(I18N.locale()) };
      if (force) toast('Google: ' + e.message, 6000);
    } finally {
      this.busy = false;
      const card = $('#grCard'); if (card && !card.contains(document.activeElement)) { card.innerHTML = googleCardHTML(); bindGoogleCard(); }
    }
  },
};

function googleCardHTML() {
  const c = GoogleRem.conf;
  return `<p class="small" style="margin-top:0">Hatırlatmalar her sabah 09:00'da (Adelaide) e-postayla gelir. Google'a sadece kısa metin ve tarih gider, tutar gitmez.</p>
    <label class="fld"><span>Apps Script web uygulaması adresi</span><input class="inp" id="grUrl" value="${esc(c.url || '')}" placeholder="https://script.google.com/macros/s/…/exec" autocapitalize="off" autocorrect="off"></label>
    <label class="fld"><span>Gizli anahtar (KIRA_ANAHTAR)</span><input class="inp" id="grKey" type="password" value="${esc(c.key || '')}" autocapitalize="off" autocorrect="off" autocomplete="off"></label>
    <div class="row"><button class="btn" id="grSave">Kaydet</button><button class="btn" id="grTest" ${GoogleRem.configured() ? '' : 'disabled'}>Test e-postası</button><button class="btn" id="grPush" ${GoogleRem.configured() ? '' : 'disabled'}>Listeyi şimdi gönder</button></div>
    ${c.lastAt ? `<p class="small muted" style="margin:8px 0 0">Son gönderim: ${new Date(c.lastAt).toLocaleString(I18N.locale())} · ${c.lastCount} hatırlatma${c.verified === false ? ' · yanıt doğrulanamadı' : ''}</p>` : ''}
    ${c.lastError ? `<p class="small late" style="margin:6px 0 0">Son hata: ${esc(c.lastError)}</p>` : ''}`;
}
function bindGoogleCard() {
  const el = $('#grCard'); if (!el) return;
  $('#grSave', el).onclick = () => {
    const url = $('#grUrl', el).value.trim(); const key = $('#grKey', el).value.trim();
    if (!url && !key) { GoogleRem.conf = {}; toast('Google hatırlatmaları kapatıldı'); el.innerHTML = googleCardHTML(); bindGoogleCard(); return; }
    if (!GoogleRem.validUrl(url)) return toast('Adres https://script.google.com/macros/s/…/exec biçiminde olmalı');
    if (!/^[A-Za-z0-9_-]{16,200}$/.test(key)) return toast('Anahtar geçersiz görünüyor (anahtarOlustur ile üretileni yapıştır)');
    GoogleRem.conf = { ...GoogleRem.conf, url, key, lastHash: null };
    toast('Kaydedildi'); el.innerHTML = googleCardHTML(); bindGoogleCard();
  };
  $('#grTest', el).onclick = async (e) => {
    e.currentTarget.disabled = true;
    try { const r = await GoogleRem.post({ test: true }); toast(r.verified ? 'Test e-postası gönderildi, gelen kutunu kontrol et' : 'İstek gönderildi; e-posta gelirse bağlantı tamam'); }
    catch (err) { toast('Google: ' + err.message, 6000); }
    finally { e.currentTarget && (e.currentTarget.disabled = false); }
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
    const data = await Sync.snapshot(); data.exportedAt = new Date().toISOString();
    await PCloud.upload(folder, `${date} Veri.json`, new Blob([JSON.stringify(data)], { type: 'application/json' }));
    const now = new Date(); const y = now.getFullYear();
    const periods = [{ kind: 'cal', year: y }, { kind: 'fy', year: now.getMonth() + 1 >= 7 ? y + 1 : y }];
    const files = [];
    for (const period of periods) {
      const label = periodLabel(period);
      for (const p of D.props) {
        const o = houseBook(p, period);
        files.push({ name: `${label}/${o.filename}`, data: new Uint8Array(await o.wb.toBlob().arrayBuffer()) });
      }
      const sm = summaryBook(period);
      files.push({ name: `${label}/${sm.filename}`, data: new Uint8Array(await sm.wb.toBlob().arrayBuffer()) });
    }
    await PCloud.upload(folder, `${date} Excel.zip`, MiniXLSX.zip(files));
    // Eski yedekleri temizle (son 8 tarih kalır)
    const list = (await PCloud.call('listfolder', { folderid: folder })).metadata.contents || [];
    const re = /^(\d{4}-\d{2}-\d{2}) (Veri\.json|Excel\.zip)$/;
    const dates = [...new Set(list.filter((f) => !f.isfolder && re.test(f.name)).map((f) => f.name.slice(0, 10)))].sort().reverse();
    const keep = new Set(dates.slice(0, BACKUP_KEEP));
    for (const f of list) { const m = !f.isfolder && re.exec(f.name); if (m && !keep.has(m[1])) await PCloud.remove(f.fileid); }
    const c = PCloud.conf; c.lastBackup = Date.now(); c.lastBackupError = null; PCloud.conf = c;
    if (force) toast(`Yedek alındı: ${date}`);
    return true;
  } catch (e) {
    const c = PCloud.conf; c.lastBackupError = e.message + ' · ' + new Date().toLocaleString(I18N.locale()); PCloud.conf = c;
    if (force) toast('Yedek alınamadı: ' + e.message, 6000);
    return false;
  }
}

// ---------------- pCloud eşitleme ----------------
const Sync = {
  busy: false, timer: null, error: null, pending: false,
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
    const t = PCloud.conf.lastSync; return t ? '☁︎ ' + new Date(t).toLocaleTimeString(I18N.locale(), { hour: '2-digit', minute: '2-digit' }) : '☁︎ eşitle';
  },
  async snapshot() {
    const data = { app: 'kira-defteri', version: 1 };
    for (const s of ['props', 'recurring', 'tx', 'reminders']) data[s] = (await DB.all(s)).sort((a, b) => a.id.localeCompare(b.id));
    data.docs = (await DB.all('docs')).map(({ blob, ...m }) => m).sort((a, b) => a.id.localeCompare(b.id));
    return data;
  },
  /** Silinen/taşınan belgelerin pCloud kopyası. Dosya artık uygulama klasöründe değilse (ör. Crypto'ya taşındıysa) dokunulmaz. */
  async cloudOps() {
    let n = 0;
    for (const d of (await DB.all('docs')).filter((x) => x.cloudOp && x.cloudFileId)) {
      try {
        let parent = null;
        try { parent = (await PCloud.call('stat', { fileid: d.cloudFileId })).metadata?.parentfolderid; }
        catch (e) { if (!(e.code === 2009 || e.code === 2002)) throw e; } // dosya yok: zaten silinmiş/taşınmış
        const expected = parent === null ? null : await PCloud.ensurePath(d.cloudOp === 'move' ? (d.cloudFromPath || d.path) : d.path);
        if (parent !== null && parent === expected) {
          if (d.cloudOp === 'delete') await PCloud.remove(d.cloudFileId);
          else await PCloud.call('renamefile', { fileid: d.cloudFileId, tofolderid: await PCloud.ensurePath(d.path) });
          n++;
        } else if (d.cloudOp === 'move') { d.status = d.blob ? 'pending' : d.status; }
        delete d.cloudOp; delete d.cloudFromPath; d.updatedAt = Date.now();
        await DB.put('docs', d);
      } catch (e) { (this.docErrors ||= []).push(`${d.filename} (${e.message})`); }
    }
    if (n) await loadAll();
    return n;
  },
  async uploadDocs() {
    let n = 0; const failed = [];
    for (const m of D.docs.filter((d) => d.status === 'pending' && d.hasBlob)) {
      const d = await DB.get('docs', m.id); if (!d || !d.blob) continue;
      let bytes;
      try { bytes = await d.blob.arrayBuffer(); }
      catch (e) { // cihazdaki kopya bozulmuş: belge kurtarılamaz, yeniden eklenmeli
        d.status = 'error'; d.error = 'Cihazdaki dosya okunamadı, belgeyi yeniden ekle'; d.blob = null; d.updatedAt = Date.now(); await DB.put('docs', d);
        failed.push(d.filename); continue;
      }
      try {
        const folder = await PCloud.ensurePath(d.path);
        const metadata = await PCloud.upload(folder, d.filename, new Blob([bytes], { type: d.mime || 'application/octet-stream' }));
        if (!metadata?.fileid) throw new Error('pCloud belgeyi doğrulamadı.');
        d.cloudFileId = metadata.fileid;
        d.blob = null; d.status = 'cloud'; d.error = null; d.updatedAt = Date.now(); await DB.put('docs', d); n++;
      } catch (e) { failed.push(`${d.filename} (${e.message})`); } // tekrar denenecek
    }
    if (n || failed.length) await loadAll();
    this.docErrors = failed;
    return n;
  },
  async run(manual) {
    if (this.busy || !PCloud.connected() || PCloud.conf.folderId === undefined) return;
    const selectedPeriod = { ...S.period };
    this.busy = true; this.pending = false; this.error = null; clearTimeout(this.timer); refreshStatus();
    let step = 'Klasör'; let changed = false;
    try {
      const vid = await PCloud.ensurePath(PCloud.DATA_DIR);
      step = 'Belge yükleme';
      let merged = 0;
      let committed = false;
      const docs = await this.uploadDocs();
      if (docs || (this.docErrors || []).length) changed = true;
      step = 'Belge silme/taşıma';
      if (await this.cloudOps()) changed = true;
      for (let attempt = 0; attempt < 3; attempt++) {
        step = 'Veri dosyasını bulma';
        const before = await PCloud.findFile(vid, PCloud.DATA_FILE);
        if (before) {
          step = 'Veri dosyasını okuma (köprü)';
          let remote;
          try { remote = JSON.parse(await PCloud.readText(before.fileid)); } catch (e) { if (e instanceof SyntaxError) throw new Error('Uzak veri dosyası bozuk (JSON okunamadı)'); throw e; }
          if (!remote || remote.app !== 'kira-defteri' || !['props', 'recurring', 'tx', 'docs', 'reminders'].every((k) => remote[k] === undefined || Array.isArray(remote[k]))) throw new Error('Uzak veri dosyası tanınmadı');
          for (const s of ['props', 'recurring', 'tx', 'docs', 'reminders']) merged += await mergeRecords(s, remote[s]);
          if (merged) { await loadAll(); await migrateData(); changed = true; }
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
        const meta = await PCloud.upload(vid, PCloud.DATA_FILE, new Blob([local], { type: 'application/json' }));
        const c = PCloud.conf; c.lastHash = meta.hash; c.lastLocal = strHash(local); PCloud.conf = c;
        committed = true;
        break;
      }
      if (!committed) throw new Error('Başka bir cihaz veri dosyasını değiştirdi. Yeniden eşitle.');
      step = 'Excel arşivi';
      const workbooks = manual ? await syncWorkbooks(selectedPeriod) : 0;
      await weeklyBackup(false); // hata eşitlemeyi durdurmaz, kartta gösterilir
      const c = PCloud.conf; c.lastSync = Date.now(); c.lastError = null; PCloud.conf = c;
      const de = this.docErrors || [];
      if (manual || merged || docs || de.length) toast(`${de.length ? 'Eşitleme tamamlanamadı' : 'Eşitlendi'}${merged ? ` · ${merged} değişiklik geldi` : ''}${docs ? ` · ${docs} belge yüklendi` : ''}${workbooks ? ` · ${workbooks} Excel güncellendi` : ''}${de.length ? ` · ${de.length} belge yüklenemedi` : ''}`, de.length ? 5000 : 3000);
    } catch (e) {
      const msg = `${step}: ${e.message}`;
      this.error = new Error(msg); console.warn(e);
      const c = PCloud.conf; c.lastError = msg + ' · ' + new Date().toLocaleString(I18N.locale()); PCloud.conf = c;
      if (manual) toast('Eşitlenemedi — ' + msg, 7000);
      changed = true;
    } finally {
      this.busy = false;
      refreshStatus(changed || manual);
      if (this.pending) this.schedule();
      if (!this.error) GoogleRem.push(false).catch(console.warn);
    }
  },
};
function strHash(str) { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16) + ':' + str.length; }
function refreshStatus(rerender = false) {
  const b = $('#syncNow');
  if (b) {
    b.disabled = Sync.busy;
    b.textContent = Sync.busy ? 'Eşitleniyor…' : 'Eşitle';
    b.title = Sync.statusText();
  }
  if (Sync.busy || !$('#modal').classList.contains('hidden')) return;
  if (S.view === 'ayar') { const c = $('#pcCard'); if (c && !c.contains(document.activeElement)) { c.innerHTML = pcloudCardHTML(); bindPcloudCard(); } }
  else if (rerender && D.props.length) render();
}

// ---------------- Başlat ----------------
let fillingRates = false;
async function fillMissingRates() {
  if (fillingRates) return;
  fillingRates = true;
  let changed = false;
  const today = todayISO();
  const lookups = new Map();
  try {
    for (const entry of [...D.tx, ...D.taxes]) {
      if (entry.monthOnly || !entry.date || entry.date > today || entry.rate != null && entry.rate !== '') continue;
      const key = `${entry.currency}:${entry.date}`;
      if (!lookups.has(key)) lookups.set(key, await Rates.get(entry.currency, entry.date));
      const result = lookups.get(key);
      if (!result || (entry.date === today && result.rateDate !== today)) continue;
      const updated = await new Promise((resolve, reject) => {
        const transaction = DB.db.transaction('tx', 'readwrite');
        const target = transaction.objectStore('tx');
        const request = target.get(entry.id);
        let written = false;
        request.onsuccess = () => {
          const current = request.result;
          if (!current || current.deleted || current.monthOnly || current.date !== entry.date ||
              current.currency !== entry.currency || current.rate != null && current.rate !== '') return;
          target.put({ ...current, rate: result.rate, rateSource: result.source, rateDate: result.rateDate, updatedAt: Date.now() });
          written = true;
        };
        transaction.oncomplete = () => resolve(written);
        transaction.onabort = () => reject(transaction.error);
      });
      changed ||= updated;
    }
  } finally {
    fillingRates = false;
    if (changed) {
      await loadAll();
      Sync.schedule();
      if ($('#modal').classList.contains('hidden')) render();
    }
  }
}

async function syncAndFillRates() {
  await Sync.run(false);
  await fillMissingRates();
}

async function init() {
  let justConnected = false;
  try { justConnected = PCloud.handleRedirect(); } catch (e) { setTimeout(() => toast(e.message, 5000), 500); }
  await DB.open();
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch {}
  await loadAll();
  const migrated = await migrateData();
  if (migrated) setTimeout(() => toast(`${migrated} mülk yeni ülke kodlarına (US/TR/AU) taşındı`, 4000), 600);
  if (D.invalid?.length) setTimeout(() => toast(`${D.invalid.length} kaydın tarihi geçersiz; listede gösterilmiyor (yedekte duruyor).`, 6000), 1200);
  buildPeriodSelect();
  $('#syncNow').onclick = () => {
    if (PCloud.connected() && PCloud.conf.folderId !== undefined) Sync.run(true);
    else { S.view = 'ayar'; render(); }
  };
  $$('.tabbar button').forEach((b) => (b.onclick = () => { S.view = b.dataset.view; render(); }));
  render();
  if (justConnected) {
    try {
      const u = await PCloud.userinfo(); const c = PCloud.conf; c.email = u.email; PCloud.conf = c;
      const f = await PCloud.findAppFolder(); if (f) PCloud.setFolder(f);
      toast(f ? `Bağlandı: ${u.email}` : `Bağlandı: ${u.email} — klasörü seç`, 4000);
    } catch (e) { toast('Bağlantı hatası: ' + e.message, 5000); }
    S.view = 'ayar'; render();
  }
  const refresh = () => syncAndFillRates().then(() => { if (!GoogleRem.viaSync()) return GoogleRem.push(false); }).catch(console.warn);
  refresh();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
  window.addEventListener('online', refresh);
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
let lastErrorToast = 0;
function reportError(err) {
  console.error(err);
  const now = Date.now(); if (now - lastErrorToast < 4000) return; lastErrorToast = now;
  const msg = (err && (err.message || err.reason?.message || String(err.reason || err))) || 'Bilinmeyen hata';
  try { toast('Beklenmeyen hata: ' + String(msg).slice(0, 140), 6000); } catch {}
}
window.addEventListener('error', (e) => reportError(e.error || e.message));
window.addEventListener('unhandledrejection', (e) => reportError(e.reason));
init().catch((e) => { document.body.innerHTML = `<p style="padding:20px">Uygulama başlatılamadı: ${esc(e.message)}</p>`; });
