/* Yatırım › Enflasyon (v0.49.0): son 12 ayın enflasyonu ve gidişatı, "100 lira ne oldu?", dolar/TL, altta kaynak kutuları.
   Rakamların hepsi inflation.js'ten gelir; burada yalnız gösterim var. Kaynak seçimi bütün uygulamanın hesabını değiştirir. */
'use strict';
const INFV = { span: 'y5', amt: 100, from: { TRY: 2016, USD: 2016, AUD: 2016 } };
const INFV_COLOR = { enag: 'var(--inf-enag)', tuik: 'var(--inf-tuik)', kktc: 'var(--inf-kktc)', ito: 'var(--inf-ito)', web: 'var(--inf-web)' };
/** Üstteki "Evler | Enflasyon" düğmesi; iki ekranda da aynı yerde */
const invTabHTML = () => `<div class="seg inv-seg two" id="invTab">${[['evler', L('Evler', 'Homes')], ['infl', L('Enflasyon', 'Inflation')]].map(([k, l]) => `<button type="button" data-it="${k}" class="${(S.invTab || 'evler') === k ? 'on' : ''}" aria-pressed="${(S.invTab || 'evler') === k}">${l}</button>`).join('')}</div>`;
const bindInvTab = () => $$('#invTab button').forEach(b => (b.onclick = () => ((S.invTab = b.dataset.it), render())));
/** Başka ekrandan enflasyona geçiş (Ayarlar satırı, projeksiyonun kaynak satırı) */
function openInflation(cur) {
  if (cur) INFL_UI.cur = cur;
  S.view = 'yatirim';
  S.invTab = 'infl';
  S.propOpen = null;
  Nav.push();
  render();
  window.scrollTo(0, 0);
}

const InflView = {
  /** Aylık değişimden "son 12 ay" serisi: n+1 değer, k0'dan k1'e; eksik ay varsa null */
  rolling(id, i0, i1) {
    const s = Infl.series(id);
    return Array.from({ length: i1 - i0 + 1 }, (_, n) => {
      let f = 1;
      for (let j = 0; j < 12; j++) {
        const x = s.get(mKey(i0 + n - j));
        if (!x) return null;
        f *= 1 + x.v / 100;
      }
      return (f - 1) * 100;
    });
  },
  /** Hesapta kullanılan enflasyon: k ayının sonunda biten 12 ay */
  used(cur, i) {
    const a = Infl.level(cur, mKey(i - 11) + '-01'),
      b = Infl.level(cur, mKey(i + 1) + '-01');
    return a && b ? (b / a - 1) * 100 : null;
  },
  /** Verinin bittiği ay (gelecekte olamaz) */
  last(cur) {
    const now = mIdx(todayISO().slice(0, 7)),
      k = cur === 'AUD' ? '' : [...Infl.ids(cur, 'past'), cur === 'TRY' ? 'tuik' : 'bls'].map(id => Infl.lastKey(id)).sort().at(-1);
    return k ? Math.min(now, mIdx(k)) : now;
  },
  /** Bugünden m ay sonra fiyatlar kaç katı (enflasyon tahminiyle) */
  ahead(cur, m) {
    let f = 1;
    for (let i = 0; i < m; i++) f *= Math.pow(1 + Infl.nextInfl(cur, i / 12 + 0.01) / 100, 1 / 12);
    return f;
  },
};

function viewInflation() {
  const v = $('#view'),
    y = window.scrollY,
    again = !!$('#inflScreen');
  v.innerHTML = `<h2>${L('Yatırım', 'Investment')}</h2>${invTabHTML()}<div id="inflScreen"></div>`;
  bindInvTab();
  const box = $('#inflScreen');
  if (!Infl.st) box.innerHTML = `<p class="muted">${L('Yükleniyor…', 'Loading…')}</p>`;
  else drawInflation(box);
  if (again) window.scrollTo(0, y);
  // Eksik olan (tablo, bugünkü kur, kur geçmişi) sonradan gelirse bir kez daha çizilir; hiçbiri gelmediyse çizilmez
  const have = () => [!!Infl.st, invRates?.at, !!invRates?.r, !!Forecast.data].join();
  const was = have();
  Promise.all([invPrepare(), Forecast.load()]).then(() => box.isConnected && have() !== was && softRender(), console.warn);
}
function drawInflation(box) {
  const cur = INFL_UI.cur,
    seg = `<div class="seg inv-seg inf-cur" role="group" aria-label="${L('Para birimi', 'Currency')}">${['TRY', 'USD', 'AUD', 'XAU'].map(c => `<button type="button" data-incur="${c}" class="${c === cur ? 'on' : ''}" aria-pressed="${c === cur}">${c === 'XAU' ? L('Altın', 'Gold') : c}</button>`).join('')}</div>`,
    src = `<div class="section-title" id="infSrc">${cur === 'XAU' ? L('Altın fiyatı', 'Gold price') : L('Kaynaklar ve ayarlar', 'Sources and settings')}</div><div class="card" id="extraCard">${inflCardHTML()}</div>`,
    place = { TRY: L('Türk lirası', 'Turkish lira'), USD: L('Amerikan doları', 'US dollar'), AUD: L('Avustralya doları', 'Australian dollar') }[cur];
  if (cur === 'XAU') box.innerHTML = seg + src;
  else {
    const one = Infl.ids(cur, 'past'),
      last = InflView.last(cur),
      spans = [['y5', L('5 yıl', '5 years')], ['y10', L('10 yıl', '10 years')], ['all', L('Tümü', 'All')]];
    box.innerHTML = `${seg}
    <section class="card" id="infMain"><div class="chart-head"><h3>${L('Enflasyon', 'Inflation')} · ${place}</h3></div>
      <div class="inf-tiles"><div><b>${pctTxt(InflView.used(cur, last), 1)}</b><span>${L('son 12 ay', 'last 12 months')}</span></div><div><b>${pctTxt(Infl.mean(cur, 5), 1)}</b><span>${L('son 5 yıl, yıllık ortalama', 'last 5 years, yearly average')}</span></div><div><b>${pctTxt(Infl.nextInfl(cur, 1), 1)}</b><span>${L('önümüzdeki 12 ay, tahmin', 'next 12 months, forecast')}</span></div></div>
      <p class="small muted">${L('Hesapta kullanılan', 'Used in the app')}: <b>${esc(Infl.names(cur, 'past') || 'TÜİK')}</b>${one.length > 1 ? ` (${L('ortalaması', 'average')})` : ''} · ${L('son veri', 'latest data')} ${esc(monthLabel(mKey(last)))}. <button type="button" class="link" id="infGoSrc">${L('Kaynağı değiştir', 'Change source')}</button></p>
      <div class="seg inv-seg yr-seg inf-range" role="group" aria-label="${L('Dönem', 'Period')}">${spans.map(([k, l]) => `<button type="button" data-infspan="${k}" class="${INFV.span === k ? 'on' : ''}" aria-pressed="${INFV.span === k}">${l}</button>`).join('')}</div>
      <div id="infLine"></div><p class="small muted">${L('Her nokta, o ayda biten 12 ayın fiyat artışıdır. Kesik çizgi tahmindir.', 'Each point is the price rise over the 12 months ending then. The dashed line is a forecast.')}</p></section>
    <section class="card" id="infBuy"><h3>${L(`${INFV.amt} ${{ TRY: 'lira', USD: 'dolar', AUD: 'Avustralya doları' }[cur]} ne oldu?`, `What became of ${CURS[cur].sym}${INFV.amt}?`)}</h3>
      <div class="fields2"><label class="fld"><span>${L('Tutar', 'Amount')}</span><input class="inp" id="infAmt" inputmode="decimal" value="${inTxt(INFV.amt)}"></label><label class="fld"><span>${L('Hangi yılın başından', 'From the start of')}</span><select class="sel" id="infFrom"></select></label></div>
      <div id="infThen" aria-live="polite"></div><div id="infBuyLine"></div></section>
    ${cur === 'TRY' ? `<section class="card" id="infFx"><h3>${L('Dolar/TL', 'USD/TRY')}</h3><div id="infFxLine"></div><p class="small muted">${L('Kesik çizgi, aşağıdaki kur kutularına göre tahmindir. İlk yıldan sonra kur, iki ülkenin enflasyon farkı kadar artar.', 'The dashed line follows the rate boxes below. After the first year it grows by the inflation gap.')}</p></section>` : ''}${src}`;
    drawInflLine(cur, last);
    bindInflBuy(cur);
    if (cur === 'TRY') drawInflFx();
    $$('[data-infspan]', box).forEach(b => (b.onclick = () => ((INFV.span = b.dataset.infspan), inflRedraw())));
    $('#infGoSrc').onclick = () => {
      const f = $('#infSrc').closest('details');
      if (f) f.open = true;
      $('#infSrc').scrollIntoView({ block: 'start' });
    };
  }
  $$('[data-incur]', box).forEach(b => (b.onclick = () => ((INFL_UI.cur = b.dataset.incur), (INFL_UI.open = ''), inflRedraw())));
  bindInflCard();
  Simple.inflation(cur);
}
/** Seçim değişince ekranın tamamı (grafikler dahil) yerinde yenilenir */
function inflRedraw() {
  if (S.view === 'yatirim' && S.invTab === 'infl') render();
}
function drawInflLine(cur, last) {
  const start = Math.max(cur === 'AUD' ? mIdx('2000-12') : mIdx('2005-12'), last - { y5: 60, y10: 120, all: 9999 }[INFV.span]),
    more = INFV.span === 'y5' ? 24 : 60,
    n = last - start + 1,
    ids = Infl.ids(cur, 'past'),
    past = Array.from({ length: n }, (_, i) => InflView.used(cur, start + i)),
    // Tahmin yıl yıl gelir; aradaki aylar düz çizgiyle
    fc = [...Array(n - 1).fill(null), past.at(-1), ...Array.from({ length: more }, (_, i) => {
      const at = (i + 1) / 12,
        a = Math.floor(at),
        v = y => (y ? Infl.nextInfl(cur, y) : past.at(-1));
      return at === a ? v(a) : v(a) + (v(a + 1) - v(a)) * (at - a);
    })],
    others = cur === 'TRY' ? Object.keys(INFL_SRC.TRY.past).filter(id => !(ids.length === 1 && ids[0] === id)) : [],
    lines = others.map(id => ({ name: mt(INFL_SRC.TRY.past[id].name), color: INFV_COLOR[id], vals: InflView.rolling(id, start, last), w: 1.8 })).filter(s => s.vals.some(Number.isFinite));
  lineChart($('#infLine'), {
    label: L('Yıllık enflasyon', 'Yearly inflation'),
    from: start,
    height: 240,
    pick: n - 1,
    now: n - 1,
    nowText: L('tahmin →', 'forecast →'),
    series: [...lines, { name: ids.length > 1 ? L('Seçililerin ortalaması', 'Average of selected') : Infl.names(cur, 'past') || 'TÜİK', color: 'var(--flow)', vals: past, w: 3.2 }, { name: L('Tahmin', 'Forecast'), color: 'var(--flow)', vals: fc, w: 2.6, dash: true, skip: n - 1 }],
    fmt: v => pctTxt(v, 1),
    short: v => pctTxt(v, 1),
    extra: i => (ids.length === 1 && cur === 'TRY' && i < n - 1 && !Infl.series(ids[0]).get(mKey(start + i - 11)) ? L('Kaynağın olmadığı aylar TÜİK ile dolduruldu.', 'Months the source lacks are filled with TurkStat.') : ''),
  });
}
function bindInflBuy(cur) {
  const now = mIdx(todayISO().slice(0, 7)),
    y1 = +todayISO().slice(0, 4),
    y0 = cur === 'TRY' ? 2005 : 2000,
    sel = $('#infFrom');
  sel.innerHTML = Array.from({ length: y1 - y0 + 1 }, (_, i) => y1 - i).map(y => `<option ${y === INFV.from[cur] ? 'selected' : ''}>${y}</option>`).join('');
  const draw = () => {
    const from = mIdx(`${INFV.from[cur]}-01`),
      a = INFV.amt,
      base = Infl.level(cur, mKey(from) + '-01'),
      today = (a * Infl.level(cur, todayISO())) / base,
      n = now - from + 1,
      m = v => fmtMoney(v < 100 ? Math.round(v * 100) / 100 : Math.round(v), cur).replace(/[,.]00(?=\D*$)/, ''),
      past = Array.from({ length: n }, (_, i) => (i === n - 1 ? today : (a * Infl.level(cur, mKey(from + i) + '-01')) / base)),
      fc = [...Array(n - 1).fill(null), today, ...Array.from({ length: 60 }, (_, i) => today * InflView.ahead(cur, i + 1))],
      five = fc.at(-1);
    $('#infThen').innerHTML = `<div class="inf-then"><span class="small muted">${L(`${INFV.from[cur]} başında ${m(a)} ile alınanı bugün almak için`, `To buy today what ${m(a)} bought at the start of ${INFV.from[cur]}`)}</span><b>${m(today)}</b><span class="small">${L(`5 yıl sonra tahminen <b>${m(five)}</b> gerekir. Bugün cepte duran ${m(a)} ise o gün bugünkü ${m((a * today) / five)} kadar şey alır.`, `In 5 years it should take about <b>${m(five)}</b>. ${m(a)} kept in cash today would then buy what ${m((a * today) / five)} buys now.`)}</span></div>`;
    lineChart($('#infBuyLine'), {
      label: L('Aynı şeyleri almak için gereken para', 'Money needed to buy the same things'),
      from,
      now: n - 1,
      pick: n - 1,
      series: [
        { name: L('Gereken para', 'Money needed'), color: 'var(--flow)', vals: past, w: 3 },
        { name: L('Tahmin', 'Forecast'), color: 'var(--flow)', vals: fc, w: 2.6, dash: true, skip: n - 1 },
      ],
      fmt: m,
      short: v => pjShort(v, cur),
    });
  };
  sel.onchange = () => ((INFV.from[cur] = +sel.value), draw());
  $('#infAmt').oninput = e => {
    const v = parseAmount(e.target.value);
    if (!(v > 0 && v < 1e12)) return;
    INFV.amt = v;
    draw();
  };
  $('#infAmt').onchange = () => inflRedraw(); // başlıktaki tutar da değişsin
  draw();
}
function drawInflFx() {
  const el = $('#infFxLine'),
    f = Forecast.data,
    spot = invRates?.r ? invRates.r.USD / invRates.r.TRY : null;
  if (!f?.monthly || !(spot > 0)) return void (el.innerHTML = `<p class="small muted">${L('Kur geçmişi internetten alınamadı; bağlantı gelince çizilir.', 'Past rates could not be loaded; the chart appears once online.')}</p>`);
  const now = mIdx(todayISO().slice(0, 7)),
    keys = Object.keys(f.monthly).filter(k => mIdx(k) < now).sort(),
    from = mIdx(keys[0]),
    n = now - from + 1,
    past = Array.from({ length: n }, (_, i) => (i === n - 1 ? spot : f.monthly[mKey(from + i)] ? f.monthly[mKey(from + i)].USD / f.monthly[mKey(from + i)].TRY : null)),
    y1 = Infl.fxFirst(spot) / 100,
    gap = (1 + Infl.nextInfl('TRY', 2) / 100) / (1 + Infl.nextInfl('USD', 2) / 100) - 1,
    fc = [...Array(n - 1).fill(null), spot, ...Array.from({ length: 24 }, (_, i) => spot * Math.pow(1 + y1, Math.min(12, i + 1) / 12) * Math.pow(1 + gap, Math.max(0, i - 11) / 12))];
  lineChart(el, {
    label: L('Dolar/TL kuru', 'USD/TRY rate'),
    from,
    now: n - 1,
    pick: n - 1,
    series: [
      { name: L('1 dolar', '1 US dollar'), color: 'var(--flow)', vals: past, w: 3 },
      { name: L('Tahmin', 'Forecast'), color: 'var(--flow)', vals: fc, w: 2.6, dash: true, skip: n - 1 },
    ],
    fmt: v => fmtNum(Math.round(v * 100) / 100) + ' ₺',
    short: v => pjShort(v, 'TRY'),
    extra: i => (i >= n ? L(`Bugüne göre ${pctTxt((fc[i] / spot - 1) * 100, 1)} artış`, `Up ${pctTxt((fc[i] / spot - 1) * 100, 1)} from today`) : ''),
  });
}
