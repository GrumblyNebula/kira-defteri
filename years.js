/* Amortisman › Yıllar, barınma / vazgeçilen kira, peşinat kaynağı ve Mortgage › Kirada olsaydım (v0.44)
   Yıl hesabı: kira getirisi = o yılın net kirası ÷ evin yıl başındaki değeri; değer artışı = yıl sonu ÷ yıl başı.
   Enflasyondan sonra = (1 + kira + değer) ÷ (1 + enflasyon) − 1. Kredi hesaba katılmaz. */
'use strict';
const YR = { pick: {} };
const YR_UNITS = ['USD', 'TRY', 'AUD'];
const yrPct = (v, d = 1) => v == null || !Number.isFinite(v) ? '—' :
  v.toLocaleString(I18N.locale(), {style:'percent',maximumFractionDigits:Math.abs(v)>=1 ? 0 : d});
const yrUnit = () => (YR_UNITS.includes(invPrefs().unit) ? invPrefs().unit : 'USD');
const yrEst = () => store('yrEst') !== false;

/** Yıl yıl: [{y, a, b, months, full, base, rent, rentCost, val, infl, plain, real, est, gave}] ya da {why} */
function yearRows(p, U = yrUnit(), useEst = yrEst()) {
  const A = acqOf(p),
    today = todayISO(p);
  if (!(A.price > 0) || !Mortgage.valid(A.date)) return { why: 'cost' };
  const cost = A.price + acqCostTotal(A),
    q0 = Market.rate(p.currency, U, A.date);
  if (q0 === null) return { why: 'fx' };
  const C0 = cost * q0,
    anchors = Market.valueAnchors(p),
    real = anchors.filter(x => x.src === 'value'),
    /** Evin o günkü değeri (seçili birimde). Tahmin kapalıysa yalnız gerçek değerlemeye 6 aydan yakınsa */
    V = d => {
      if (d === A.date) return { v: C0, est: false };
      const m = mPos(d),
        near = Math.min(...real.map(x => Math.abs(x.m - m)), Infinity);
      if (!useEst && near > 6) return null;
      const w = Market.walk(p, 'sale', anchors, m),
        q = Market.rate(p.currency, U, d);
      return w && q !== null ? { v: w.v * q, est: near > 6 || w.wide } : null;
    },
    lvl = d => Infl.level(U, d),
    txs = D.tx.filter(t => t.propertyId === p.id && !t.pending && t.amount > 0 && t.date <= today && t.date >= A.date && !t.loanId && !Categories.isAcq(t) && t.acqPart !== 'payment' && t.category !== 'Alış Ödemesi' && Categories.group(t.category, t.type) !== 'loan'),
    rel = staysOf(p).filter(s => s.kind === 'rel'),
    gave = rel.length ? Market.stayRent(p, rel, U) : null,
    rows = [];
  let miss = 0;
  for (let y = +A.date.slice(0, 4); y <= +today.slice(0, 4); y++) {
    const a = [A.date, `${y}-01-01`].sort()[1],
      b = [today, `${y + 1}-01-01`].sort()[0];
    if (a > b || (a === b && !txs.some(t => t.date === a))) continue;
    const days = daysBetween(a, b),
      sum = { in: 0, out: 0 },
      items = {};
    for (const t of txs) {
      if (t.date < a || +t.date.slice(0, 4) !== y || t.date > b) continue;
      const v = invVal(t, U, false);
      if (v === null) {
        miss++;
        continue;
      }
      sum[t.type === 'in' ? 'in' : 'out'] += v;
      const k = (t.type === 'in' ? '+' : '-') + Categories.label(t.category, I18N.lang, t.type);
      items[k] = (items[k] || 0) + v;
    }
    const v0 = V(a),
      v1 = V(b),
      infl = lvl(a) && lvl(b) ? lvl(b) / lvl(a) - 1 : null,
      moved = lvl(a) && lvl(A.date) ? (C0 * lvl(a)) / lvl(A.date) : C0,
      both = v0 && v1,
      base = v0 && both ? v0.v : moved,
      net = sum.in - sum.out,
      rent = net / base,
      val = both ? v1.v / v0.v - 1 : null,
      plain = rent + (val ?? infl ?? 0),
      gv = gave && gave.unit !== null ? gave.months.filter(m => m.k >= a.slice(0, 7) && m.k < b.slice(0, 7) + (b === today ? '~' : '')).reduce((s, m) => s + m.v * Market.rate(p.currency, U, m.k + '-15'), 0) : 0;
    rows.push({ y, a, b, days, months: Math.max(1, Math.round(days / 30.44)), full: days >= 360, sum, items, net, base, v0, v1, moved, rent, rentCost: net / moved, val, infl, plain: val === null ? null : plain, real: infl === null ? null : (1 + plain) / (1 + infl) - 1, est: both ? v0.est || v1.est : false, only: !both, gave: gv });
  }
  const ok = rows.filter(r => r.days > 0 && r.real !== null),
    yrs = ok.reduce((s, r) => s + r.days, 0) / 365.25,
    full = ok.filter(r => r.full),
    pool = full.length ? full : ok,
    by = [...pool].sort((x, z) => x.real - z.real);
  return { U, rows, miss, cost: C0, avg: ok.length ? Math.pow(ok.reduce((s, r) => s * Math.max(0.0001, 1 + r.real), 1), 1 / Math.max(yrs, 0.5)) - 1 : null, best: by.at(-1), worst: by.length > 1 ? by[0] : null, est: rows.some(r => r.est), hasValue: real.length > 0 };
}
/** Dokunulabilir yıl çubukları; tahminiler taralı */
function yearBarsHTML(z, y) {
  const H = 150,
    pt = 20,
    vals = z.rows.map(r => r.real ?? 0),
    hi = Math.max(0.02, ...vals),
    lo = Math.min(0, ...vals),
    pb = lo < 0 ? 38 : 22,
    // Full signed range, without clipping outliers or negative values.
    span = hi - lo || 1,
    Y = v => pt + ((H - pt - pb) * (hi - v)) / span;
  return `<div class="yr-bars" role="tablist" aria-label="${L('Yıllar', 'Years')}">${z.rows
    .map(r => {
      const v = r.real ?? 0,
        y0 = Y(0),
        y1 = Y(v),
        h = v === 0 ? 0 : Math.max(1, Math.abs(y1 - y0)),
        col = v >= 0 ? 'var(--yr-up)' : 'var(--yr-down)';
      return `<button type="button" role="tab" aria-selected="${r.y === y}" class="yr-bar${r.y === y ? ' on' : ''}" data-yr="${r.y}" aria-label="${r.y}: ${yrPct(r.real)}"><svg width="58" height="${H}" viewBox="0 0 58 ${H}" aria-hidden="true"><defs><pattern id="yh${r.y}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="${col}" opacity=".28"/><line x1="0" x2="0" y1="0" y2="7" stroke="${col}" stroke-width="5"/></pattern></defs><line x1="0" x2="58" y1="${y0}" y2="${y0}" stroke="currentColor" opacity=".25"/><rect x="13" width="32" y="${Math.min(y0, v >= 0 ? y0 - h : y0)}" height="${h}" rx="5" fill="${r.est ? `url(#yh${r.y})` : col}"/><text x="29" y="${v >= 0 ? Math.max(12, y0 - h - 6) : y0 + h + 13}" text-anchor="middle" font-size="12" fill="currentColor">${yrPct(r.real, 0)}</text><text x="29" y="${H - 5}" text-anchor="middle" font-size="12" font-weight="${r.y === y ? 700 : 400}" fill="currentColor">${r.y}</text></svg></button>`;
    })
    .join('')}</div>`;
}
function yearCardHTML(p, z, r) {
  const m = v => fmtUnit(v, z.U),
    line = (l, v, c = '') => `<div class="spread yr-line"><span>${l}</span><b class="${c}">${v}</b></div>`,
    sg = v => (v == null || Math.abs(v) < 0.0005 ? '' : v > 0 ? 'pos' : 'neg');
  return `<div class="yr-hero"><div><span class="small muted">${r.y}${r.full ? '' : ` · ${r.months} ${L('ay', 'mo')}`}${r.est ? ` · ${L('tahmini', 'estimate')}` : ''}</span><b class="yr-big ${sg(r.real)}">${yrPct(r.real)}</b><span class="small muted">${r.only ? L('yalnız kira, enflasyondan sonra', 'rent only, after inflation') : L('enflasyondan sonra', 'after inflation')}</span></div></div>
    ${line(useOf(p) === 'own' ? L('Giderlerin payı', 'Cost of ownership') : L('Kira getirisi', 'Rent return'), yrPct(r.rent), sg(r.rent))}${line(L('Değer artışı', 'Value growth'), r.val === null ? L('değer yok', 'no value') : yrPct(r.val), sg(r.val))}${line(L('Enflasyon', 'Inflation') + ` <small class="muted">${esc(Infl.names(z.U, 'past') || '')}</small>`, yrPct(r.infl))}${r.plain === null ? '' : line(L('Düz toplam', 'Plain total'), yrPct(r.plain))}
    <details class="more"><summary>${L('Nasıl hesaplandı', 'How it is worked out')}</summary>
      ${Object.entries(r.items).sort((a, b) => (a[0][0] === b[0][0] ? b[1] - a[1] : a[0][0] === '+' ? -1 : 1)).map(([k, v]) => `<div class="spread small"><span>${esc(k.slice(1))}</span><span>${k[0] === '-' ? '−' : ''}${m(v)}</span></div>`).join('') || `<p class="small muted">${L('Bu yıl gelir ya da gider kaydı yok.', 'No income or expenses this year.')}</p>`}
      ${line(useOf(p) === 'own' ? L('Net', 'Net') : L('Net kira', 'Net rent'), m(r.net))}
      ${r.val === null ? line(L('Alış maliyeti (enflasyonla taşınmış)', 'Purchase cost (moved with inflation)'), m(r.moved)) : line(L('Evin değeri', 'Home value') + ` <small class="muted">${r.a === acqOf(p).date ? L('alış maliyeti', 'purchase cost') : fmtDate(r.a)} → ${fmtDate(r.b)}</small>`, `${m(r.v0.v)} → ${m(r.v1.v)}`)}
      ${r.val === null || useOf(p) === 'own' ? '' : line(L('Alış maliyetine göre kira getirisi', 'Rent return on purchase cost') + ` <small class="muted">${L('enflasyonla taşınmış', 'moved with inflation')}</small>`, yrPct(r.rentCost))}
      ${r.gave ? line(L('Vazgeçilen kira (dahil değil)', 'Rent given up (not included)'), `≈ ${m(r.gave)}`) : ''}
      <p class="small muted">${L('Kredi taksitleri hesaba girmez; ev kendi başına ölçülür.', 'Loan repayments are left out; the home is judged on its own.')}${r.months < 12 && !r.full ? ' ' + L('Yarım yıl; yıllığa çevrilmedi.', 'Part of a year; not annualised.') : ''}</p></details>`;
}
/** Amortisman › Yıllar */
function yearsView(p, box, zc) {
  const U = yrUnit(),
    z = yearRows(p, U),
    seg = `<div class="seg inv-seg yr-seg" id="yrUnit">${YR_UNITS.map(u => `<button type="button" data-u="${u}" class="${U === u ? 'on' : ''}">${u}</button>`).join('')}</div>`,
    chart = zc ? `<div class="section-title">${L('Gelir ve harcama', 'Income and spending')} <small class="muted">${zc.unit === 'XAU' ? L('Altın', 'Gold') : zc.unit}</small></div><div class="card">${yearlySVG(zc) || '<p class="small muted">—</p>'}</div>` : '';
  if (z.why || !z.rows.length) {
    box.innerHTML = `${seg}<div class="card empty">${z.why === 'fx' ? L('Alış gününün kuru alınamadı; internet gelince hesaplanır.', 'The purchase-day rate is missing; calculated when online.') : `${L('Yıllık getiri için alış bedeli ve tarihi gerekli.', 'The purchase price and date are needed.')}<br><button type="button" class="btn small" id="yrCost" style="margin-top:10px">${L('Alış bilgileri', 'Purchase details')}</button>`}</div>${chart}`;
  } else {
    const y = z.rows.some(r => r.y === YR.pick[p.id]) ? YR.pick[p.id] : (z.rows.filter(r => r.full).at(-1) || z.rows.at(-1)).y,
      r = z.rows.find(x => x.y === y),
      tile = (l, v, s, c) => `<div><span>${l}</span><b class="${c}">${v}</b><small>${s}</small></div>`,
      sg = v => (v >= 0 ? 'pos' : 'neg');
    box.innerHTML = `${seg}<div class="card yr-card"><div class="yr-tiles">${tile(L('Ortalama', 'Average'), yrPct(z.avg), L('yılda', 'a year'), sg(z.avg))}${z.best ? tile(L('En iyi', 'Best'), yrPct(z.best.real), z.best.y, sg(z.best.real)) : ''}${z.worst ? tile(L('En kötü', 'Worst'), yrPct(z.worst.real), z.worst.y, sg(z.worst.real)) : ''}</div>
      ${yearBarsHTML(z, y)}<div id="yrOne">${yearCardHTML(p, z, r)}</div></div>
      <label class="pj-auto"><input type="checkbox" id="yrEst" ${yrEst() ? 'checked' : ''}> ${L('Değer girilmeyen yılları endeksle tahmin et (taralı)', 'Estimate years without a valuation from the index (hatched)')}</label>
      <p class="small muted">${z.hasValue ? '' : L('Bu eve hiç değer girilmemiş; değerler alış bedelinden yürütüldü. Değer sayfasından bugünkü değeri ekle, doğruluk artar. ', 'No valuation entered; values are carried from the purchase price. Add today’s value on the Value page for better accuracy. ')}${z.miss ? L(`${z.miss} kaydın kuru eksik, katılmadı. `, `${z.miss} entries lack a rate and are left out. `) : ''}${L('Tahmindir, yatırım tavsiyesi değildir.', 'An estimate, not investment advice.')}</p>${chart}`;
    const bars = $('.yr-bars', box),
      center = () => {
        const b = $('.yr-bar.on', bars);
        bars.scrollLeft = b.offsetLeft - bars.clientWidth / 2 + b.clientWidth / 2;
      };
    center();
    $$('[data-yr]', bars).forEach(
      b =>
        (b.onclick = () => {
          YR.pick[p.id] = +b.dataset.yr;
          $$('.yr-bar', bars).forEach(x => (x.classList.toggle('on', x === b), x.setAttribute('aria-selected', x === b)));
          $('#yrOne', box).innerHTML = yearCardHTML(p, z, z.rows.find(x => x.y === +b.dataset.yr));
        }),
    );
    $('#yrEst', box).onchange = e => (store('yrEst', e.target.checked), yearsView(p, box, zc));
  }
  if ($('#yrCost', box)) $('#yrCost', box).onclick = () => purchaseForm(p);
  $$('#yrUnit button', box).forEach(b => (b.onclick = () => (setInvPrefs({ unit: b.dataset.u }), render())));
  Simple.years(z);
}

/* ---------- Genel: barınma hizmeti / vazgeçilen kira ve peşinat kaynağı ---------- */
function shelterHTML(p, z, unit) {
  if (unit === 'XAU') return '';
  const own = useOf(p) === 'own',
    bought = acqOf(p).date,
    list = own ? (bought ? [{ from: bought, to: '' }] : []) : staysOf(p).filter(s => s.kind === 'rel');
  if (!list.length) return own ? `<div class="section-title">${L('Barınma hizmeti', 'Shelter value')}</div><div class="card"><p class="small muted">${L('Bu evde kira ödemeden oturmanın değeri. Alış tarihi ve Değer sayfasındaki piyasa kirası girilince hesaplanır.', 'What living here rent-free is worth. Calculated once the purchase date and the market rent (Value page) are entered.')}</p></div>` : '';
  const r = Market.stayRent(p, list, unit),
    title = own ? L('Barınma hizmeti', 'Shelter value') : L('Vazgeçilen kira', 'Rent given up');
  if (!r || r.unit === null) return `<div class="section-title">${title}</div><div class="card"><p class="small muted">${r ? L('Eski kurlar alınamadı; internet gelince hesaplanır.', 'Past rates are missing; calculated when online.') : L('Değer sayfasından piyasa kirasını ekleyince hesaplanır.', 'Add a market rent on the Value page to calculate this.')}</p></div>`;
  const yrs = {};
  for (const m of r.months) {
    const y = m.k.slice(0, 4);
    yrs[y] = yrs[y] || { v: 0, u: 0, n: 0, est: 0 };
    yrs[y].v += m.v;
    yrs[y].u += m.v * Market.rate(p.currency, unit, m.k + '-15');
    yrs[y].n++;
    if (m.est) yrs[y].est++;
  }
  const estShare = r.local ? r.est / r.local : 0,
    ratio = z.outTotal > 0 ? (z.gotTotal + r.unit) / z.outTotal : null;
  return `<div class="section-title">${title} <small class="muted">${L('tahmini', 'estimate')}</small></div><div class="card" id="shelter">
    <h2 class="big-number">≈ ${fmtUnit(mkRound(r.unit), unit)}</h2>
    <p class="small">${own ? L(`Bu evde oturmayıp benzerini kiralasan bugüne kadar ödeyeceğin kira (${pjSpan(r.months.length)}).`, `Rent you would have paid for a similar home so far (${pjSpan(r.months.length)}).`) : L(`Aile kullanımı süresince alınmayan piyasa kirası (${pjSpan(r.months.length)}).`, `Market rent not collected during family use (${pjSpan(r.months.length)}).`)}</p>
    ${ratio !== null ? `<p class="small">${L(`Bunu da gelir saysan amortisman <b>%${Math.round((z.ratio || 0) * 100)} → %${Math.round(ratio * 100)}</b> olurdu.`, `Counting it as income, payback would be <b>${Math.round((z.ratio || 0) * 100)}% → ${Math.round(ratio * 100)}%</b>.`)}</p>` : ''}
    <details class="more"><summary>${L('Yıl yıl', 'Year by year')}</summary>${Object.entries(yrs).map(([y, x]) => `<div class="spread small"><span>${y}${x.n < 12 ? ` · ${x.n} ${L('ay', 'mo')}` : ''}${x.est ? ` <span class="muted">*</span>` : ''}</span><span>${unit === p.currency ? '' : `${fmtUnit(x.u, unit)} · `}${L('ayda', 'monthly')} ${mkMoney(x.v / x.n, p.currency)}</span></div>`).join('')}${estShare > 0.001 ? `<p class="small muted">* ${L('Bölge kira endeksinin olmadığı aylar: ülke geneli kira endeksiyle, daha kaba tahmin.', 'Months without a regional rent index: a rougher nationwide estimate.')}</p>` : ''}</details>
    <p class="small muted">${L('Gelir kaydı değildir; yukarıdaki toplamlara ve vergiye girmez.', 'Not an income entry; excluded from the totals above and from tax.')}</p></div>`;
}
function fundsCardHTML(p, z, unit, R) {
  const f = p.acq?.funds || [],
    a = acqOf(p),
    today = todayISO(p);
  if (!f.length || !a.date) return '';
  const rows = f.map(x => {
      const g = Market.sourceGrowth(p, x, a.date, today);
      return { x, g, now: g === null ? null : invToday(x.amount * g, p.currency, unit, R) };
    }),
    tot = rows.every(r => r.now !== null) ? rows.reduce((s, r) => s + r.now, 0) : null,
    eq = z.value != null ? z.value - (z.debt || 0) : null;
  return `<div class="section-title">${L('Peşinat orada kalsaydı', 'Had the deposit stayed there')}</div><div class="card" id="fundCard">${rows
    .map(({ x, now }) => `<div class="spread small"><span>${esc(mt(FUND_KINDS[x.kind]).replace(/%/, x.pct != null ? `%${inTxt(x.pct)}` : '%'))}<br><span class="muted">${pjMoney(x.amount, p.currency)} · ${fmtDate(a.date)}</span></span><b>${now === null ? L('veri yok', 'no data') : '≈ ' + fmtUnit(mkRound(now), unit)}</b></div>`)
    .join('')}
    ${tot !== null ? ms('Bugün ederdi|Worth today', '≈ ' + fmtUnit(mkRound(tot), unit)) : ''}${eq !== null ? ms('Evdeki karşılığı (değer − borç)|In the home (value − debt)', fmtUnit(mkRound(eq), unit)) : ''}
    <p class="small muted">${L('Alıştan sonra ödenen taksitler ve gelen kiralar bu kıyasa dahil değildir.', 'Loan repayments and rent since the purchase are not part of this comparison.')}${f.some(x => x.kind === 'tl') ? ' ' + L('Mevduat faizi brüt, stopaj düşülmedi.', 'Deposit interest is gross, before withholding tax.') : ''}${f.some(x => ['usd', 'aud'].includes(x.kind)) ? ' ' + L('Dövize faiz eklenmedi.', 'No interest was added to foreign currency.') : ''}</p></div>`;
}

/* ================= Kirada olsaydım (kendi evimiz) ================= */
const RI_SKIP = ['Faturalar', 'Eşya Alımı', 'Gelir vergisi'];
/** Alıştan bugüne ay ay iki yol. ret: yatırımın yıllık getirisi (%). {why} ya da {pts:[{k, own, rent}], …} */
function rentInstead(p, ret) {
  const a = acqOf(p),
    today = todayISO(p);
  if (!(a.price > 0) || !Mortgage.valid(a.date)) return { why: 'cost' };
  const A = Market.rentAnchors(p);
  if (!A.list.length) return { why: 'rent' };
  const vA = Market.valueAnchors(p),
    costs = acqCostTotal(a),
    paidDown = Money.sum(a.payments, t => t.amount) + Money.sum(a.legacyDeposits, d => +d.amount || 0),
    loans = D.loans.filter(l => l.propertyId === p.id && plans.get(l.id) && !plans.get(l.id).error),
    // Peşinat girilmemişse: bedelden kredinin açılış tutarı düşülür
    borrowed0 = loans.reduce((s, l) => s + (l.opening || l.balance || 0), 0),
    down = paidDown > 0 ? paidDown : Math.max(0, a.price - (a.financed || loans.length ? borrowed0 : 0)),
    loan0 = Math.max(0, a.price - down),
    funds = p.acq?.funds || [],
    fundSum = Math.min(down, funds.reduce((s, f) => s + f.amount, 0)),
    fundScale = funds.length ? fundSum / funds.reduce((s, f) => s + f.amount, 0) : 0,
    m0 = mIdx(a.date),
    m1 = mIdx(today),
    rm = Math.pow(1 + ret / 100, 1 / 12) - 1,
    pay = new Map(),
    debts = [];
  let first = Infinity;
  for (const l of loans) {
    const rows = (plans.get(l.id).rows || []).filter(r => (r.scheduled || r.date) <= today && (r.actual || r.amount > 0));
    for (const r of rows) {
      const k = mIdx(r.scheduled || r.date);
      pay.set(k, (pay.get(k) || 0) + (r.actual ? r.actual.amount : r.amount));
      first = Math.min(first, k);
    }
    debts.push({ rows: rows.map(r => [mIdx(r.scheduled || r.date), r.contract ?? r.balance]), now: loanDebt(l) || 0 });
  }
  const gapMonths = loans.length && Number.isFinite(first) ? Math.max(0, first - m0 - 1) : 0,
    guess = gapMonths > 1 ? pay.get(first) || 0 : 0,
    opex = new Map();
  let opexSum = 0;
  for (const t of D.tx) {
    if (t.propertyId !== p.id || t.type !== 'out' || t.pending || !(t.amount > 0) || t.loanId || Categories.isAcq(t) || t.acqPart || t.category === 'Alış Ödemesi' || Categories.group(t.category, 'out') === 'loan' || RI_SKIP.includes(t.category) || t.date < a.date || t.date > today) continue;
    opex.set(mIdx(t.date), (opex.get(mIdx(t.date)) || 0) + t.amount);
    opexSum += t.amount;
  }
  const debtAt = k => (k >= m1 ? debts.reduce((s, d) => s + d.now, 0) : debts.reduce((s, d) => s + (d.rows.filter(r => r[0] <= k).at(-1)?.[1] ?? NaN), 0));
  let F = down - fundSum + costs,
    rentSum = 0,
    paySum = 0,
    est = false;
  const pts = [],
    push = k => {
      const d = k === m1 ? today : k === m0 ? a.date : mKey(k) + '-15',
        v = k === m0 ? a.price : Market.value(p, d, vA).v,
        // Kredi planı alıştan sonra başlıyorsa aradaki borç doğrusal
        raw = loans.length ? debtAt(k) : 0,
        q = pts.length && Number.isNaN(raw) ? loan0 : Number.isNaN(raw) ? loan0 : raw,
        g = funds.reduce((s, f) => {
          const z = d <= a.date ? 1 : Market.sourceGrowth(p, f, a.date, d);
          return s + f.amount * fundScale * (z ?? Math.pow(1 + ret / 100, (k - m0) / 12));
        }, 0);
      pts.push({ k: mKey(k), own: v - (k === m0 ? loan0 : q), rent: F + g, spent: down + costs + paySum, value: v, debt: k === m0 ? loan0 : q });
    };
  push(m0);
  for (let k = m0 + 1; k <= m1; k++) {
    const r = Market.rent(p, mKey(k) + '-15', A),
      own = (pay.get(k) ?? (k < first ? guess : 0)) + (opex.get(k) || 0);
    if (r.wide) est = true;
    rentSum += r.v;
    paySum += own;
    F = F * (1 + rm) + own - r.v;
    push(k);
  }
  // Net maliyet. Ev: ödenen her şey − evdeki pay (değer − borç). Kira: ödenen kira − yatırımın kazancı.
  // İkisinde de cepten çıkan para aynıdır, o yüzden fark servet farkının tersidir
  for (const x of pts) Object.assign(x, { costOwn: x.spent - x.own, costRent: x.spent - x.rent });
  const z = pts.at(-1);
  return { costOwn: z.costOwn, costRent: z.costRent, gain: z.rent - (down + costs + paySum - rentSum), pts, own: z.own, rent: z.rent, diff: z.own - z.rent, rentNow: Market.rent(p, today, A).v, down, costs, rentSum, paySum, opexSum, months: m1 - m0, est, funds: funds.length > 0, gapMonths, noOpex: !opexSum, noFund: funds.some(f => Market.sourceGrowth(p, f, a.date, today) === null), noValue: !vA.some(x => x.src === 'value'), noLoan: a.financed && !loans.length, value: z.value, debt: z.debt };
}
const RI_C = { own: 'var(--flow)', rent: 'var(--cost)' }; // çizgi renkleri hep aynı, kim kârlı olursa olsun
function rentInsteadChart(p, box, z) {
  const m = v => mkMoney0(v, p.currency);
  lineChart(box, {
    label: L('Ev almanın ve kirada olmanın net maliyeti', 'Net cost of buying and of renting'),
    from: mIdx(z.pts[0].k),
    series: [
      { name: L('Kirada olmak', 'Renting'), color: RI_C.rent, vals: z.pts.map(x => x.costRent), w: 3, end: true },
      { name: L('Ev almak', 'Buying'), color: RI_C.own, vals: z.pts.map(x => x.costOwn), w: 3, end: true },
    ],
    fmt: m,
    short: v => pjShort(v, p.currency),
    extra: i => {
      const d = riDiff(z.pts[i]);
      return `${L('Fark', 'Difference')} ${m(Math.abs(d))} · ${riWinner(d)}`;
    },
  });
}
/** Yuvarlama eksi sayılarda da düzgün */
const mkMoney0 = (v, cur) => (v < 0 ? '−' : '') + mkMoney(Math.abs(v), cur);
/** Ekranda yazan iki yuvarlak rakamın farkı (artı: ev daha pahalıya gelmiş) */
const riDiff = x => Math.sign(x.costOwn) * mkRound(Math.abs(x.costOwn)) - Math.sign(x.costRent) * mkRound(Math.abs(x.costRent));
/** d: ev maliyeti − kira maliyeti */
const riWinner = d => (d > 0 ? L('kirada olmak kârlı', 'renting is better') : L('ev almak kârlı', 'buying is better'));
/** Mortgage sayfasındaki kart; yalnız kendi evimizde */
async function rentInsteadCard(p, box) {
  if (!box || useOf(p) !== 'own') return;
  await ExtraData.load();
  await Market.load();
  if (saWanted(p)) await Market.refreshSA();
  if (p.acq?.funds?.length) await Market.prepareFX(p);
  if (p.acq?.funds?.some(f => f.kind === 'gold') && !ExtraData.goldLast()) await ExtraData.refresh();
  if (!box.isConnected) return;
  const title = L('Kirada olsaydım', 'If I had rented'),
    draw = ret => {
      const z = rentInstead(p, ret);
      if (z.why) {
        box.innerHTML = `<section class="card pj"><div class="chart-head"><h3>${title}</h3>${Insights.help('kirada')}</div><p class="small muted">${L('Bu evi almak mı, benzerini kiralamak mı sana daha ucuza geldi?', 'Has buying this home or renting a similar one cost you less?')}</p><p class="small">${z.why === 'cost' ? L('Önce alış bedeli, tarihi ve peşinat gerekli.', 'The purchase price, date and deposit are needed first.') : L('Önce benzer evlerin kirası gerekli (Değer sayfası).', 'The rent of similar homes is needed first (Value page).')}</p><button type="button" class="btn small" id="riGo">${z.why === 'cost' ? L('Alış bilgileri', 'Purchase details') : L('Benzer evlerin kirası', 'Similar rents')}</button></section>`;
        $('#riGo', box).onclick = () => (z.why === 'cost' ? purchaseForm(p) : compsForm(p));
        return;
      }
      const d = riDiff(z),
        m = v => mkMoney0(v, p.currency),
        near = Math.abs(d) < Math.max(1, Math.abs(z.own)) * 0.03,
        notes = [
          z.noValue ? L('Eve değer girilmemiş; değer alış bedelinden endeksle yürütüldü.', 'No valuation entered; the value is carried from the purchase price by index.') : '',
          z.noLoan ? L('Kredili alım seçili ama kredi girilmemiş; ödemeler eksik.', 'Bought with a loan but no loan is entered; payments are missing.') : '',
          z.gapMonths > 1 ? L(`Kredinin ilk ${z.gapMonths} ayı kayıtlı değil; ilk taksit kadar ödendi sayıldı.`, `The first ${z.gapMonths} months of the loan are not recorded; the first payment is assumed.`) : '',
          z.noOpex ? L('Belediye vergisi, sigorta ve bakım girilmemiş; evde oturmak olduğundan ucuz görünüyor.', 'No council rates, insurance or maintenance entered; owning looks cheaper than it is.') : '',
          z.noFund ? L('Peşinat kaynağının geçmiş fiyatı alınamadı; onun yerine aşağıdaki getiri kullanıldı.', 'Past prices for the deposit source are missing; the return below is used instead.') : '',
          z.est ? L('Kiranın geçmişi kısmen ülke geneli endeksle tahmin edildi.', 'Part of the rent history uses a nationwide index.') : '',
        ].filter(Boolean);
      const tile = (k, l, v) => `<div style="--c:${RI_C[k]}"><span>${l}</span><b>${m(v)}</b></div>`;
      $('#riOut', box).innerHTML = `<p class="small muted">${L('Bugüne kadarki net maliyet', 'Net cost so far')} · ${esc(monthLabel(z.pts[0].k))} – ${L('bugün', 'today')}</p>
        <div class="ri-cost">${tile('rent', L('Kirada olmak', 'Renting'), z.costRent)}${tile('own', L('Ev almak', 'Buying'), z.costOwn)}</div><div id="riChart"></div>
        <div class="pj-res"><b>${near ? L('Bugün ikisi hemen hemen aynı', 'About the same today') : d > 0 ? L(`Kirada olmak ${m(d)} kârlı`, `Renting is ${m(d)} better`) : L(`Ev almak ${m(-d)} kârlı`, `Buying is ${m(-d)} better`)}</b>${near ? `<span class="muted">${L('Fark', 'Difference')} ${m(Math.abs(d))}</span>` : ''}</div>
        ${z.costOwn < 0 || z.costRent < 0 ? `<p class="small muted">${L('Eksi maliyet, o yolun para kazandırdığı anlamına gelir.', 'A negative cost means that path made money.')}</p>` : ''}
        <details class="more"><summary>${L('Nasıl hesaplandı', 'How it is worked out')}</summary>
        <h4>${L('Ev almak', 'Buying')}</h4>${ms('Peşinat ve alış masrafı|Deposit and purchase costs', `${m(z.down)} + ${m(z.costs)}`)}${ms('Bugüne kadar eve ödenen|Paid on the home so far', m(z.paySum))}${ms('Evdeki payın (değer − borç)|Your share of the home (value − debt)', `− (${m(z.value)} − ${m(z.debt)})`)}${ms('Net maliyet|Net cost', m(z.costOwn))}
        <h4>${L('Kirada olmak', 'Renting')}</h4>${ms('Ödeyeceğin kira|Rent you would have paid', m(z.rentSum))}${ms('Eve gitmeyen paranın kazancı|Return on the money not spent on the home', z.gain < 0 ? `+ ${m(-z.gain)}` : `− ${m(z.gain)}`)}${ms('Net maliyet|Net cost', m(z.costRent))}${ms('Benzer evin bugünkü kirası|Similar rent today', rentText(p, z.rentNow))}
        <p class="small muted">${L('Kira yolunda peşinat ve masraf yatırımda kalır; her ay eve ödenenle kira arasındaki fark da eklenir (kira daha pahalıysa düşülür). Faturalar ve eşya iki yolda da aynı olduğu için sayılmaz. Offset’teki para iki tarafa da eklenmedi. Vergi ve satış masrafı yok.', 'On the renting path the deposit and costs stay invested, and the monthly gap between owning and renting is added (or taken off when rent is higher). Bills and furniture are the same either way and left out. Offset savings are not added to either side. No tax or selling costs.')}</p></details>
        ${notes.map(n => `<p class="small late">⚠️ ${esc(n)}</p>`).join('')}`;
      rentInsteadChart(p, $('#riChart', box), z);
    };
  const ret0 = store('riRet')?.[p.id] ?? { AUD: 5, USD: 5, TRY: 35 }[p.currency] ?? 5;
  if (rentInstead(p, ret0).why) return draw(ret0);
  box.innerHTML = `<section class="card pj" id="riCard"><div class="chart-head"><h3>${title}</h3>${Insights.help('kirada')}</div><div id="riOut" aria-live="polite"></div>${pjSlider('ret', `${p.acq?.funds?.length ? L('Aylık farkın yatırım getirisi', 'Return on the monthly gap') : L('Paranın yatırım getirisi', 'Investment return')} <small>% ${L('yılda', 'a year')}</small>`, { min: 0, max: p.currency === 'TRY' ? 80 : 15, step: 0.25, value: ret0, txt: pjNum(ret0) })}<p class="small muted">${L('Getiri bir varsayımdır; sonucu en çok bu değiştirir. Peşinatın gerçek kaynağını Alış bilgilerinden girersen onunla hesaplanır.', 'The return is an assumption and moves the result most. Enter the real source of the deposit in Purchase details to use it instead.')}</p></section>`;
  draw(ret0);
  let raf = 0;
  const go = v => {
    if (!(v >= -50 && v <= 200)) return;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      if (!box.isConnected) return;
      draw(v);
      pjPut(box, 'ret', pjNum(v), v);
    });
    store('riRet', { ...(store('riRet') || {}), [p.id]: v });
  };
  pjBind(box, 'ret', v => go(v), t => {
    const v = parseAmount(t);
    if (Number.isFinite(v)) go(v);
  });
}
