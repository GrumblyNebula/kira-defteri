/* Kira Defteri — çekirdek uygulama + pCloud eşitleme.
   Veri cihazda IndexedDB'de durur. Her kayıtta updatedAt + deleted alanı var:
   senkronizasyonda "yenisi kazanır" birleştirmesi için. */
'use strict';

const APP_VERSION = '0.4.1';
const CURS = { TRY: { label: 'TL', sym: '₺' }, USD: { label: 'USD', sym: '$' }, AUD: { label: 'AUD', sym: 'A$' } };
const CATS = {
  in: ['Kira', 'Diğer'],
  out: ['Kredi', 'Aidat/HOA', 'Yönetim Ücreti', 'Emlak Vergisi', 'Sigorta', 'Muhasebe', 'Tamir/Bakım', 'Diğer'],
};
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
const fmtNum = (n) => (n === null || n === undefined || n === '' || isNaN(n) ? '–' : Number(n).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fmtMoney = (n, cur) => `${fmtNum(n)} ${CURS[cur]?.sym || cur}`;
const fmtDate = (iso) => (iso ? iso.split('-').reverse().join('.') : '');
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
  stores: ['props', 'recurring', 'tx', 'docs', 'rates', 'meta'],
  open() {
    return new Promise((res, rej) => {
      const rq = indexedDB.open('kiraDefteri', 1);
      rq.onupgradeneeded = () => { for (const s of this.stores) if (!rq.result.objectStoreNames.contains(s)) rq.result.createObjectStore(s, { keyPath: 'id' }); };
      rq.onsuccess = () => { this.db = rq.result; res(); };
      rq.onerror = () => rej(rq.error);
    });
  },
  tx(store, mode = 'readonly') { return this.db.transaction(store, mode).objectStore(store); },
  all(store) { return new Promise((res, rej) => { const r = this.tx(store).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
  get(store, id) { return new Promise((res, rej) => { const r = this.tx(store).get(id); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
  put(store, obj) { return new Promise((res, rej) => { const r = this.tx(store, 'readwrite').put(obj); r.onsuccess = () => res(obj); r.onerror = () => rej(r.error); }); },
  insertAll(store, records) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(store, 'readwrite');
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || new Error('Kayıtlar eklenemedi.'));
      for (const record of records) tx.objectStore(store).add(record);
    });
  },
  clear(store) { return new Promise((res, rej) => { const r = this.tx(store, 'readwrite').clear(); r.onsuccess = () => res(); r.onerror = () => rej(r.error); }); },
};
// Kayıt kaydet (zaman damgasıyla)
async function save(storeName, obj) { obj.updatedAt = Date.now(); await DB.put(storeName, obj); await loadAll(); if (storeName !== 'rates') Sync.schedule(); return obj; }
const who = () => store('who') || (PCloud.conf.email ? PCloud.conf.email.split('@')[0] : 'Ben');
async function softDelete(storeName, obj) { obj.deleted = true; return save(storeName, obj); }

// Bellekteki kopya
const D = { props: [], recurring: [], tx: [], taxes: [], docs: [] };
async function loadAll() {
  for (const s of ['props', 'recurring', 'tx']) D[s] = (await DB.all(s)).filter((x) => !x.deleted);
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
    const q = date > today ? 'latest' : date;
    const cacheId = 'd:' + q + (q === 'latest' ? ':' + today : '');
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
    await DB.put('rates', rec);
    return rec;
  },
  /** {rate, source, rateDate} ya da null (çevrimdışı) */
  async get(currency, date) {
    if (currency === 'AUD') return { rate: 1, source: '-', rateDate: date };
    try {
      const d = await this.forDay(date);
      return { rate: Number(d[currency].toFixed(6)), source: `${d.source} ${fmtDate(d.date)}`, rateDate: d.date };
    } catch (e) { console.warn(e); return null; }
  },
};

// ---------------- Dönem ----------------
const S = {
  view: 'ozet',
  period: store('period') || { kind: 'cal', year: new Date().getFullYear() },
  propId: null,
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
  $$('.tabbar button').forEach((b) => {
    const active = b.dataset.view === S.view;
    b.classList.toggle('active', active);
    if (active) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  const v = $('#view');
  if (!D.props.length && S.view !== 'ayar') { v.innerHTML = viewWelcome(); bindWelcome(); return; }
  ({ ozet: viewOzet, kayit: viewKayit, tekrar: viewTekrar, excel: viewExcel, ayar: viewAyar, ortak: viewOrtak, vergi: viewVergi })[S.view]();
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
  const cards = D.props.map((p) => {
    const s = sums(txInPeriod(p.id));
    const net = s.in - s.out;
    return `<div class="card item" data-prop="${p.id}">
      <div><div class="t">${esc(p.name)} <span class="tag">${esc(p.country)}</span></div>
      <div class="s">Gelir ${fmtMoney(s.in, p.currency)} · Gider ${fmtMoney(s.out, p.currency)}</div></div>
      <div style="text-align:right"><div class="t ${net >= 0 ? 'pos' : 'neg'}">${fmtMoney(net, p.currency)}</div>
      <div class="s">${fmtMoney(s.inA - s.outA, 'AUD')}</div></div></div>`;
  }).join('');
  const all = sums(txInPeriod(null));
  $('#view').innerHTML = `
    <div class="spread"><h2>${esc(periodLabel(S.period))} ${S.period.kind === 'fy' ? '<span class="tag">AU mali yılı</span>' : ''}</h2>
      <button class="link small" id="syncNow">${Sync.statusText()}</button></div>
    <div class="stats">
      <div class="card stat"><div class="lbl">Gelir (AUD)</div><div class="val pos">${fmtNum(all.inA)}</div></div>
      <div class="card stat"><div class="lbl">Gider (AUD)</div><div class="val neg">${fmtNum(all.outA)}</div></div>
      <div class="card stat"><div class="lbl">Net (AUD)</div><div class="val">${fmtNum(all.inA - all.outA)}</div></div>
    </div>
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
    <div class="section-title">Mülkler</div>
    <div class="list">${cards}</div>
    <p class="credit">Designed by Ersin PEKDOGAN · v${APP_VERSION}</p>`;
  $('#syncNow').onclick = () => (PCloud.connected() ? Sync.run(true) : ((S.view = 'ayar'), render()));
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
  const months = periodMonths(S.period);
  if (S.monthIdx === null) S.monthIdx = curMonthIdx();
  const mo = months[S.monthIdx]; const p = propById(S.propId);
  const k = ymKey(mo.y, mo.m);
  const list = D.tx.filter((t) => t.propertyId === p.id && t.date.startsWith(k))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.ek || 'zz').localeCompare(b.ek || 'zz'));
  const table = (type) => {
    const rows = list.filter((t) => t.type === type);
    const s = sums(rows);
    return `<div class="card sec-${type}"><h3>${type === 'in' ? 'GELİR' : 'GİDER'}</h3>
      ${rows.length ? `<table class="ledger"><tbody>${rows.map((t) => `
        <tr class="clickable" data-tx="${t.id}">
          <td><div>${esc(t.desc)}${t.ek ? `<span class="tag">${esc(t.ek)}</span>` : ''}${t.sharedId ? '<span class="tag">ortak</span>' : ''}</div>
          <div class="small muted">${t.monthOnly ? esc(t.date.slice(0, 7)) + ' · gün belirsiz' : fmtDate(t.date)} · ${esc(t.category || '')}${t.createdBy ? ' · ' + esc(t.createdBy) : ''}</div></td>
          <td class="num">${t.amount === null ? '<span class="tag warn">tutar yok</span>' : fmtMoney(t.amount, p.currency)}
          <div class="small muted">${t.rate ? fmtMoney(t.amount * t.rate, 'AUD') : 'kur yok'}</div></td></tr>`).join('')}
        <tr class="total"><td>TOPLAM</td><td class="num">${fmtMoney(s[type], p.currency)}<div class="small muted">${fmtMoney(s[type + 'A'], 'AUD')}</div></td></tr>
      </tbody></table>` : '<div class="empty" style="padding:10px">Kayıt yok</div>'}</div>`;
  };
  $('#view').innerHTML = `
    <div class="chips" id="propChips">${D.props.map((x) => `<button class="chip ${x.id === p.id ? 'active' : ''}" data-p="${x.id}">${esc(x.name)}</button>`).join('')}</div>
    <div class="chips" id="monthChips" style="margin-top:6px">${months.map((m, i) => `<button class="chip ${i === S.monthIdx ? 'active' : ''}" data-m="${i}">${m.name.slice(0, 3)} ${String(m.y).slice(2)}</button>`).join('')}</div>
    <div class="spread"><h2 style="margin-top:12px">${esc(mo.name)} ${mo.y} - ${esc(p.name)}</h2><button class="btn" id="recordDocument">Belge ekle</button></div>
    <div class="grid two">${table('in')}${table('out')}</div>
    <button class="fab" id="fab" aria-label="Kayıt ekle">+</button>`;
  $$('[data-p]').forEach((b) => (b.onclick = () => { S.propId = b.dataset.p; render(); }));
  $$('[data-m]').forEach((b) => (b.onclick = () => { S.monthIdx = +b.dataset.m; render(); }));
  const act = $('#monthChips .active'); act && act.scrollIntoView({ inline: 'center', block: 'nearest' });
  $$('[data-tx]').forEach((r) => (r.onclick = () => txForm(D.tx.find((t) => t.id === r.dataset.tx))));
  $('#recordDocument').onclick = () => propertyDocumentForm(todayISO().startsWith(k) ? todayISO() : `${k}-01`);
  $('#fab').onclick = () => {
    const t = todayISO();
    const date = t.startsWith(k) ? t : `${k}-01`;
    txForm({ type: 'out', propertyId: p.id, date });
  };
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
  const p0 = propById(t.propertyId) || D.props[0];
  const existingDoc = isEdit ? D.docs.find((d) => d.txId === t.id) : null;
  const descs = [...new Set(D.tx.filter((x) => x.type === t.type).map((x) => x.desc))].slice(0, 80);
  openModal(`
    <div class="spread"><h3>${esc(opts.title || (isEdit ? 'Kaydı düzenle' : 'Yeni kayıt'))}</h3><button class="link" id="fClose">Kapat</button></div>
    <div class="seg" id="fType">
      <button data-t="in" class="${t.type === 'in' ? 'on-in' : ''}">Gelir</button>
      <button data-t="out" class="${t.type === 'out' ? 'on-out' : ''}">Gider</button>
    </div>
    <label class="fld"><span>Mülk</span><select class="sel" id="fProp" ${isEdit && t.sharedId ? 'disabled' : ''}>
      ${D.props.map((p) => `<option value="${p.id}" ${p.id === p0.id ? 'selected' : ''}>${esc(p.name)} (${CURS[p.currency].label})</option>`).join('')}</select></label>
    <div class="fields2">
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
    <div id="fShareBox" ${t.type === 'out' && !isEdit ? '' : 'hidden'}>
      <label class="checks"><label><input type="checkbox" id="fShared"> Ortak gider (birden fazla eve bölüştür)</label></label>
      <div id="fShareOpts" hidden><div class="checks" id="fShareProps"></div><div class="split-preview" id="fSplit"></div></div>
    </div>
    ${t.sharedId ? `<div class="alert">Ortak giderin bu eve düşen payı (toplam ${fmtNum(t.sharedTotal)}).</div>` : ''}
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
      sel.innerHTML = CATS[type].map((c) => `<option ${c === t.category ? 'selected' : ''}>${c}</option>`).join('');
      if (!t.category) sel.value = type === 'in' ? 'Kira' : 'Diğer';
    };
    const curProp = () => propById($('#fProp', el).value);
    const updLabels = () => {
      const p = curProp(); const c = CURS[p.currency].label;
      $('#fAmtLbl', el).textContent = `Meblağ (${c})`;
      $('#fRateLbl', el).textContent = `Kur ${c}→AUD`;
    };
    let rateSource = t.rateSource || '', rateDate = t.rateDate || '';
    const loadRate = async (force) => {
      if (!force && $('#fRate', el).value) return;
      const p = curProp(); const d = $('#fDate', el).value; if (!d) return;
      $('#fRateInfo', el).textContent = 'Kur alınıyor…';
      const r = await Rates.get(p.currency, d);
      if (r) { $('#fRate', el).value = r.rate; rateSource = r.source; rateDate = r.rateDate; $('#fRateInfo', el).textContent = 'Kaynak: ' + r.source; }
      else { $('#fRateInfo', el).textContent = 'Kur alınamadı (çevrimdışı?). Elle girebilir ya da boş bırakıp sonra tamamlayabilirsin.'; }
    };
    const shareUpd = () => {
      const p = curProp();
      const same = D.props.filter((x) => x.currency === p.currency);
      const box = $('#fShareProps', el);
      if (box.dataset.cur !== p.currency) {
        box.dataset.cur = p.currency;
        box.innerHTML = same.map((x) => `<label><input type="checkbox" value="${x.id}" checked> ${esc(x.name)}</label>`).join('');
        $$('input', box).forEach((i) => (i.onchange = shareUpd));
      }
      const chosen = $$('input:checked', box).map((i) => propById(i.value));
      const amt = parseAmount($('#fAmt', el).value);
      if (chosen.length && amt) {
        const parts = splitAmount(amt, chosen.length);
        $('#fSplit', el).textContent = chosen.map((x, i) => `${x.name}: ${fmtNum(parts[i])}`).join(' · ');
      } else $('#fSplit', el).textContent = 'Tutarı ve evleri seç.';
    };
    fillCats(); updLabels();
    $$('#fType button', el).forEach((b) => (b.onclick = () => {
      type = b.dataset.t; t.category = '';
      $$('#fType button', el).forEach((x) => (x.className = x.dataset.t === type ? (type === 'in' ? 'on-in' : 'on-out') : ''));
      fillCats(); $('#fShareBox', el).hidden = type !== 'out' || isEdit;
    }));
    $('#fProp', el).onchange = () => { updLabels(); $('#fRate', el).value = ''; loadRate(true); if (!$('#fShareOpts', el).hidden) shareUpd(); };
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
      const sharedOn = $('#fShared', el) && $('#fShared', el).checked && !isEdit && type === 'out';
      if (sharedOn) {
        const chosen = $$('#fShareProps input:checked', el).map((i) => propById(i.value));
        if (chosen.length < 2) return toast('Ortak gider için en az 2 ev seç');
        if (!amount) return toast('Ortak gider için tutar gerekli');
        const parts = splitAmount(amount, chosen.length); const sharedId = uid();
        const sharedEk = file ? `OG-${sharedId.slice(0, 8)}` : null;
        const records = [];
        for (let i = 0; i < chosen.length; i++) {
          const rec = { ...base, id: uid(), propertyId: chosen[i].id, currency: chosen[i].currency, amount: parts[i], sharedId, sharedTotal: amount, sharedDesc: desc, desc: `${desc} – ortak gider (${chosen.length} ev)` };
          if (sharedEk) rec.ek = sharedEk;
          records.push({ ...rec, updatedAt: Date.now() });
        }
        await DB.insertAll('tx', records);
        if (file) await attachDoc(records[0], chosen[0], file, document);
        await loadAll();
        Sync.schedule();
        closeModal(); toast(`Ortak gider ${chosen.length} eve bölündü`); render(); return;
      }
      const rec = { ...t, ...base, id: t.id || uid(), propertyId: p.id, currency: p.currency,
        monthOnly: !!t.monthOnly && date === t.date && !$('#fExact', el)?.checked };
      // ay veya mülk değiştiyse Ek numarası yeniden
      if (rec.ek && isEdit && (init.propertyId !== rec.propertyId || init.date.slice(0, 7) !== date.slice(0, 7))) rec.ek = nextEk(rec.propertyId, date.slice(0, 7), rec.id);
      if (file && !rec.ek) rec.ek = nextEk(rec.propertyId, date.slice(0, 7), rec.id);
      await save('tx', rec);
      if (file) { if (existingDoc) await softDelete('docs', await DB.get('docs', existingDoc.id)); await attachDoc(rec, p, file, document); }
      else if (existingDoc && isEdit) await updateDocPath(existingDoc.id, rec, p);
      closeModal(); toast(isEdit ? 'Güncellendi' : 'Kaydedildi'); render();
    };
    if (isEdit) $('#fDel', el).onclick = async () => {
      const group = t.sharedId ? D.tx.filter((x) => x.sharedId === t.sharedId) : [t];
      const msg = group.length > 1 ? `Bu ortak gider ${group.length} evde kayıtlı. Hepsi silinsin mi?` : 'Bu kayıt silinsin mi?';
      if (!(await confirmBox(msg))) return;
      for (const g of group) {
        await softDelete('tx', { ...g });
        for (const d of D.docs.filter((x) => x.txId === g.id)) await softDelete('docs', await DB.get('docs', d.id));
      }
      toast('Silindi'); render();
    };
  });
}

function splitAmount(total, n) {
  const base = Math.floor((total / n) * 100) / 100;
  const parts = Array(n).fill(base);
  parts[n - 1] = r2(total - base * (n - 1));
  return parts;
}

/** iPhone'da input'tan gelen File, IndexedDB'de bir süre sonra okunamaz hale gelebiliyor → baytları hemen kopyala */
async function fileToBlob(file) { return new Blob([await file.arrayBuffer()], { type: file.type || 'application/octet-stream' }); }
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
async function updateDocPath(docId, tx, p) {
  const d = await DB.get('docs', docId); if (!d) return;
  if (!d.blob || d.sharedId) return;
  const ext = d.filename.split('.').pop();
  const path = docPath(p, tx.date), filename = `${tx.ek}_${safeName(tx.sharedDesc || tx.desc)}.${ext}`;
  if (d.path !== path || d.filename !== filename) { d.path = path; d.filename = filename; d.status = 'pending'; await save('docs', d); }
}

// ---------------- TEKRARLAYAN ----------------
function viewTekrar() {
  const groups = D.props.map((p) => {
    const rs = D.recurring.filter((r) => r.propertyId === p.id);
    return `<div class="card"><h3>${esc(p.name)}</h3>${rs.length ? rs.map((r) => {
      const rem = remainingInstallments(r);
      return `<div class="item due" data-r="${r.id}">
        <div><div class="t">${esc(r.desc)} ${r.active === false ? '<span class="tag">pasif</span>' : ''}<span class="tag ${r.type}">${r.type === 'in' ? 'gelir' : 'gider'}</span></div>
        <div class="s">Her ayın ${r.day}'i · ${r.start ? 'başlangıç ' + r.start : ''}${r.end ? ' · son ' + r.end + (rem !== null ? ` (${rem} kaldı)` : '') : ''}</div></div>
        <div class="t">${fmtMoney(r.amount, p.currency)}</div></div>`;
    }).join('') : '<div class="muted small">Tekrarlayan kayıt yok</div>'}</div>`;
  }).join('');
  $('#view').innerHTML = `<h2>Tekrarlayan kayıtlar</h2>
    <p class="muted small" style="margin-top:-6px">Kira, aidat/HOA ve kredi gibi her ay tekrar edenler. Her ay Özet ekranında "bekleyen" olarak çıkar; sen "Yattı/Ödendi" dersin.</p>
    <div class="list">${groups}</div><button class="fab" id="fab" aria-label="Ekle">+</button>`;
  $$('[data-r]').forEach((x) => (x.onclick = () => recForm(D.recurring.find((r) => r.id === x.dataset.r))));
  $('#fab').onclick = () => recForm({});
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
    const fill = () => { $('#rCat', el).innerHTML = CATS[type].map((c) => `<option ${c === r.category ? 'selected' : ''}>${c}</option>`).join(''); };
    fill();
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
      <p class="muted small">${esc(first.date)}</p><div class="list">${allocations}</div></article>`;
  }).join('');
  $('#view').innerHTML = `<div class="spread"><h2>Ortak giderler</h2><div class="row"><button class="btn" id="sharedExport">Excel indir</button><button class="btn primary" id="sharedNew">Ortak gider ekle</button></div></div>
    <div class="grid two">${cards || '<p class="muted">Bu dönemde ortak gider yok.</p>'}</div>`;
  $('#sharedNew').onclick = () => {
    txForm({ type: 'out', propertyId: S.propId, date: todayISO() }, { title: 'Ortak gider ekle' });
    const checkbox = $('#fShared');
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change'));
  };
  $('#sharedExport').onclick = async () => {
    const { wb, filename } = KiraExport.sharedWorkbook(D.props, D.tx, S.period);
    await deliver(wb.toBlob(), filename);
  };
}

function propertyOptions(properties = D.props, selected) {
  return properties.map((p) => `<option value="${esc(p.id)}" ${selected === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
}

function viewVergi() {
  const jurisdiction = S.taxCountry || 'AU';
  const profile = RentalTax.profiles[jurisdiction];
  const eligible = D.props.filter((p) => profile.countries.includes(p.country));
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
    <div class="card grid">
      <div class="fields2">
        <label class="fld"><span>Ülke</span><select class="sel" id="taxCountry">${Object.entries(RentalTax.profiles).map(([code, item]) => `<option value="${code}" ${code === jurisdiction ? 'selected' : ''}>${item.label}</option>`).join('')}</select></label>
        <label class="fld"><span>${profile.kind === 'fy' ? 'Mali yılın bitiş yılı' : 'Takvim yılı'}</span><input class="inp" id="taxYear" type="number" min="1900" max="2200" value="${year}"></label>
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
  $('#taxCountry').onchange = (event) => {
    S.taxCountry = event.target.value; S.taxHomes = null; S.taxYear = null; render();
  };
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

function propertyDocumentForm(defaultDate = todayISO()) {
  openModal(`<h3>Belge ekle</h3>
    <label class="fld"><span>Ev</span><select class="sel" id="docHome">${propertyOptions(D.props, S.propId)}</select></label>
    <div class="fields2">
      <label class="fld"><span>Belge türü</span><select class="sel" id="docKind"><option value="expense">Masraf belgesi</option><option value="contract">Kontrat veya kiracı belgesi</option></select></label>
      <label class="fld"><span>Belge tarihi</span><input class="inp" id="docDate" type="date" value="${esc(defaultDate)}"></label>
    </div>
    <label class="fld"><span>Dosya</span><input class="inp" type="file" id="docFile" accept="image/*,application/pdf,.heic"></label>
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
        const file = $('#docFile', el).files[0];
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
            } catch (error) { toast(error.message); }
          };
        });
      } catch (error) { $('#importStatus', el).textContent = error.message; }
      finally { button.disabled = false; }
    };
  });
}

function viewExcel() {
  const pending = D.docs.filter((d) => d.status === 'pending' && d.hasBlob);
  const inCloud = D.docs.filter((d) => d.status === 'cloud');
  const broken = D.docs.filter((d) => d.status === 'error');
  const lbl = periodLabel(S.period);
  const pc = PCloud.connected() && PCloud.conf.folderId !== undefined;
  $('#view').innerHTML = `<h2>Excel · ${esc(lbl)}</h2>
    <p class="muted small" style="margin-top:-6px">Dönemi üstteki seçiciden değiştir: takvim yılı (Oca–Ara) ya da AU mali yılı (Tem–Haz).</p>
    <div class="card"><div class="list">
      ${D.props.map((p) => `<div class="item"><div class="t">${esc(lbl)} - ${esc(p.name)} Gelir Gider.xlsx</div><button class="btn" data-x="${p.id}">İndir</button></div>`).join('')}
      <div class="item"><div class="t">${esc(lbl)} - ÖZET Tüm Mülkler.xlsx</div><button class="btn" id="xSum">İndir</button></div>
    </div>
    ${pc ? '<button class="btn primary block" id="xCloud" style="margin-top:12px">Hepsini pCloud\'a kaydet (klasör yapısıyla)</button>' : ''}
    <button class="btn ${pc ? '' : 'primary'} block" id="xAll" style="margin-top:12px">Hepsini tek zip olarak indir (klasör yapısıyla)</button>
    <p class="muted small">Zip içindeki klasörler Crypto'daki yapının aynısı: açıp Gayrimenkul klasörüne sürükleyebilirsin.</p></div>
    <div class="section-title">Eski defter</div>
    <div class="card"><button class="btn" id="legacyImport">Excel içe aktar</button></div>
    <div class="section-title">Belgeler</div>
    <div class="card">
      <p style="margin-top:0">${pending.length ? `<b>${pending.length}</b> belge bu cihazda bekliyor${pc ? ' (eşitlemede pCloud\'a yüklenecek)' : ''}.` : 'Bu cihazda bekleyen belge yok.'}
      ${broken.length ? `<br><span class="small late">${broken.length} belge cihazda bozulmuş, yeniden eklenmeli: ${broken.map((d) => esc(d.filename)).join(', ')}</span> <button class="link small" id="dBrokenClear">listeden kaldır</button>` : ''}
      ${inCloud.length ? `<br><span class="small muted">${inCloud.length} belge pCloud'daki Kira Defteri klasörüne yüklendi; ara ara Crypto'ya taşımayı unutma.</span>` : ''}</p>
      ${pending.slice(0, 30).map((d) => `<div class="small"><code class="path">${esc(d.path)}/${esc(d.filename)}</code></div>`).join('')}
      <div class="row" style="margin-top:10px">
        <button class="btn" id="dZip" ${pending.length ? '' : 'disabled'}>Belgeleri zip indir</button>
        ${pc ? `<button class="btn" id="dUp" ${pending.length ? '' : 'disabled'}>Şimdi yükle</button>` : `<button class="btn" id="dDone" ${pending.length ? '' : 'disabled'}>Taşıdım, işaretle</button>`}
        <button class="btn primary" id="dContract">Belge ekle</button>
      </div>
      <p class="muted small">${pc ? 'Yüklenen belgeler cihazdan silinir (yer ve güvenlik için).' : 'pCloud bağlanınca belgeler otomatik olarak paylaşılan klasöre gider.'}</p>
    </div>`;
  $$('[data-x]').forEach((b) => (b.onclick = async () => {
    const p = propById(b.dataset.x);
    const o = KiraExport.houseWorkbook(p, S.period, D.tx.filter((t) => t.propertyId === p.id));
    await deliver(o.wb.toBlob(), o.filename);
  }));
  $('#xSum').onclick = async () => { const o = KiraExport.summaryWorkbook(D.props, D.tx, S.period); await deliver(o.wb.toBlob(), o.filename); };
  $('#xAll').onclick = exportAllZip;
  $('#dZip').onclick = docsZip;
  $('#dUp') && ($('#dUp').onclick = () => Sync.run(true));
  $('#dBrokenClear') && ($('#dBrokenClear').onclick = async () => {
    for (const m of D.docs.filter((d) => d.status === 'error')) await softDelete('docs', await DB.get('docs', m.id));
    render();
  });
  $('#xCloud') && ($('#xCloud').onclick = exportAllCloud);
  $('#dDone') && ($('#dDone').onclick = async () => {
    if (!(await confirmBox('Bekleyen belgeler "taşındı" olarak işaretlensin mi? (Cihazdan silinmez)'))) return;
    for (const m of D.docs.filter((d) => d.status === 'pending')) { const d = await DB.get('docs', m.id); d.status = 'done'; d.blob = null; await save('docs', d); }
    render();
  });
  $('#dContract').onclick = () => propertyDocumentForm();
  $('#legacyImport').onclick = legacyImportForm;
}
async function exportAllZip() {
  const files = []; const lbl = periodLabel(S.period);
  const add = async (name, blob) => files.push({ name, data: new Uint8Array(await blob.arrayBuffer()) });
  for (const p of D.props) {
    const o = KiraExport.houseWorkbook(p, S.period, D.tx.filter((t) => t.propertyId === p.id));
    const dir = S.period.kind === 'cal' ? `${p.folder}/${S.period.year}` : `AU Mali Yıl ${lbl}`;
    await add(`${dir}/${o.filename}`, o.wb.toBlob());
  }
  const s = KiraExport.summaryWorkbook(D.props, D.tx, S.period);
  await add(S.period.kind === 'cal' ? s.filename : `AU Mali Yıl ${lbl}/${s.filename}`, s.wb.toBlob());
  if (KiraExport.sharedGroups(D.tx, S.period).length) {
    const shared = KiraExport.sharedWorkbook(D.props, D.tx, S.period);
    await add(`Ortak Giderler/${lbl}/${shared.filename}`, shared.wb.toBlob());
  }
  await deliver(MiniXLSX.zip(files), `Kira Defteri ${lbl} Excel.zip`);
}
async function exportAllCloud() {
  const btn = $('#xCloud'); btn.disabled = true; btn.textContent = 'Yükleniyor…';
  try {
    const lbl = periodLabel(S.period); let n = 0;
    for (const p of D.props) {
      const o = KiraExport.houseWorkbook(p, S.period, D.tx.filter((t) => t.propertyId === p.id));
      const dir = S.period.kind === 'cal' ? `${p.folder}/${S.period.year}` : `AU Mali Yıl ${lbl}`;
      await PCloud.upload(await PCloud.ensurePath(dir), o.filename, o.wb.toBlob()); n++;
    }
    const s = KiraExport.summaryWorkbook(D.props, D.tx, S.period);
    await PCloud.upload(await PCloud.ensurePath(S.period.kind === 'cal' ? 'Özet' : `AU Mali Yıl ${lbl}`), s.filename, s.wb.toBlob()); n++;
    if (KiraExport.sharedGroups(D.tx, S.period).length) {
      const shared = KiraExport.sharedWorkbook(D.props, D.tx, S.period);
      await PCloud.upload(await PCloud.ensurePath(`Ortak Giderler/${lbl}`), shared.filename, shared.wb.toBlob());
      n++;
    }
    toast(`${n} Excel dosyası pCloud'a kaydedildi`);
  } catch (e) { toast('Yüklenemedi: ' + e.message, 5000); }
  btn.disabled = false; btn.textContent = "Hepsini pCloud'a kaydet (klasör yapısıyla)";
}
async function docsZip() {
  const files = [];
  for (const m of D.docs.filter((d) => d.status === 'pending')) {
    const d = await DB.get('docs', m.id);
    if (d && d.blob) files.push({ name: `${d.path}/${d.filename}`, data: new Uint8Array(await d.blob.arrayBuffer()) });
  }
  await deliver(MiniXLSX.zip(files), `Kira Defteri Belgeler ${todayISO()}.zip`);
}
function contractUpload(file) {
  if (!file) return;
  openModal(`<h3>Kontrat / kiracı belgesi</h3>
    <label class="fld"><span>Mülk</span><select class="sel" id="cProp">${D.props.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>
    <label class="fld"><span>Yıl</span><input class="inp" id="cYear" type="number" value="${new Date().getFullYear()}"></label>
    <label class="fld"><span>Dosya adı</span><input class="inp" id="cName" value="${esc(file.name)}"></label>
    <div class="row" style="justify-content:flex-end"><button class="btn" id="cNo">Vazgeç</button><button class="btn primary" id="cOk">Ekle</button></div>`, (el) => {
    $('#cNo', el).onclick = closeModal;
    $('#cOk', el).onclick = async () => {
      const p = propById($('#cProp', el).value);
      await save('docs', { id: uid(), txId: null, propertyId: p.id, kind: 'contract', path: docPath(p, `${$('#cYear', el).value}-01-01`, 'contract'), filename: safeName($('#cName', el).value), mime: file.type, size: file.size, blob: await fileToBlob(file), status: 'pending', createdAt: Date.now() });
      closeModal(); toast('Belge eklendi'); render();
    };
  });
}

// ---------------- AYARLAR ----------------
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
    </div>
    <div class="section-title">Mülkler</div>
    <div class="card"><div class="list">${D.props.map((p) => `<div class="item" data-ep="${p.id}">
      <div><div class="t">${esc(p.name)} <span class="tag">${esc(p.country)} · ${CURS[p.currency].label}</span></div><div class="s"><code class="path">${esc(p.folder)}</code></div></div><span class="muted">›</span></div>`).join('') || '<div class="muted">Henüz mülk yok</div>'}</div>
      <button class="btn block" id="aAdd" style="margin-top:12px">Mülk ekle</button></div>
    <div class="section-title">Köprü ve kurlar</div>
    <div class="card"><p style="margin-top:0" class="small">Köprü (Cloudflare Worker), pCloud'dan dosya okumak için gerekli. Kurlar şu an Avrupa Merkez Bankası'ndan; köprüye kur desteği eklenince RBA ve TCMB'den gelecek.</p>
      <label class="fld"><span>Köprü adresi</span><input class="inp" id="aRateEp" value="${esc(store('workerUrl') || '')}" placeholder="https://kira-defteri-kopru.xxx.workers.dev" autocapitalize="off" autocorrect="off"></label>
      <div class="row"><button class="btn" id="aRateSave">Kaydet ve dene</button><button class="btn" id="aRateTest">Bugünün kurunu test et</button></div>
      <div class="ratebox" id="aRateOut" style="margin-top:8px"></div></div>
    <div class="section-title">Yedek</div>
    <div class="card"><div class="grid">
      <button class="btn block" id="aExp">Yedeği indir (JSON, belgeler hariç)</button>
      <label class="btn block" style="text-align:center">Yedek / kurulum dosyası içe aktar<input type="file" id="aImp" accept="application/json,.json" hidden></label>
    </div><p class="muted small">İçe aktarma birleştirir: aynı kayıt varsa yeni olan kazanır.</p></div>
    <div class="section-title">pCloud</div>
    <div class="card" id="pcCard">${pcloudCardHTML()}</div>
    <p class="credit">Kira Defteri v${APP_VERSION} · Designed by Ersin PEKDOGAN</p>`;
  $('#aTheme').value = Appearance.preference;
  $('#aTheme').onchange = (event) => Appearance.set(event.target.value);
  bindPcloudCard();
  $$('[data-ep]').forEach((x) => (x.onclick = () => propForm(propById(x.dataset.ep))));
  $('#aAdd').onclick = () => propForm();
  $('#aRateSave').onclick = async () => {
    const v = $('#aRateEp').value.trim().replace(/\/+$/, ''); store('workerUrl', v || null);
    const o = $('#aRateOut'); if (!v) { o.textContent = 'Köprü adresi silindi.'; return; }
    o.textContent = 'Köprü deneniyor…';
    try { const j = await (await fetch(v + '/ping')).json(); o.textContent = j.ok ? '✓ Köprü çalışıyor. Şimdi pCloud > Bağlantı testini çalıştır.' : '✗ Beklenmeyen yanıt'; }
    catch (e) { o.textContent = '✗ Köprüye ulaşılamadı: ' + e.message; }
  };
  $('#aRateTest').onclick = async () => {
    const o = $('#aRateOut'); o.textContent = 'Alınıyor…';
    const [u, t] = await Promise.all([Rates.get('USD', todayISO()), Rates.get('TRY', todayISO())]);
    o.textContent = u && t ? `1 USD = ${u.rate} AUD · 1 TL = ${t.rate} AUD · ${u.source}` : 'Kur alınamadı (internet bağlantısını kontrol et).';
  };
  $('#aExp').onclick = exportJSON;
  $('#aImp').onchange = (e) => importJSON(e.target.files[0]);
}

function pcloudCardHTML() {
  const c = PCloud.conf;
  if (!c.token) return `<p class="small" style="margin-top:0">Bağlı değil. Uygulama için açtığın <b>sahte pCloud hesabıyla</b> giriş yap (ana hesabınla değil).</p>
    <button class="btn primary block" id="pcLogin">pCloud ile bağlan</button>
    <p class="muted small">Veriler şu an sadece bu cihazda. Bağlanınca diğer cihazlarla eşitlenir.</p>`;
  return `<div class="kv">
      <span class="k">Hesap</span><span>${esc(c.email || '…')}</span>
      <span class="k">Sunucu</span><span>${esc(c.host)}</span>
      <span class="k">Klasör</span><span>${c.folderId !== undefined ? esc(c.folderName) + (c.folderName.toLocaleLowerCase('tr') !== 'kira defteri' ? ' <span class="tag warn">beklenen: Kira Defteri</span>' : '') : '<span class="late">seçilmedi</span>'}</span>
      <span class="k">Son eşitleme</span><span>${c.lastSync ? new Date(c.lastSync).toLocaleString('tr-TR') : '—'}</span>
      <span class="k">Köprü</span><span>${PCloud.bridge() ? '✓ girildi' : '<span class="late">girilmedi</span>'}</span>
      ${c.lastError ? `<span class="k">Son hata</span><span class="late small">${esc(c.lastError)}</span>` : ''}
      ${(Sync.docErrors || []).length ? `<span class="k">Belge hatası</span><span class="late small">${esc(Sync.docErrors.join(' · '))}</span>` : ''}
    </div>
    ${c.folderId === undefined ? `<label class="fld" style="margin-top:12px"><span>Paylaşılan klasörü seç</span><select class="sel" id="pcFolderSel"><option>Yükleniyor…</option></select></label>
      <button class="btn primary block" id="pcFolderOk">Bu klasörü kullan</button>` : ''}
    <label class="fld" style="margin-top:12px"><span>Kayıtlarda görünecek adın</span><input class="inp" id="pcWho" value="${esc(who())}"></label>
    <div class="grid two" style="margin-top:4px">
      <button class="btn" id="pcSync" ${c.folderId === undefined ? 'disabled' : ''}>Şimdi eşitle</button>
      <button class="btn" id="pcTest">Bağlantı testini çalıştır</button>
    </div>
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
  $('#pcOut', el).onclick = async () => { if (await confirmBox('pCloud bağlantısı kesilsin mi? (Cihazdaki veriler kalır)')) { PCloud.disconnect(); render(); } };
  const sel = $('#pcFolderSel', el);
  if (sel) {
    PCloud.rootFolders().then((fs) => {
      sel.innerHTML = fs.length ? fs.map((f) => `<option value="${f.folderid}">${esc(f.name)}${f.ismine === false ? ' (paylaşılan)' : ''}</option>`).join('') : '<option value="">Klasör yok — paylaşım davetini kabul ettin mi?</option>';
      const k = fs.find((f) => f.name.toLocaleLowerCase('tr') === 'kira defteri'); if (k) sel.value = k.folderid;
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
  line(null, `Kira Defteri v${APP_VERSION} · ${navigator.userAgent.includes('iPhone') ? 'iPhone' : navigator.platform}`);
  try { const u = await PCloud.userinfo(); line(true, `Giriş: ${u.email} · sunucu ${PCloud.conf.host}`); }
  catch (e) { line(false, 'Giriş: ' + e.message); return; }
  let folder;
  try {
    const fs = await PCloud.rootFolders();
    line(true, `Kök klasörler: ${fs.map((f) => f.name + (f.ismine === false ? '*' : '')).join(', ') || '(boş)'}`);
    folder = PCloud.conf.folderId !== undefined ? { folderid: PCloud.conf.folderId, name: PCloud.conf.folderName } : await PCloud.findAppFolder();
    if (!folder) { line(false, '"Kira Defteri" klasörü bulunamadı. Ana hesaptan paylaşıp sahte hesapta daveti kabul et.'); return; }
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
  openModal(`<div class="spread"><h3>${isEdit ? 'Mülkü düzenle' : 'Yeni mülk'}</h3><button class="link" id="pClose">Kapat</button></div>
    <label class="fld"><span>Ad (Excel dosya adında kullanılır)</span><input class="inp" id="pName" value="${esc(p.name)}" placeholder="Örn. Buca"></label>
    <div class="fields2"><label class="fld"><span>Ülke</span><select class="sel" id="pCountry">${['TR', 'ABD'].map((c) => `<option ${c === p.country ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
    <label class="fld"><span>Para birimi</span><select class="sel" id="pCur">${['TRY', 'USD'].map((c) => `<option value="${c}" ${c === p.currency ? 'selected' : ''}>${CURS[c].label}</option>`).join('')}</select></label></div>
    <label class="fld"><span>pCloud klasörü (Gayrimenkul altındaki yol)</span><input class="inp" id="pFolder" value="${esc(p.folder)}" placeholder="TR/İzmir/KİRALAMA"></label>
    <p class="muted small">Belgeler: <code class="path">[klasör]/[yıl]/${DOC_EXPENSE_DIR}/[ay]</code></p>
    <div class="row" style="justify-content:space-between">${isEdit ? '<button class="btn danger" id="pDel">Sil</button>' : '<span></span>'}<button class="btn primary" id="pSave">Kaydet</button></div>`, (el) => {
    $('#pClose', el).onclick = closeModal;
    $('#pCountry', el).onchange = (e) => { $('#pCur', el).value = e.target.value === 'ABD' ? 'USD' : 'TRY'; };
    $('#pSave', el).onclick = async () => {
      const name = $('#pName', el).value.trim(); if (!name) return toast('Ad gerekli');
      const folder = $('#pFolder', el).value.trim().replace(/^\/+|\/+$/g, '') || `${$('#pCountry', el).value}/${name}/KİRALAMA`;
      await save('props', { ...p, id: p.id || uid(), name, country: $('#pCountry', el).value, currency: $('#pCur', el).value, folder, order: p.order ?? D.props.length });
      closeModal(); toast('Kaydedildi'); render();
    };
    if (isEdit) $('#pDel', el).onclick = async () => {
      if (D.tx.some((t) => t.propertyId === p.id)) return toast('Bu mülkün kayıtları var; önce onları sil.');
      if (await confirmBox(`${p.name} silinsin mi?`)) { await softDelete('props', { ...p }); render(); }
    };
  });
}

// ---------------- Yedek / içe aktarma (senkronizasyonun da temeli) ----------------
async function exportJSON() {
  const data = { app: 'kira-defteri', version: 1, exportedAt: new Date().toISOString() };
  for (const s of ['props', 'recurring', 'tx']) data[s] = await DB.all(s);
  data.docs = (await DB.all('docs')).map(({ blob, ...m }) => m);
  await deliver(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }), `Kira Defteri Yedek ${todayISO()}.json`);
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
    if (data.app !== 'kira-defteri') throw new Error('Bu dosya Kira Defteri dosyası değil');
    let n = 0;
    for (const s of ['props', 'recurring', 'tx']) n += await mergeRecords(s, data[s]);
    n += await mergeRecords('docs', (data.docs || []).filter((d) => d.blob));
    await loadAll(); toast(`${n} kayıt içe aktarıldı`); S.view = 'ozet'; render();
  } catch (e) { toast('İçe aktarılamadı: ' + e.message, 4000); }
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
    const t = PCloud.conf.lastSync; return t ? '☁︎ ' + new Date(t).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }) : '☁︎ eşitle';
  },
  async snapshot() {
    const data = { app: 'kira-defteri', version: 1 };
    for (const s of ['props', 'recurring', 'tx']) data[s] = (await DB.all(s)).sort((a, b) => a.id.localeCompare(b.id));
    data.docs = (await DB.all('docs')).map(({ blob, ...m }) => m).sort((a, b) => a.id.localeCompare(b.id));
    return data;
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
    this.busy = true; this.pending = false; this.error = null; clearTimeout(this.timer); refreshStatus();
    let step = 'Klasör';
    try {
      const vid = await PCloud.ensurePath(PCloud.DATA_DIR);
      step = 'Belge yükleme';
      let merged = 0;
      let committed = false;
      const docs = await this.uploadDocs();
      for (let attempt = 0; attempt < 3; attempt++) {
        step = 'Veri dosyasını bulma';
        const before = await PCloud.findFile(vid, PCloud.DATA_FILE);
        if (before) {
          step = 'Veri dosyasını okuma (köprü)';
          const remote = JSON.parse(await PCloud.readText(before.fileid));
          if (remote.app !== 'kira-defteri') throw new Error('Uzak veri dosyası tanınmadı');
          for (const s of ['props', 'recurring', 'tx', 'docs']) merged += await mergeRecords(s, remote[s]);
          if (merged) await loadAll();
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
      const c = PCloud.conf; c.lastSync = Date.now(); c.lastError = null; PCloud.conf = c;
      const de = this.docErrors || [];
      if (manual || merged || docs || de.length) toast(`Eşitlendi${merged ? ` · ${merged} değişiklik geldi` : ''}${docs ? ` · ${docs} belge yüklendi` : ''}${de.length ? ` · ${de.length} belge yüklenemedi` : ''}`, de.length ? 5000 : 2600);
    } catch (e) {
      const msg = `${step}: ${e.message}`;
      this.error = new Error(msg); console.warn(e);
      const c = PCloud.conf; c.lastError = msg + ' · ' + new Date().toLocaleString('tr-TR'); PCloud.conf = c;
      if (manual) toast('Eşitlenemedi — ' + msg, 7000);
    } finally {
      this.busy = false;
      refreshStatus();
      if (this.pending) this.schedule();
    }
  },
};
function strHash(str) { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16) + ':' + str.length; }
function refreshStatus() {
  const b = $('#syncNow'); if (b) b.textContent = Sync.statusText();
  if (Sync.busy || !$('#modal').classList.contains('hidden')) return;
  if (S.view === 'ayar') { const c = $('#pcCard'); if (c && !c.contains(document.activeElement)) { c.innerHTML = pcloudCardHTML(); bindPcloudCard(); } }
  else if (D.props.length) render();
}

// ---------------- Başlat ----------------
async function init() {
  let justConnected = false;
  try { justConnected = PCloud.handleRedirect(); } catch (e) { setTimeout(() => toast(e.message, 5000), 500); }
  await DB.open();
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch {}
  await loadAll();
  buildPeriodSelect();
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
  Sync.run(false);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') Sync.run(false); });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
init().catch((e) => { document.body.innerHTML = `<p style="padding:20px">Uygulama başlatılamadı: ${esc(e.message)}</p>`; });
