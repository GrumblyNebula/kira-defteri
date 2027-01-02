/* Yatırım sekmesinin listesi ve ülke ekranları (v0.50.0): Varlıklarım · Kur · Enflasyon · Faiz.
   S.invTab: '' liste, 'varlik' (assets-view.js), 'evler', 'fx', 'infl', 'rate' · S.invC: açık ülke (ISO3) ya da 'XAU'
   Hangi ülke olursa olsun aynı ekran ve aynı yöntem; ayrıntılı kaynak kutusu olanlarda o kutular da açılır. */
'use strict';
const WV = {
  span: 'y5',
  /** Kur listesinin temel parası (bu cihazda hatırlanır) */
  get base() {
    const c = store('fxBase');
    return Object.values(WORLD).some(w => w.cur === c) ? c : 'USD';
  },
};
const INV_ITEMS = [
  ['varlik', 'Varlıklarım|My assets', 'Evler, nakit, hisse, kripto ve madenler; net varlık|Homes, cash, stocks, crypto and metals; net worth', 'M12 3v9h9A9 9 0 1 1 12 3Zm4 .9A9 9 0 0 1 20.1 8H16Z'],
  ['fx', 'Kur|Exchange rates', 'Para birimlerinin bugünkü hali, geçmişi ve tahmini|Currencies today, their past and the forecast', 'M4 8h13m0 0-4-4m4 4-4 4M20 16H7m0 0 4-4m-4 4 4 4'],
  ['infl', 'Enflasyon|Inflation', 'Fiyatların ülke ülke artışı ve beklenen gidişat|How prices rise in each country and what is expected', 'M4 19h16M5 15l4-4 3 3 7-7m0 0h-4m4 0v4'],
  ['rate', 'Faiz|Interest rates', 'Merkez bankası faizleri ve önümüzdeki yılların tahmini|Central bank rates and the forecast for the coming years', 'M6 18 18 6M8 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm8 8a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z'],
];
const invName = k => (k === 'evler' ? L('Gayrimenkul', 'Property') : mt(INV_ITEMS.find(x => x[0] === k)[1]));
/** Alt ekranların başlığı: geri + ad */
const invHeadHTML = (title, c = '') => `<div class="prop-head" id="invTab"><button class="back-btn" id="invBack">‹ <span>${L('Geri', 'Back')}</span></button></div><h2>${c ? `<span class="flag" aria-hidden="true">${c}</span> ` : ''}${esc(title)}</h2>`;
function bindInvHead() {
  $('#invBack').onclick = () => {
    if (history.state?.app && history.state.depth > 1) return history.back();
    S.invC ? (S.invC = '') : (S.invTab = S.invTab === 'evler' ? 'varlik' : '');
    Nav.replace();
    render();
  };
}
function openInv(tab, c = '') {
  S.view = 'yatirim';
  S.invTab = tab;
  S.invC = c;
  S.propOpen = null;
  Nav.push();
  render();
  window.scrollTo(0, 0);
}
/** Başka ekrandan enflasyona geçiş (Ayarlar satırı, projeksiyonun kaynak satırı) */
function openInflation(cur) {
  cur === 'XAU' ? openInv('fx', 'XAU') : openInv('infl', cur ? World.ofCur(cur) : '');
}

function viewInvest() {
  const k = S.invTab;
  if (k === 'varlik') return assetsView();
  if (k === 'fx' || k === 'infl' || k === 'rate') return worldView(k);
  $('#view').innerHTML = `<h2>${L('Yatırım', 'Investment')}</h2><div class="inv-menu">${INV_ITEMS.map(([id, n, d, path]) => `<button type="button" class="card inv-item" data-inv="${id}"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg><span><b>${mt(n)}</b><small>${mt(d)}</small></span><i aria-hidden="true">›</i></button>`).join('')}</div>`;
  $$('[data-inv]').forEach(b => (b.onclick = () => openInv(b.dataset.inv)));
}

function worldView(k) {
  const c = S.invC,
    y = window.scrollY,
    again = $('#worldBox')?.dataset.k === k + (c || ''),
    title = !c ? invName(k) : c === 'XAU' ? L('Altın', 'Gold') : k === 'fx' ? `${World.name(c)} · ${WORLD[c].cur}` : World.name(c);
  $('#view').innerHTML = `${invHeadHTML(title, c && c !== 'XAU' ? World.flag(c) : '')}<div id="worldBox" data-k="${k + (c || '')}"></div>`;
  bindInvHead();
  const box = $('#worldBox'),
    draw = () => {
      if (!Infl.st || !World.st) return void (box.innerHTML = `<p class="muted">${L('Yükleniyor…', 'Loading…')}</p>`);
      if (!c) return worldList(k, box);
      if (c === 'XAU' || (k === 'infl' && World.rich(c))) {
        INFL_UI.cur = c === 'XAU' ? c : WORLD[c].cur;
        box.innerHTML = '<div id="inflScreen"></div>';
        return drawInflation($('#inflScreen'));
      }
      ({ fx: worldFx, infl: worldInfl, rate: worldRate })[k](c, box);
    };
  draw();
  if (again) window.scrollTo(0, y);
  // Eksik olan sonradan gelirse bir kez daha çizilir; hiçbiri gelmediyse çizilmez
  const have = () => [!!Infl.st, !!World.st, World.data?.doc?.checked, World.spot?.at, invRates?.at, !!invRates?.r, !!Forecast.data].join(),
    was = have();
  Promise.all([invPrepare(), Forecast.load(), World.refresh()]).then(() => box.isConnected && have() !== was && softRender(), console.warn);
}

/* ---------- Listeler ---------- */
/** Küçük kurlar da okunur kalsın: 16.250 · 51,2 · 0,8812 */
const fxNum = v => (v == null || !Number.isFinite(v) ? '—' : v.toLocaleString(I18N.locale(), { maximumFractionDigits: v >= 1000 ? 0 : v >= 20 ? 2 : 4 }));
/** Son birkaç günün rakamı "bugün", daha eskisi "son veri" diye yazılır */
const nowTxt = x => (/^\d{4}-\d{2}-\d{2}$/.test(x.at) && daysBetween(x.at, todayISO()) < 10 ? L('bugün', 'today') : L('son veri', 'latest')) + ` (${x.src || 'ECB'}, ${atTxt(x.at)})`;
const atTxt = at => (/^\d{4}-\d{2}-\d{2}$/.test(at) ? fmtDate(at) : monthLabel(at));
/** cur'un 1 birim WV.base karşılığı (o yıl sonraki tahmin: t) */
function fxIn(cur, t = 0) {
  const a = World.usd(cur),
    b = World.usd(WV.base);
  return a && b ? ((a.v / b.v) * Scen.fxPath(cur, t)) / Scen.fxPath(WV.base, t) : null;
}
function worldRow(k, c) {
  const none = L('veri yok', 'no data');
  if (k === 'infl') {
    const i = World.lastInfl(c),
      old = i < mIdx(todayISO().slice(0, 7)) - 12,
      v = old ? null : World.yoy(c, i),
      f = World.infl(c, 1);
    return [v == null ? '—' : pctTxt(v, 1), v == null ? L('geçmiş verisi yok', 'no recent data') : c === 'AUS' ? L('yıllık tablodan', 'from the yearly table') : monthLabel(mKey(i)), f == null ? '' : L(`12 ay sonrası: ${pctTxt(f, 1)}`, `next 12 months: ${pctTxt(f, 1)}`)];
  }
  if (k === 'rate') {
    const n = World.rateNow(c),
      p = World.ratePath(c),
      y = String(+todayISO().slice(0, 4)),
      e = p.find(x => x.q === y + '-Q4');
    return [n ? pctTxt(n.v, 2) : '—', n ? atTxt(n.at) : none, e ? L(`${y} sonu: ${pctTxt(e.v, 2)}`, `end of ${y}: ${pctTxt(e.v, 2)}`) : ''];
  }
  const cur = WORLD[c].cur,
    v = fxIn(cur);
  return [fxNum(v), v == null ? none : atTxt(World.usd(cur).at), cur === WV.base || v == null ? '' : L(`12 ay sonra: ${fxNum(fxIn(cur, 1))}`, `in 12 months: ${fxNum(fxIn(cur, 1))}`)];
}
function worldList(k, box) {
  let list = World.order();
  // Aynı parayı kullanan ülkeler kur listesinde tek satır
  if (k === 'fx') {
    const seen = new Set();
    list = list.map(c => (WORLD[c].cur === 'EUR' ? 'EUR' : c)).filter(c => WORLD[c].cur !== WV.base && !seen.has(WORLD[c].cur) && seen.add(WORLD[c].cur));
  }
  const curs = [...new Set(World.order(true).map(c => WORLD[c].cur))],
    says = {
      fx: L(`1 ${WV.base} kaç ediyor? Yanda 12 ay sonrası için tahmin.`, `What 1 ${WV.base} is worth, with the forecast for 12 months ahead.`),
      infl: L('Son 12 ayda fiyatlar ne kadar arttı, önümüzdeki 12 ayda ne bekleniyor.', 'How much prices rose over the last 12 months and what is expected over the next 12.'),
      rate: L('Bugünkü faiz ve bu yılın sonu için tahmin.', 'The rate today and the forecast for the end of this year.'),
    }[k];
  box.innerHTML = `<p class="small muted">${says}</p>
    ${k === 'fx' ? `<label class="fld wv-base"><span>${L('Temel para', 'Base currency')}</span><select class="sel" id="wvBase" data-no-i18n>${curs.map(c => `<option ${c === WV.base ? 'selected' : ''}>${c}</option>`).join('')}</select></label>` : ''}
    <div class="card wv-list">${list
      .map(c => {
        const [v, at, next] = worldRow(k, c);
        return `<button type="button" class="wv-row" data-wc="${c}"><span class="flag" aria-hidden="true">${World.flag(c)}</span><span class="wv-n"><b>${esc(k === 'fx' ? WORLD[c].cur : World.name(c))}</b><small>${esc(k === 'fx' ? World.name(c) : next)}</small></span><span class="wv-v"><b>${v}</b><small>${esc(k === 'fx' ? next : at)}</small></span><i aria-hidden="true">›</i></button>`;
      })
      .join('')}${k === 'fx' ? `<button type="button" class="wv-row" data-wc="XAU"><span class="flag" aria-hidden="true">🥇</span><span class="wv-n"><b>${L('Altın', 'Gold')}</b><small>${L('fiyat kaynağı ve elle giriş', 'price source and manual entry')}</small></span><span class="wv-v"></span><i aria-hidden="true">›</i></button>` : ''}</div>
    ${worldNote(k)}<button type="button" class="btn block" id="wvOrder">${L('Ülkeleri sırala ve seç', 'Order and choose countries')}</button>`;
  $$('[data-wc]', box).forEach(b => (b.onclick = () => openInv(k, b.dataset.wc)));
  $('#wvOrder').onclick = () => countryOrderForm();
  if ($('#wvBase'))
    $('#wvBase').onchange = e => {
      store('fxBase', e.target.value);
      render();
    };
}
function worldNote(k) {
  const d = World.data?.doc,
    bad = d ? Object.entries(d.status || {}).filter(([n, s]) => !s.ok && !/2$/.test(n)).length : 0,
    who = { fx: 'ECB, OECD, BIS, IMF', infl: 'BIS, OECD, IMF', rate: 'BIS, OECD' }[k];
  return `<p class="small muted">${L('Kaynak', 'Source')}: ${who}. ${d ? L(`Son toplama ${fmtDate(String(d.checked).slice(0, 10))}.`, `Last collected ${fmtDate(String(d.checked).slice(0, 10))}.`) : L('Dünya verisi henüz toplanmadı ya da okunamadı; internet gelince kendiliğinden gelir.', 'World data is not collected yet or could not be read; it arrives by itself once online.')}${bad ? ' ' + L('Bazı kaynaklar son denemede cevap vermedi; eldeki son rakamlar ve yedek kaynak kullanılıyor.', 'Some sources did not answer last time; the last figures and a back-up source are used.') : ''}</p>`;
}

/* ---------- Ülke ekranları ---------- */
const wvSpanHTML = () => `<div class="seg inv-seg yr-seg inf-range" role="group" aria-label="${L('Dönem', 'Period')}">${[['y5', L('5 yıl', '5 years')], ['y10', L('10 yıl', '10 years')], ['all', L('Tümü', 'All')]].map(([k, l]) => `<button type="button" data-wspan="${k}" class="${WV.span === k ? 'on' : ''}" aria-pressed="${WV.span === k}">${l}</button>`).join('')}</div>`;
const bindWvSpan = box => $$('[data-wspan]', box).forEach(b => (b.onclick = () => ((WV.span = b.dataset.wspan), render())));
const wvTiles = t => `<div class="inf-tiles">${t.map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join('')}</div>`;
/** Geçmiş + tahmin tek grafikte. at(i): ayın geçmişi, now: bugünkü değer, next(m): m ay sonrası (null = tahmin yok) */
function wvLine(el, { label, first, last, at, now, next, more, fmt, short, extra }) {
  const cur = mIdx(todayISO().slice(0, 7)),
    end = now == null ? last : cur,
    start = Math.max(first, end - { y5: 60, y10: 120, all: 9999 }[WV.span]),
    n = end - start + 1,
    past = Array.from({ length: n }, (_, i) => (i === n - 1 && now != null ? now : at(start + i)));
  // Son ay henüz yayımlanmadıysa çizgi bugüne bağlanır
  const fc = next(1) == null ? null : [...Array(n - 1).fill(null), past.at(-1), ...Array.from({ length: more }, (_, i) => next(i + 1))];
  let hold = null;
  const shown = past.map((v, i) => (v == null && i > 0 && start + i > last ? hold : (hold = v)));
  lineChart(el, {
    label,
    from: start,
    height: 240,
    pick: n - 1,
    now: n - 1,
    nowText: L('tahmin →', 'forecast →'),
    series: [{ name: L('Gerçekleşen', 'Actual'), color: 'var(--flow)', vals: shown, w: 3 }, ...(fc ? [{ name: L('Tahmin', 'Forecast'), color: 'var(--flow)', vals: fc, w: 2.6, dash: true, skip: n - 1 }] : [])],
    fmt,
    short,
    extra,
  });
}
function worldInfl(c, box) {
  const last = World.lastInfl(c),
    { m, src } = World.series('cpi', c),
    f = y => World.infl(c, y),
    yoy = World.yoy(c, last),
    avg5 = m.get(last - 60) > 0 ? (Math.pow(m.get(last) / m.get(last - 60), 1 / 5) - 1) * 100 : null,
    first = m.size ? Math.min(...m.keys()) + 12 : 0;
  box.innerHTML = `<section class="card">${wvTiles([[pctTxt(yoy, 1), last > 0 ? L(`son 12 ay (${monthLabel(mKey(last))})`, `last 12 months (${monthLabel(mKey(last))})`) : L('veri yok', 'no data')], [pctTxt(avg5, 1), L('son 5 yıl, yıllık ortalama', 'last 5 years, yearly average')], [pctTxt(f(1), 1), L('önümüzdeki 12 ay, tahmin', 'next 12 months, forecast')]])}${wvSpanHTML()}<div id="wvLine"></div>
    <p class="small muted">${L('Her nokta, o ayda biten 12 ayın fiyat artışıdır. Kesik çizgi IMF tahminidir.', 'Each point is the price rise over the 12 months ending then. The dashed line is the IMF forecast.')} ${last > 0 ? L(`Geçmiş: ${src}, resmi tüketici fiyat endeksi.`, `Past: ${src}, official consumer price index.`) : ''}</p></section>${worldNote('infl')}`;
  bindWvSpan(box);
  if (last < 0) return void ($('#wvLine').innerHTML = `<p class="small muted">${L('Bu ülkenin geçmiş verisi henüz gelmedi.', 'No past data for this country yet.')}</p>`);
  const from = yoy;
  wvLineAt($('#wvLine'), c, { first, last, from, f });
}
/** Enflasyonda grafik son veri ayında biter, tahmin oradan başlar */
function wvLineAt(el, c, { first, last, from, f }) {
  const start = Math.max(first, last - { y5: 60, y10: 120, all: 9999 }[WV.span]),
    n = last - start + 1,
    more = WV.span === 'y5' ? 24 : 60,
    at = m => {
      const t = m / 12,
        a = Math.floor(t),
        v = y => (y ? f(y) : from);
      return t === a ? v(a) : v(a) + (v(a + 1) - v(a)) * (t - a);
    };
  lineChart(el, {
    label: L('Yıllık enflasyon', 'Yearly inflation'),
    from: start,
    height: 240,
    pick: n - 1,
    now: n - 1,
    nowText: L('tahmin →', 'forecast →'),
    series: [
      { name: L('Gerçekleşen', 'Actual'), color: 'var(--flow)', vals: Array.from({ length: n }, (_, i) => World.yoy(c, start + i)), w: 3 },
      ...(f(1) == null || from == null ? [] : [{ name: L('Tahmin', 'Forecast'), color: 'var(--flow)', vals: [...Array(n - 1).fill(null), from, ...Array.from({ length: more }, (_, i) => at(i + 1))], w: 2.6, dash: true, skip: n - 1 }]),
    ],
    fmt: v => pctTxt(v, 1),
    short: v => pctTxt(v, 1),
  });
}
function worldFx(c, box) {
  const cur = WORLD[c].cur,
    same = cur === WV.base,
    now = fxIn(cur),
    u = World.usd(cur),
    s = World.series('fx', c),
    sb = World.series('fx', World.ofCur(WV.base)),
    own = Scen.own(cur),
    how = own !== null ? L(`Kendi tahminin: dolar bu para karşısında yılda ${pctTxt(own, 1)} artar.`, `Your own forecast: the dollar rises ${pctTxt(own, 1)} a year against it.`) : INFL_SRC[cur]?.fx ? L(`İlk yıl senin seçtiğin kur kutularından (${Infl.names(cur, 'fx') || L('enflasyon farkı', 'inflation gap')}), sonrası iki ülkenin enflasyon farkından hesaplanır.`, `The first year uses your chosen rate boxes (${Infl.names(cur, 'fx') || 'inflation gap'}), later years the inflation gap.`) : L('Tahmin, iki ülkenin beklenen enflasyon farkından hesaplanır: enflasyonu yüksek olanın parası o kadar değer kaybeder.', 'The forecast follows the gap in expected inflation: the currency with higher inflation loses that much.');
  box.innerHTML = same
    ? `<div class="card empty">${L(`Temel para ${WV.base}. Başka bir temel para seçince ${cur} için grafik çıkar.`, `The base currency is ${WV.base}. Choose another one to see a chart for ${cur}.`)}</div>`
    : `<section class="card"><p class="small muted" style="margin-top:0">1 ${WV.base} = ? ${cur}</p>${wvTiles([[fxNum(now), u ? nowTxt(u) : L('veri yok', 'no data')], [fxNum(fxIn(cur, 1)), L('1 yıl sonra, tahmin', 'in 1 year, forecast')], [fxNum(fxIn(cur, 5)), L('5 yıl sonra, tahmin', 'in 5 years, forecast')]])}${wvSpanHTML()}<div id="wvLine"></div><p class="small muted">${how} ${L('Bir tahmindir; kurlar yıllarca bu yoldan sapabilir.', 'It is an estimate; rates can stray from this path for years.')}</p>
      <button type="button" class="btn block" id="wvScen">${L('Kur tahminini ve senaryoyu ayarla', 'Adjust the forecast and scenarios')}</button>${INFL_SRC[cur]?.fx ? `<button type="button" class="btn block" id="wvSrc" style="margin-top:8px">${L('Kur kutularını aç', 'Open the rate boxes')}</button>` : ''}</section>${worldNote('fx')}`;
  if (same) return;
  bindWvSpan(box);
  $('#wvScen').onclick = () => scenForm({ cur });
  if ($('#wvSrc')) $('#wvSrc').onclick = () => openInv('infl', c);
  const a = cur === 'USD' ? sb : WV.base === 'USD' ? s : null,
    first = a ? Math.min(...a.m.keys()) : Math.max(Math.min(...s.m.keys()), Math.min(...sb.m.keys())),
    last = a ? a.last : Math.min(s.last, sb.last);
  if (now == null || !(last > 0)) return void ($('#wvLine').innerHTML = `<p class="small muted">${L('Kur geçmişi henüz gelmedi.', 'Past rates are not here yet.')}</p>`);
  wvLine($('#wvLine'), {
    label: `${WV.base}/${cur}`,
    first,
    last,
    at: i => {
      const x = World.fxAt(cur, i),
        y = World.fxAt(WV.base, i);
      return x && y ? x / y : null;
    },
    now,
    next: m => fxIn(cur, m / 12),
    more: WV.span === 'y5' ? 24 : 60,
    fmt: fxNum,
    short: v => (v >= 1000 ? pjShort(v, '') : fxNum(Math.round(v * 1e4) / 1e4)),
  });
}
function worldRate(c, box) {
  const now = World.rateNow(c),
    path = World.ratePath(c),
    { m, last, src } = World.series('rate', c),
    y = +todayISO().slice(0, 4),
    end = k => path.find(x => x.q === k + '-Q4')?.v ?? null,
    cur = mIdx(todayISO().slice(0, 7)),
    pts = now ? [{ i: cur, v: now.v }, ...path.filter(x => x.i > cur)] : [],
    next = k => {
      const i = cur + k,
        b = pts.findIndex(x => x.i >= i);
      if (b < 1) return null;
      return pts[b - 1].v + ((pts[b].v - pts[b - 1].v) * (i - pts[b - 1].i)) / (pts[b].i - pts[b - 1].i);
    };
  box.innerHTML = `<section class="card">${wvTiles([[now ? pctTxt(now.v, 2) : '—', now ? nowTxt(now) : L('güncel veri yok', 'no current data')], [pctTxt(end(y), 2), L(`${y} sonu, tahmin`, `end of ${y}, forecast`)], [pctTxt(end(y + 1), 2), L(`${y + 1} sonu, tahmin`, `end of ${y + 1}, forecast`)]])}${wvSpanHTML()}<div id="wvLine"></div>
    <p class="small muted">${src === 'BIS' ? L('Merkez bankasının politika faizi (BIS).', 'The central bank policy rate (BIS).') : L('Merkez bankası faizi bu an okunamadığı için ona çok yakın giden gecelik piyasa faizi gösteriliyor (OECD).', 'The policy rate could not be read right now, so the overnight market rate, which moves very close to it, is shown (OECD).')} ${path.length ? L('Tahmin: OECD Ekonomik Görünüm, yılda iki kez yenilenir. Oradaki değişim bugünkü faize eklenir.', 'Forecast: OECD Economic Outlook, updated twice a year. Its changes are added to today’s rate.') : L('Bu ülke için faiz tahmini yok.', 'There is no rate forecast for this country.')}</p></section>${worldNote('rate')}`;
  bindWvSpan(box);
  if (last < 0) return void ($('#wvLine').innerHTML = `<p class="small muted">${L('Faiz geçmişi henüz gelmedi.', 'Past rates are not here yet.')}</p>`);
  wvLine($('#wvLine'), {
    label: L('Faiz', 'Interest rate'),
    first: Math.min(...m.keys()),
    last,
    at: i => m.get(i) ?? null,
    now: now?.v ?? null,
    next,
    more: pts.length ? pts.at(-1).i - cur : 1,
    fmt: v => pctTxt(v, 2),
    short: v => pctTxt(v, 1),
  });
}

/* ---------- Ayarlar: ülke sırası ---------- */
function countryOrderForm() {
  let list = World.order(true),
    touched = (World.st?.order || []).length > 0;
  const hid = new Set(World.st?.hidden || []);
  openModal(
    `<h3>${L('Ülkeler ve sıralama', 'Countries and order')}</h3><button class="link" id="coClose">${L('Kapat', 'Close')}</button>
    <p class="small muted">${L('Kur, Enflasyon ve Faiz listeleri bu sırayla görünür. Kutusu boş olan ülke listede çıkmaz.', 'The exchange rate, inflation and interest lists follow this order. Unticked countries are not listed.')}</p>
    <div class="co-list" id="coList"></div><button type="button" class="btn block" id="coSize">${L('Ekonomi büyüklüğüne göre sırala', 'Sort by size of economy')}</button>
    <div class="row" style="justify-content:flex-end"><button class="btn primary" id="coSave">${L('Kaydet', 'Save')}</button></div>`,
    el => {
      const draw = (focus = '') => {
        $('#coList', el).innerHTML = list
          .map((c, i) => `<div class="co-row"><label><input type="checkbox" data-cohid="${c}" ${hid.has(c) ? '' : 'checked'}><span class="flag" aria-hidden="true">${World.flag(c)}</span> ${esc(World.name(c))}</label><span><button type="button" class="btn small" data-comv="${c}|-99" ${i ? '' : 'disabled'} aria-label="${esc(World.name(c))}: ${L('en üste', 'to the top')}">⤒</button><button type="button" class="btn small" data-comv="${c}|-1" ${i ? '' : 'disabled'} aria-label="${esc(World.name(c))}: ${L('yukarı', 'up')}">↑</button><button type="button" class="btn small" data-comv="${c}|1" ${i < list.length - 1 ? '' : 'disabled'} aria-label="${esc(World.name(c))}: ${L('aşağı', 'down')}">↓</button></span></div>`)
          .join('');
        $$('[data-cohid]', el).forEach(x => (x.onchange = () => (x.checked ? hid.delete(x.dataset.cohid) : hid.add(x.dataset.cohid))));
        $$('[data-comv]', el).forEach(
          b =>
            (b.onclick = () => {
              const [c, d] = b.dataset.comv.split('|'),
                i = list.indexOf(c),
                to = Math.max(0, Math.min(list.length - 1, i + +d));
              list.splice(i, 1);
              list.splice(to, 0, c);
              touched = true;
              draw(b.dataset.comv);
            }),
        );
        if (focus) $(`[data-comv="${focus}"]`, el)?.focus({ preventScroll: true });
      };
      draw();
      $('#coClose', el).onclick = closeModal;
      $('#coSize', el).onclick = () => {
        list = World.bySize();
        touched = false;
        draw();
      };
      $('#coSave', el).onclick = async () => {
        if (hid.size >= list.length) return toast(L('En az bir ülke seçili kalsın.', 'Keep at least one country ticked.'));
        await World.save({ order: touched ? list : [], hidden: [...hid] });
        closeModal();
        toast(L('Sıralama kaydedildi', 'Order saved'));
        render();
      };
    },
  );
}

/* ---------- Ayarlar: projeksiyon ---------- */
const SCEN_ROWS = [
  ['vac', 'Sözleşme bitince boş kalan gün|Empty days when a lease ends', ''],
  ['raise', 'Yıllık kira zammı, enflasyonun yüzde kaçı|Yearly rent rise, as % of inflation', '100 = enflasyon kadar, 0 = zam yok|100 = same as inflation, 0 = no rise'],
  ['cost', 'Giderler, enflasyondan kaç puan fazla artar|Costs rise this many points above inflation', ''],
  ['val', 'Ev değeri, enflasyondan kaç puan farklı artar|Home value change against inflation, in points', 'Eksi yazabilirsin|Can be negative'],
];
function scenForm({ a2 = 'all', cur = '' } = {}) {
  const draft = JSON.parse(JSON.stringify(World.st?.scen || { c: {}, cur: {} })),
    homes = [...new Set(D.props.filter(p => !p.archived).map(p => Countries.normalize(p.country)).filter(Boolean))],
    isos = World.order(true);
  let c = a2,
    m = cur || (homes.length ? WORLD[World.ofA2(homes[0])].cur : 'USD');
  const inputs = (key, vals, std) => `<div class="sc-3">${Scen.NAMES.map((n, i) => `<label class="fld"><span>${mt(n)}</span><input class="inp" inputmode="text" autocomplete="off" data-sc="${key}|${i}" value="${vals?.[i] == null ? '' : inTxt(vals[i])}" placeholder="${inTxt(std[i])}"></label>`).join('')}</div>`;
  openModal(
    `<h3 data-help="senaryo">${L('Projeksiyon ayarları', 'Projection settings')}</h3><button class="link" id="scClose">${L('Kapat', 'Close')}</button>
    <p class="small muted">${L('Özet ve Amortisman projeksiyonu bu üç senaryoyu kullanır. Boş bıraktığın kutuda gri yazan standart geçerlidir. Kayıtların değişmez.', 'The overview and payback projections use these three scenarios. A blank box uses the grey standard. Your records do not change.')}</p>
    <label class="fld"><span>${L('Hangi ülke için', 'For which country')}</span><select class="sel" id="scC"></select></label><div id="scRows"></div>
    <div class="section-title">${L('Para birimi', 'Currency')}</div><label class="fld"><span>${L('Hangi para için', 'For which currency')}</span><select class="sel" id="scM" data-no-i18n></select></label><div id="scCur"></div>
    <div class="row" style="justify-content:flex-end"><button class="btn primary" id="scSave">${L('Kaydet', 'Save')}</button></div>`,
    el => {
      /** Ekrandaki kutuları taslağa al; hatalı kutu varsa false */
      const read = () => {
        const row = {},
          fall = [null, null, null];
        for (const i of $$('[data-sc]', el)) {
          const [k, n] = i.dataset.sc.split('|'),
            v = i.value.trim() ? parseAmount(i.value.replace('−', '-')) : null,
            [lo, hi] = Scen.LIMIT[k] || [-50, 90];
          if (v !== null && !(v >= lo && v <= hi)) {
            i.focus();
            toast(L(`${inTxt(lo)} ile ${inTxt(hi)} arasında bir sayı yaz.`, `Enter a number between ${lo} and ${hi}.`));
            return false;
          }
          if (k === 'fall') fall[n] = v;
          else (row[k] ||= [null, null, null])[n] = v;
        }
        const o = $('#scOwn', el),
          own = o?.value.trim() ? parseAmount(o.value.replace('−', '-')) : null;
        if (own !== null && !(own > -50 && own <= 500)) {
          o.focus();
          toast(L('Yıllık artış -50 ile 500 arasında olmalı.', 'The yearly rise must be between -50 and 500.'));
          return false;
        }
        draft.c[c] = row;
        draft.cur[m] = { fall, own };
        return true;
      };
      const countries = () => {
        const mark = k => (Object.values(draft.c[k] || {}).some(a => a.some(v => v != null)) ? ' •' : '');
        $('#scC', el).innerHTML = `<option value="all">${L('Bütün ülkeler', 'All countries')}${mark('all')}</option>` + [...isos.filter(x => homes.includes(WORLD[x].a2)), ...isos.filter(x => !homes.includes(WORLD[x].a2))].map(x => `<option value="${WORLD[x].a2}">${World.flag(x)} ${esc(World.name(x))}${mark(WORLD[x].a2)}</option>`).join('');
        $('#scC', el).value = c;
        $('#scM', el).innerHTML = [...new Set(isos.map(x => WORLD[x].cur))].map(x => `<option ${x === m ? 'selected' : ''}>${x}</option>`).join('');
      };
      const draw = () => {
        countries();
        const all = draft.c.all || {},
          iso = c === 'all' ? '' : World.ofA2(c),
          std = f => [0, 1, 2].map(i => (c === 'all' ? null : all[f]?.[i]) ?? (iso ? Scen.def(f, c)[i] : { vac: [30, 15, 0], raise: [0, 50, 100], cost: [2, 0, 0], val: [-2, 0, 2] }[f][i]));
        $('#scRows', el).innerHTML =
          SCEN_ROWS.map(([f, l, h]) => `<div class="sc-row"><b>${mt(l)}</b>${h ? `<small class="muted">${mt(h)}</small>` : ''}${inputs(f, draft.c[c]?.[f], std(f))}</div>`).join('') +
          `<p class="small muted">${c === 'all' ? L('Standart zam kuralı: beklenen enflasyonu %10 ve üstü olan ülkede kira her senaryoda enflasyon kadar artar. Zam satırını burada doldurursan bu kural kalkar.', 'Standard rent rule: where expected inflation is 10% or more, rent follows inflation in every scenario. Filling the rent row here turns that rule off.') : L(`Beklenen enflasyon: ${pctTxt(World.infl(iso, 1), 1)}.`, `Expected inflation: ${pctTxt(World.infl(iso, 1), 1)}.`)}</p>`;
        const u = World.usd(m);
        $('#scCur', el).innerHTML = `<div class="sc-row"><b>${L(`${m}, tahminden yılda kaç puan fazla değer kaybeder`, `${m} loses this many extra points a year`)}</b><small class="muted">${L('Eksi: tahminden güçlü kalır', 'Negative: stronger than forecast')}</small>${inputs('fall', draft.cur[m]?.fall, Scen.defFall(m))}</div>
          ${m === 'USD' ? '' : `<div class="sc-row"><b>${L(`Kendi kur tahminim: dolar, ${m} karşısında yılda yüzde kaç artar`, `My own forecast: yearly % rise of the dollar against ${m}`)}</b><input class="inp" id="scOwn" inputmode="text" autocomplete="off" value="${draft.cur[m]?.own == null ? '' : inTxt(draft.cur[m].own)}" placeholder="${L('boş = uygulamanın tahmini', 'blank = the app’s forecast')}"><small class="muted">${L('Uygulamanın tahmini', 'The app’s forecast')}: 1 USD ${u ? `${fxNum(u.v)} → ${fxNum(u.v * (1 + fxAuto(m, 1) / 100))} ${m}` : pctTxt(fxAuto(m, 1), 1)} (${L('12 ay sonra', 'in 12 months')})</small></div>`}`;
      };
      draw();
      $('#scClose', el).onclick = closeModal;
      $('#scC', el).onchange = e => {
        const v = e.target.value;
        if (!read()) return void (e.target.value = c);
        c = v;
        if (c !== 'all') m = WORLD[World.ofA2(c)].cur;
        draw();
      };
      $('#scM', el).onchange = e => {
        const v = e.target.value;
        if (!read()) return void (e.target.value = m);
        m = v;
        draw();
      };
      $('#scSave', el).onclick = async () => {
        if (!read()) return;
        await World.save({ scen: draft });
        closeModal();
        toast(L('Projeksiyon ayarları kaydedildi', 'Projection settings saved'));
        render();
      };
    },
  );
}
/** Kendi tahminin olmasa uygulama ne derdi */
function fxAuto(cur, y) {
  const was = Scen.own;
  Scen.own = () => null;
  try {
    return Scen.fxYear(cur, y);
  } finally {
    Scen.own = was;
  }
}
const scenSettingsHTML = () => `<div class="section-title">${L('Projeksiyon ve ülkeler', 'Projections and countries')}</div>
    <div class="card"><p class="small muted" style="margin-top:0">${L('Kötü, ortalama ve iyi senaryoda boş gün, zam, gider, ev değeri ve kur. Ülke sırası Kur, Enflasyon ve Faiz listelerinde geçerlidir.', 'Empty days, rent rises, costs, home value and exchange rates in the bad, average and good scenarios. The country order applies to the rate and inflation lists.')}</p>
      <div class="grid"><button type="button" class="btn block" id="aScen">${L('Projeksiyon ayarları', 'Projection settings')}</button><button type="button" class="btn block" id="aOrder">${L('Ülkeler ve sıralama', 'Countries and order')}</button></div></div>`;
