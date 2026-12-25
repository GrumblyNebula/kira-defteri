'use strict';
// Property values, tenant/lease history, tax-only ownership, and actionable notices.
const tr2 = (tr, en) => L(tr, en);
const sectionHead = (p, title, button = '') =>
  '<div class="subhead"><button class="back-btn" id="subBack">‹ ' +
  esc(p.name) +
  '</button><h2>' +
  esc(title) +
  '</h2>' +
  button +
  '</div>';
function subBack() {
  closeProperty();
}
function openSub(view) {
  S.view = view;
  Nav.push();
  render();
  window.scrollTo(0, 0);
}
function valueRows(p) {
  const a = (Array.isArray(p.valuations) ? p.valuations : [])
    .filter(v => Mortgage.valid(v.date) && Number.isFinite(v.amount) && v.amount > 0)
    .map(v => ({ ...v, id: v.id || 'v-' + v.date }));
  if (p.valuation > 0 && Mortgage.valid(p.asof) && !a.some(v => v.date === p.asof))
    a.push({ id: 'v-' + p.asof, date: p.asof, amount: p.valuation });
  return a.sort((a, b) => a.date.localeCompare(b.date));
}
function valueConvert(v, cur, target) {
  if (target === cur) return v.amount;
  const rates = { AUD: 1, ...v.rates };
  return Number.isFinite(rates[cur]) && rates[cur] > 0 && Number.isFinite(rates[target]) && rates[target] > 0
    ? r2((v.amount * rates[cur]) / rates[target])
    : null;
}
async function valueFX(date) {
  try {
    const r = await Rates.forDay(date);
    if (r?.USD > 0 && r?.TRY > 0)
      return { rates: { AUD: 1, USD: r.USD, TRY: r.TRY }, rateDate: r.date, rateSource: r.source };
  } catch {}
  return {};
}
function valueView() {
  const p = propById(S.propOpen);
  if (!p) return subBack();
  const rows = valueRows(p),
    latest = rows.at(-1),
    currency = p.currency;
  const debt = D.loans
    .filter(l => l.propertyId === p.id && !l.closed)
    .reduce((sum, l) => Money.add(sum, loanDebt(l)), 0);
  $('#view').innerHTML =
    sectionHead(p, L('Değer', 'Value')) +
    '<div class="card value-overview"><div class="spread"><span class="muted">' +
    L('Güncel piyasa değeri', 'Current market value') +
    '</span><button class="link" id="valueCost">' +
    L('Alış bilgileri', 'Purchase details') +
    '</button></div>' +
    '<h2 class="big-number">' +
    (latest ? fmtMoney(latest.amount, currency) : '—') +
    '</h2>' +
    (latest
      ? '<div class="value-currencies">' +
        ['AUD', 'TRY', 'USD']
          .filter(c => c !== currency)
          .map(c => '<span>' + fmtMoney(valueConvert(latest, currency, c), c) + '</span>')
          .join('') +
        '</div><p class="small muted">' +
        fmtDate(latest.date) +
        '</p>'
      : '') +
    acqSummaryHTML(p, latest) +
    ms('Güncel tahmini borç|Estimated current debt', fmtMoney(debt, currency)) +
    (latest ? ms('Tahmini öz sermaye|Estimated equity', fmtMoney(latest.amount - debt, currency)) : '') +
    '</div><div id="saBox"></div>' +
    '<div class="spread section-title"><h3>' +
    L('Değerleme geçmişi', 'Valuation history') +
    '</h3><button class="btn primary small" id="valueAdd">+ ' +
    L('Değer ekle', 'Add value') +
    '</button></div>' +
    (rows.length
      ? '<div class="card history-list">' +
        [...rows]
          .reverse()
          .map(
            v =>
              '<button class="history-row" data-v="' +
              esc(v.id) +
              '"><div class="spread"><strong>' +
              fmtDate(v.date) +
              '</strong><strong>' +
              fmtMoney(v.amount, currency) +
              '</strong></div><div class="value-currencies">' +
              ['AUD', 'TRY', 'USD']
                .filter(c => c !== currency)
                .map(c => '<span>' + fmtMoney(valueConvert(v, currency, c), c) + '</span>')
                .join('') +
              '</div>' +
              (v.note ? '<p class="small muted">' + esc(v.note) + '</p>' : '') +
              '<small class="muted">' +
              (v.rateDate
                ? L('Kur', 'FX') + ' · ' + fmtDate(v.rateDate)
                : L('Döviz kuru eksik', 'FX unavailable')) +
              '</small></button>',
          )
          .join('') +
        '</div>'
      : '<div class="card empty">' + L('Henüz değerleme yok', 'No valuations yet') + '</div>') +
    '<button class="btn block" id="valueGraph" ' +
    (rows.length < 2 ? 'disabled' : '') +
    '>' +
    L(S.valueGraph ? 'Grafiği gizle' : 'Grafikle göster', S.valueGraph ? 'Hide chart' : 'Show chart') +
    '</button><div id="valueChart"></div><div id="mkBox"></div>';
  $('#subBack').onclick = subBack;
  const drawMarket = () => {
    if (S.view !== 'value' || !$('#mkBox') || S.propOpen !== p.id) return;
    $('#saBox').innerHTML = saValueHTML(p);
    $('#mkBox').innerHTML = marketCardHTML(p);
    bindMarketCard(p);
  };
  drawMarket();
  ExtraData.load().then(async () => {
    drawMarket();
    // Suburb yeni yazıldıysa tablolar o anda iner
    if (saWanted(p) && (await Market.refreshSA())) drawMarket();
  });
  $('#valueAdd').onclick = () => valueForm(p);
  $('#valueCost').onclick = () => purchaseForm(p);
  fillFx($('#view'));
  if ($('#cgtAdd'))
    $('#cgtAdd').onclick = () => {
      valueForm(p);
      const d = ml('vdate');
      if (d) d.value = residentFrom();
    };
  $$('[data-v]').forEach(
    b =>
      (b.onclick = () =>
        valueForm(
          p,
          rows.find(v => v.id === b.dataset.v),
        )),
  );
  $('#valueGraph').onclick = () => {
    S.valueGraph = !S.valueGraph;
    render();
  };
  if (S.valueGraph && rows.length > 1) drawValueChart(p, rows);
  Simple.value(p, latest, debt);
}
function drawValueChart(p, rows) {
  const cur = S.valueCurrency || p.currency,
    pts = rows
      .map(v => ({ date: v.date, value: valueConvert(v, p.currency, cur) }))
      .filter(v => v.value !== null);
  const root = $('#valueChart');
  root.innerHTML =
    '<div class="card"><div class="seg value-seg">' +
    ['AUD', 'TRY', 'USD']
      .map(c => '<button data-vcur="' + c + '" class="' + (cur === c ? 'on' : '') + '">' + c + '</button>')
      .join('') +
    '</div><div class="value-plot"></div></div>';
  $$('[data-vcur]', root).forEach(
    b =>
      (b.onclick = () => {
        S.valueCurrency = b.dataset.vcur;
        drawValueChart(p, rows);
      }),
  );
  const plot = $('.value-plot', root);
  if (pts.length < 2) {
    plot.textContent = L(
      'Grafik için en az iki geçerli kur kaydı gerekli.',
      'At least two values with exchange rates are required.',
    );
    return;
  }
  const start = Date.parse(rows[0].date),
    end = Date.parse(rows.at(-1).date),
    max = Math.max(...pts.map(v => v.value)) * 1.08 || 1;
  const x = v => 62 + ((Date.parse(v.date) - start) / Math.max(1, end - start)) * 276,
    y = v => 160 - (v.value / max) * 134;
  plot.innerHTML =
    '<div class="spread"><strong>' +
    esc(fmtMoney(pts.at(-1).value, cur)) +
    '</strong><span>' +
    fmtNum((pts.at(-1).value / pts[0].value - 1) * 100) +
    '%</span></div><svg viewBox="0 0 354 190" role="img" aria-label="' +
    esc(L('Değer değişimi', 'Value history')) +
    '">' +
    [0, 1, 2, 3]
      .map(
        i =>
          '<line x1="62" x2="338" y1="' +
          (160 - i * 44) +
          '" y2="' +
          (160 - i * 44) +
          '" stroke="currentColor" opacity=".13"/><text x="57" y="' +
          (164 - i * 44) +
          '" font-size="9" text-anchor="end" fill="currentColor">' +
          esc(
            new Intl.NumberFormat(I18N.locale(), { notation: 'compact', maximumFractionDigits: 1 }).format(
              (max * i) / 3,
            ),
          ) +
          '</text>',
      )
      .join('') +
    rows
      .slice(0, -1)
      .map((v, i) => {
        const a = valueConvert(v, p.currency, cur),
          b = valueConvert(rows[i + 1], p.currency, cur);
        return a !== null && b !== null
          ? '<line stroke="var(--brand)" stroke-width="2.4" x1="' +
              x(v) +
              '" y1="' +
              y({ value: a }) +
              '" x2="' +
              x(rows[i + 1]) +
              '" y2="' +
              y({ value: b }) +
              '"/>'
          : '';
      })
      .join('') +
    pts
      .map(
        v =>
          '<circle fill="var(--brand)" cx="' +
          x(v) +
          '" cy="' +
          y(v) +
          '" r="3.5"><title>' +
          esc(fmtDate(v.date) + ' · ' + fmtMoney(v.value, cur)) +
          '</title></circle>',
      )
      .join('') +
    '<text x="62" y="182" font-size="10" fill="currentColor">' +
    fmtDate(rows[0].date) +
    '</text><text x="338" y="182" font-size="10" text-anchor="end" fill="currentColor">' +
    fmtDate(rows.at(-1).date) +
    '</text></svg>' +
    (pts.length !== rows.length
      ? '<p class="small muted">' +
        L('Eksik kur olan tarihlerde çizgi kesilir.', 'Missing exchange rates leave a gap.') +
        '</p>'
      : '');
}
// ---- Alış (v0.3.0): bedel ve tarih mülkte; ödemeler ve alış masrafları normal kayıt (kendi tarihi, kuru, belgesi) ----
/** Alış kayıtları: peşinat / ödeme (acqPart: payment) ve alış masrafları (acqPart: cost) */
function acqTx(p) {
  return D.tx
    .filter(t => t.propertyId === p.id && !t.pending && (t.acqPart || Categories.isAcq(t)))
    .sort((a, b) => a.date.localeCompare(b.date));
}
function acqOf(p) {
  const a = p.acq && typeof p.acq === 'object' ? p.acq : {},
    tx = acqTx(p);
  return {
    price: a.price ?? p.cost ?? null,
    date: a.date || p.bought || '',
    financed: !!a.financed || (a.financed === undefined && a.loan > 0),
    loan: a.loan ?? null,
    payments: tx.filter(t => t.acqPart === 'payment' || t.category === 'Alış Ödemesi'),
    costs: tx.filter(t => t.acqPart === 'cost' || (t.acqPart !== 'payment' && t.category !== 'Alış Ödemesi')),
    // v0.12 ve öncesi: mülkün içinde saklanan satırlar (kayda dönüştürülmemiş)
    legacyCosts: Array.isArray(a.costs) ? a.costs : [],
    legacyDeposits: Array.isArray(a.deposits) ? a.deposits : [],
    rates: a.rates || null,
    rateDate: a.rateDate || '',
    note: a.note || '',
  };
}
const acqCostTotal = a => Money.add(Money.sum(a.costs, c => +c.amount || 0), Money.sum(a.legacyCosts || [], c => +c.amount || 0));
function residentFrom() {
  const v = store('auResidentFrom');
  return Mortgage.valid(v) ? v : '';
}
/** CGT maliyet tabanı (yol gösterici): mukim olmadan önce alınan mülkte mukimlik günündeki piyasa değeri, sonra alınanda alış bedeli + masraflar */
function cgtBase(p) {
  const a = acqOf(p),
    res = residentFrom();
  if (!a.date || !(a.price > 0)) return null;
  if (res && a.date < res) {
    const v = valueRows(p).find(x => x.date === res);
    return v
      ? { kind: 'resident', date: res, amount: v.amount, aud: valueConvert(v, p.currency, 'AUD') }
      : { kind: 'resident', date: res, missing: true };
  }
  const amount = a.price + acqCostTotal(a);
  return {
    kind: 'cost',
    date: a.date,
    amount,
    aud: a.rates ? valueConvert({ amount, rates: a.rates }, p.currency, 'AUD') : null,
  };
}
function acqSummaryHTML(p, latest) {
  const a = acqOf(p),
    cur = p.currency;
  if (!(a.price > 0)) return ms('Alış bedeli|Purchase price', '—');
  const costs = acqCostTotal(a),
    total = a.price + costs,
    paid = Money.sum(a.payments, t => t.amount),
    base = cgtBase(p),
    res = residentFrom();
  const audAt = a.rates ? valueConvert({ amount: total, rates: a.rates }, cur, 'AUD') : null,
    latestAud = latest ? valueConvert(latest, cur, 'AUD') : null;
  return (
    ms('Alış bedeli|Purchase price', fmtMoney(a.price, cur) + ' · ' + fmtDate(a.date)) +
    '<div class="right">' + fxSpan(a.price, cur, a.date) + '</div>' +
    (costs ? ms('Alış masrafları|Purchase costs', fmtMoney(costs, cur)) : '') +
    ms('Toplam yatırım (bedel + masraflar)|Total investment (price + costs)', fmtMoney(total, cur)) +
    '<div class="right">' + fxSpan(total, cur, a.date) + '</div>' +
    (paid ? ms('Cebimizden ödenen (peşinat / ödeme)|Paid from our pocket', fmtMoney(paid, cur)) : '') +
    (latest
      ? ms(
          'Değer artışı (yerel)|Value change (local)',
          fmtMoney(latest.amount - total, cur) + ' · ' + fmtNum((latest.amount / total - 1) * 100) + '%',
        )
      : '') +
    (latest && audAt != null && latestAud != null && cur !== 'AUD'
      ? ms(
          'Değer artışı (AUD)|Value change (AUD)',
          fmtMoney(latestAud - audAt, 'AUD') + ' · ' + fmtNum((latestAud / audAt - 1) * 100) + '%',
        )
      : '') +
    (base
      ? base.missing
        ? `<div class="alert small">${L(`CGT için ${fmtDate(res)} (AU vergi mukimliği) tarihli piyasa değeri gerekli.`, `CGT needs a market value dated ${fmtDate(res)} (AU tax residency).`)} <button class="link" id="cgtAdd">${L('Değeri gir', 'Enter value')}</button></div>`
        : ms(
            base.kind === 'resident'
              ? 'CGT maliyet tabanı (mukimlik günü değeri)|CGT cost base (value at residency)'
              : 'CGT maliyet tabanı (alış + masraf)|CGT cost base (price + costs)',
            fmtMoney(base.amount, cur) +
              (base.aud != null && cur !== 'AUD' ? ' · ' + fmtMoney(base.aud, 'AUD') : '') +
              ' · ' +
              fmtDate(base.date),
          )
      : '') +
    (!res
      ? `<p class="small muted">${L('AU vergi mukimliği başlangıç tarihini Alış bilgileri ekranında gir; CGT tabanı ona göre hesaplanır.', 'Set your AU tax residency start date in Purchase details; CGT base depends on it.')}</p>`
      : '')
  );
}
/** Alış masrafı türleri (ülkeye göre): gov = devlet (vergi/harç), agent = aracılar, loan = kredi masrafları */
const ACQ_TYPES = {
  TR: [
    ['tapu_harci', 'Tapu harcı', 'gov'],
    ['doner', 'Döner sermaye', 'gov'],
    ['kdv', 'KDV', 'gov'],
    ['emlakci', 'Emlakçı komisyonu', 'agent'],
    ['avukat', 'Avukat', 'agent'],
    ['noter', 'Noter / tercüman', 'agent'],
    ['ekspertiz', 'Ekspertiz (kredi)', 'loan'],
    ['tahsis', 'Kredi tahsis ücreti', 'loan'],
  ],
  US: [
    ['recording', 'Recording fees', 'gov'],
    ['deed_stamp', 'Doc stamp tax (deed)', 'gov'],
    ['title_owner', "Owner's title insurance", 'agent'],
    ['settlement', 'Settlement / closing fee', 'agent'],
    ['title_search', 'Title search', 'agent'],
    ['attorney', 'Attorney', 'agent'],
    ['inspection', 'Home inspection', 'agent'],
    ['survey', 'Survey', 'agent'],
    ['hoa_transfer', 'HOA estoppel / transfer', 'agent'],
    ['agent_fee', "Buyer's agent", 'agent'],
    ['note_stamp', 'Doc stamp tax (note)', 'loan'],
    ['intangible', 'Intangible tax', 'loan'],
    ['title_lender', "Lender's title insurance", 'loan'],
    ['appraisal', 'Appraisal', 'loan'],
    ['origination', 'Loan origination / points', 'loan'],
  ],
  AU: [
    ['stamp', 'Stamp duty', 'gov'],
    ['lto', 'Transfer registration (LTO)', 'gov'],
    ['foreign', 'Foreign ownership surcharge', 'gov'],
    ['conveyancer', 'Conveyancer', 'agent'],
    ['searches', 'Searches', 'agent'],
    ['inspection', 'Building & pest inspection', 'agent'],
    ['buyers_agent', "Buyer's agent", 'agent'],
    ['mortgage_reg', 'Mortgage registration', 'loan'],
    ['lmi', 'LMI (mortgage insurance)', 'loan'],
    ['loan_fee', 'Loan establishment fee', 'loan'],
    ['valuation', 'Valuation (bank)', 'loan'],
  ],
};
const ACQ_GROUPS = { gov: 'Devlet (vergi ve harç)|Government (taxes & fees)', agent: 'Aracılar|Intermediaries', loan: 'Kredi masrafları|Loan costs', other: 'Diğer alış masrafları|Other purchase costs' };
const acqTypesFor = p => ACQ_TYPES[Countries.normalize(p.country)] || [];
function acqTypeInfo(p, key) {
  const x = acqTypesFor(p).find(t => t[0] === key) || Object.values(ACQ_TYPES).flat().find(t => t[0] === key);
  return x ? { key: x[0], label: x[1], group: x[2] } : { key: 'other', label: L('Diğer', 'Other'), group: 'other' };
}
function acqRowHTML(kind, x = {}, p = null) {
  const v = k => esc(x[k] ?? ''),
    types = kind === 'cost' && p ? acqTypesFor(p) : [],
    group = g => types.filter(t => t[2] === g);
  return `<div class="acq-row acq2 acq-${kind}${kind === 'cost' ? ' with-type' : ''}" data-id="${esc(x.id || '')}" ${x.auto ? 'data-auto="1"' : ''}>
    <input class="inp" data-f="date" type="date" value="${v('date')}" aria-label="${L('Tarih', 'Date')}">
    ${
      kind === 'cost'
        ? `<select class="sel" data-f="type" aria-label="${L('Tür', 'Type')}">${['gov', 'agent', 'loan']
            .filter(g => group(g).length)
            .map(g => `<optgroup label="${esc(mt(ACQ_GROUPS[g]))}">${group(g).map(t => `<option value="${t[0]}" ${t[0] === x.type ? 'selected' : ''}>${esc(t[1])}</option>`).join('')}</optgroup>`)
            .join('')}<option value="other" ${!x.type || x.type === 'other' || !types.some(t => t[0] === x.type) ? 'selected' : ''}>${L('Diğer', 'Other')}</option></select>`
        : ''
    }
    <input class="inp" data-f="desc" type="text" autocomplete="off" placeholder="${esc(kind === 'cost' ? L('Açıklama (isteğe bağlı)', 'Description (optional)') : L('Peşinat / ödeme', 'Deposit / payment'))}" value="${v('desc')}">
    <input class="inp" data-f="amount" type="text" inputmode="decimal" autocomplete="off" placeholder="${L('Tutar', 'Amount')}" value="${v('amount')}">
    <button type="button" class="btn small" data-delrow aria-label="${esc(L('Satırı sil', 'Remove row'))}">×</button>
    <div class="acq-fx small muted"></div></div>`;
}
function purchaseForm(p) {
  const a = acqOf(p),
    cur = p.currency,
    loan = D.loans.find(l => l.propertyId === p.id && !l.closed),
    payRows = a.payments.length
      ? a.payments.map(t => ({ id: t.id, date: t.date, desc: t.desc, amount: t.amount }))
      : a.legacyDeposits.length
        ? a.legacyDeposits.map(d => ({ date: d.date || a.date, desc: d.note || '', amount: d.amount }))
        : [{ date: a.date, desc: '', amount: '', auto: true }],
    costRows = a.costs.length
      ? a.costs.map(t => ({ id: t.id, date: t.date, desc: t.desc, amount: t.amount, type: t.acqType || 'other' }))
      : a.legacyCosts.map(c => ({ date: a.date, desc: c.label || '', amount: c.amount }));
  let financed = a.financed || !!loan,
    loanApi = null;
  openModal(
    `<h3>${L('Alış bilgileri', 'Purchase details')} · ${esc(p.name)} <span class="tag">${esc(cur)}</span></h3><div class="mlform">
  <div class="fields2">${field('aPrice', 'Alış bedeli (' + cur + ')|Purchase price (' + cur + ')', a.price ?? '') + field('aDate', 'Alış tarihi|Purchase date', a.date, 'date')}</div>
  <div class="right small muted" id="aPriceFx"></div>
  <div class="seg" id="aPay"><button type="button" data-pay="cash">${L('Peşin alım', 'Cash purchase')}</button><button type="button" data-pay="loan">${L('Kredili alım', 'With a loan')}</button></div>
  <section class="formgroup"><h4>${L('Cebimizden ödenen (peşinat / ödemeler)', 'Paid from our pocket (deposit / payments)')}</h4>
    <p class="small muted" id="aPayHint"></p>
    <div id="acq_payment">${payRows.map(x => acqRowHTML('payment', x)).join('')}</div>
    <button type="button" class="btn small" data-addrow="payment">+ ${L('Ödeme', 'Payment')}</button></section>
  ${fundsHTML(p)}
  <section class="formgroup"><h4>${L('Alış masrafları', 'Purchase costs')}</h4>
    <p class="small muted">${L('Sadece devlete, aracılara ve bankaya alış için ödenenler (türünü seç). Tadilat, eşya, DASK/sigorta ve satışta paylaştırılan vergi/aidat normal gider olarak kaydedilir.', 'Only what was paid to government, intermediaries and the bank for the purchase (pick a type). Renovation, furniture, insurance and settlement adjustments are recorded as normal expenses.')}</p>
    <div id="acq_cost">${costRows.map(x => acqRowHTML('cost', x, p)).join('')}</div>
    <button type="button" class="btn small" data-addrow="cost">+ ${L('Masraf', 'Cost')}</button></section>
  <section class="formgroup" id="aLoanBox"><h4>${L('Kredi', 'Loan')}</h4>
    ${
      loan
        ? loanCardHTML(p, loan) + `<div class="row"><button type="button" class="btn" id="aLoanEdit">${L('Krediyi düzenle', 'Edit loan')}</button><button type="button" class="btn" id="aLoanPage">Mortgage</button></div>`
        : `<p class="small muted">${L('Mortgage sayfasındaki formun aynısı. Alışla birlikte kaydedilir; boş bırakırsan sonra Mortgage sayfasından girersin.', 'Same form as the Mortgage page. Saved together with the purchase; leave it empty to enter it later on the Mortgage page.')}</p><div id="acqLoan"></div>`
    }</section>
  ${field('aNote', 'Not|Note', a.note, 'text')}
  <section class="formgroup"><h4>${L('AU vergi mukimliği', 'AU tax residency')}</h4>${field('aRes', 'Mukimlik başlangıcı (tüm mülkler için)|Residency start (all properties)', residentFrom(), 'date')}<p class="small muted">${L('Bu tarihten önce alınan mülklerde CGT maliyet tabanı, bu günkü piyasa değeridir (yol gösterici; muhasebecine teyit ettir). Tarih bu cihazda saklanır.', 'For properties bought before this date the CGT cost base is the market value on this date (guidance; confirm with your accountant). Stored on this device.')}</p></section>
  <div id="acq_sum" class="mlpreview"></div>
  <div class="row formfoot">${mb('exit', 'Vazgeç|Cancel') + mb('ok', 'Kaydet|Save', 'primary')}</div></div>`,
    root => {
      const num = v => {
        v = String(v ?? '').trim();
        return v === '' ? null : parseAmount(v);
      };
      const rowsOf = kind =>
        $$(`#acq_${kind} .acq-row`, root).map(r => ({
          el: r,
          id: r.dataset.id || '',
          date: $('[data-f="date"]', r).value,
          desc: $('[data-f="desc"]', r).value.trim(),
          type: $('[data-f="type"]', r)?.value || '',
          amount: num($('[data-f="amount"]', r).value),
        }));
      const fxTimers = new WeakMap();
      const rowFx = r => {
        clearTimeout(fxTimers.get(r.el));
        fxTimers.set(
          r.el,
          setTimeout(async () => {
            const box = $('.acq-fx', r.el);
            if (!(r.amount > 0) || !Mortgage.valid(r.date)) return (box.textContent = '');
            const v = await FX.all(r.amount, cur, r.date);
            box.textContent = FX.CURS.filter(c => c !== cur && v[c] != null)
              .map(c => '≈ ' + fmtMoney(Math.round(v[c]), c).replace(/[,.]00(?=\D*$)/, ''))
              .join(' · ') + (r.date ? ' · ' + L('o günün kuruyla', 'at that day’s rate') : '');
          }, 350),
        );
      };
      const setPay = m => {
        financed = m === 'loan';
        // Peşin iken bedelden kendiliğinden dolan tutar krediliye geçince silinir (peşinat elle yazılır)
        const autoRow = $('#acq_payment .acq-row[data-auto="1"]', root);
        if (financed && autoRow) $('[data-f="amount"]', autoRow).value = '';
        $$('#aPay button', root).forEach(b => b.classList.toggle('on', b.dataset.pay === m));
        $('#aLoanBox', root).hidden = !financed;
        $('#aPayHint', root).textContent = financed
          ? L('Kredili alımda buraya peşinatı yaz. Kredinin satıcıya ödediği kısım buraya yazılmaz; kredi taksitleri ayrıca sayılır.', 'With a loan, enter the deposit here. The part the loan paid to the seller is not entered; loan repayments are counted separately.')
          : L('Peşin alımda bedelin tamamını yaz (birden fazla ödemeyse tarihleriyle ayrı satırlar).', 'For a cash purchase enter the full price (separate dated rows if paid in parts).');
        if (financed && !loan && !loanApi && $('#acqLoan', root))
          loanEdit(p, null, {
            mount: $('#acqLoan', root),
            prefill: { a_start: mv('aDate') || '', v_asof: mv('aDate') || todayISO(p) },
            onReady: api => (loanApi = api),
          });
        autoFill();
        sum();
      };
      // Peşin alımda dokunulmamış ilk ödeme satırı bedeli ve tarihi kendiliğinden alır
      const autoFill = () => {
        const r = $('#acq_payment .acq-row[data-auto="1"]', root);
        if (!r) return;
        if (!$('[data-f="date"]', r).value || r.dataset.autoDate) {
          $('[data-f="date"]', r).value = mv('aDate');
          r.dataset.autoDate = '1';
        }
        if (!financed) $('[data-f="amount"]', r).value = mv('aPrice');
      };
      const sum = async () => {
        const price = num(mv('aPrice')),
          date = mv('aDate'),
          pay = rowsOf('payment'),
          cost = rowsOf('cost');
        pay.concat(cost).forEach(rowFx);
        const costs = Money.sum(cost, r => r.amount || 0),
          paid = Money.sum(pay, r => r.amount || 0);
        let h = '';
        if (price) h += ms('Alış bedeli|Purchase price', fmtMoney(price, cur));
        if (costs) h += ms('Alış masrafları|Purchase costs', fmtMoney(costs, cur));
        if (price) h += ms('Toplam yatırım|Total investment', fmtMoney(price + costs, cur)) + '<div class="right small muted" id="sumFx"></div>';
        if (paid) h += ms('Cebimizden ödenen|Paid from our pocket', fmtMoney(paid, cur));
        if (financed && price && paid) h += ms('Krediyle ödenen (kalan)|Paid by the loan (rest)', fmtMoney(Math.max(0, price - paid), cur));
        // Peşinat + kredi = bedel mi?
        const borrowed = !financed ? null : loan ? (loanModel(loan) === 'annuity' ? loan.balance : null) : num(ml('a_balance')?.value);
        const tot = Money.add(paid, borrowed || 0);
        if (price && paid && (borrowed > 0 || !financed)) {
          const diff = Money.add(tot, -price),
            left = financed ? `${fmtMoney(paid, cur)} + ${fmtMoney(borrowed, cur)} = ${fmtMoney(tot, cur)}` : fmtMoney(paid, cur);
          h +=
            Math.abs(diff) < 0.01
              ? `<p class="small pos">${left} ✓</p>`
              : `<p class="small late">⚠️ ${financed ? L('Peşinat + kredi', 'Deposit + loan') : L('Ödemeler', 'Payments')}: ${left}. ${diff > 0 ? L(`Alış bedelinden ${fmtMoney(diff, cur)} fazla.`, `${fmtMoney(diff, cur)} more than the price.`) : L(`Alış bedelinden ${fmtMoney(-diff, cur)} eksik.`, `${fmtMoney(-diff, cur)} less than the price.`)}</p>`;
        }
        $('#acq_sum', root).innerHTML = h;
        if (price && Mortgage.valid(date)) {
          const v = await FX.all(price, cur, date),
            t = await FX.all(price + costs, cur, date),
            line = x => FX.CURS.filter(c => c !== cur && x[c] != null).map(c => '≈ ' + fmtMoney(Math.round(x[c]), c).replace(/[,.]00(?=\D*$)/, '')).join(' · ');
          $('#aPriceFx', root).textContent = line(v) ? line(v) + ' · ' + L('alış günü kuruyla', 'at purchase-day rate') : '';
          $('#sumFx', root) && ($('#sumFx', root).textContent = line(t));
        } else $('#aPriceFx', root).textContent = '';
      };
      const bindRows = () =>
        $$('[data-delrow]', root).forEach(
          b =>
            (b.onclick = () => {
              b.closest('.acq-row').remove();
              sum();
            }),
        );
      $$('[data-addrow]', root).forEach(
        b =>
          (b.onclick = () => {
            $('#acq_' + b.dataset.addrow, root).insertAdjacentHTML('beforeend', acqRowHTML(b.dataset.addrow, { date: mv('aDate') }, p));
            bindRows();
            sum();
          }),
      );
      $$('#aPay button', root).forEach(b => (b.onclick = () => setPay(b.dataset.pay)));
      // Dinleyiciler formun kendisine bağlanır (pencere kutusu bütün formlarda ortak; oraya bağlanırsa sonraki formlara sızar)
      const form = $('.mlform', root);
      form.addEventListener('input', e => {
        const r = e.target.closest('.acq-row');
        if (r) {
          delete r.dataset.auto;
          delete r.dataset.autoDate;
        }
        if (e.target.id === 'ml_aPrice' || e.target.id === 'ml_aDate') autoFill();
        if (!e.target.closest('#acqLoan')) sum();
      });
      // Alış tarihi değişince eski alış tarihini taşıyan ödeme/masraf satırları da taşınır (kurları kayıtta yenilenir)
      let lastDate = a.date;
      form.addEventListener('change', e => {
        if (e.target.id === 'ml_aDate') {
          autoFill();
          const d = mv('aDate');
          if (Mortgage.valid(d)) {
            if (lastDate) for (const i of $$('.acq-row [data-f="date"]', root)) if (i.value === lastDate) i.value = d;
            lastDate = d;
          }
        }
        if (!e.target.closest('#acqLoan') || e.target.id === 'ml_a_balance') sum();
      });
      bindRows();
      bindFunds(root);
      setPay(financed ? 'loan' : 'cash');
      fillFx(root);
      $('#aLoanEdit', root) && ($('#aLoanEdit', root).onclick = () => loanEdit(p, loan));
      $('#aLoanPage', root) &&
        ($('#aLoanPage', root).onclick = () => {
          closeModal();
          openSub('mortgage');
        });
      mc('exit', requestCloseModal);
      mc('ok', async () => {
        const bad = m => {
          throw Error(m);
        };
        const price = num(mv('aPrice')),
          date = mv('aDate'),
          today = todayISO(p),
          pay = rowsOf('payment').filter(r => r.amount !== null || r.desc),
          cost = rowsOf('cost').filter(r => r.amount !== null || r.desc);
        if (price !== null && !(price > 0)) bad(L('Alış bedelini kontrol et.', 'Check purchase price.'));
        if (date && (!Mortgage.valid(date) || date > today)) bad(L('Alış tarihini kontrol et.', 'Check purchase date.'));
        for (const r of pay.concat(cost)) {
          if (!(r.amount > 0)) bad(L('Satırlarda tutar sıfırdan büyük olmalı.', 'Row amounts must be greater than zero.'));
          if (!Mortgage.valid(r.date) || r.date > today) bad(L('Satırlardaki tarihleri kontrol et.', 'Check the row dates.'));
        }
        for (const r of cost) if (!r.desc) r.desc = r.type && r.type !== 'other' ? acqTypeInfo(p, r.type).label : '';
        if (cost.some(r => !r.desc)) bad(L('"Diğer" türündeki masrafın adını yaz.', 'Name each "Other" cost.'));
        const early = date ? D.tx.filter(t => t.propertyId === p.id && !Categories.isAcq(t) && !t.pending && t.date < date) : [];
        if (early.length && date !== a.date && !window.confirm(L(`${early.length} gelir/gider kaydı yeni alış tarihinden (${fmtDate(date)}) önce kalıyor. Yine de kaydedilsin mi?`, `${early.length} entries are dated before the new purchase date. Save anyway?`))) return;
        const funds = readFunds(root);
        const res = mv('aRes');
        if (res && !Mortgage.valid(res)) bad(L('Mukimlik tarihini kontrol et.', 'Check residency date.'));
        // Gömülü kredi formu: doldurulduysa önce doğrula (hatalıysa hiçbir şey kaydedilmez)
        let loanFilled = false;
        if (financed && loanApi) {
          loanFilled = ['a_balance', 'v_balance'].some(k => ml(k) && mv(k).trim());
          if (loanFilled) loanApi.check();
        }
        store('auResidentFrom', res || null);
        const fresh = propById(p.id),
          oldA = acqOf(fresh),
          fx = oldA.date === date && oldA.rates ? { rates: oldA.rates, rateDate: oldA.rateDate } : date ? await valueFX(date) : {};
        // Kayıtlar: değişenler güncellenir, yeniler eklenir, çıkarılanlar silinir (eki varsa buluttan da)
        const existing = new Map(acqTx(fresh).map(t => [t.id, t])),
          keep = new Set(),
          records = [];
        for (const [kind, rows] of [
          ['payment', pay],
          ['cost', cost],
        ])
          for (const r of rows) {
            const prev = r.id && existing.get(r.id),
              id = prev ? prev.id : uid();
            keep.add(id);
            const same = prev && prev.date === r.date && prev.amount === r.amount && prev.desc === (r.desc || prev.desc) && prev.acqPart === kind && (kind !== 'cost' || (prev.acqType || 'other') === (r.type || 'other'));
            if (same) continue;
            const rate = prev && prev.date === r.date && prev.rate ? { rate: prev.rate, source: prev.rateSource, rateDate: prev.rateDate } : await Rates.get(cur, r.date);
            records.push({
              ...(prev || {}),
              id,
              type: 'out',
              propertyId: p.id,
              currency: cur,
              date: r.date,
              category: kind === 'payment' ? 'Alış Ödemesi' : 'Alış Masrafı',
              desc: r.desc || (kind === 'payment' ? (financed ? L('Peşinat', 'Deposit') : L('Alış ödemesi', 'Purchase payment')) : L('Alış masrafı', 'Purchase cost')),
              amount: r.amount,
              acqPart: kind,
              ...(kind === 'cost' ? { acqType: r.type || 'other' } : {}),
              pending: false,
              rate: rate ? rate.rate : null,
              rateSource: rate ? rate.source : '',
              rateDate: rate ? rate.rateDate : '',
              createdBy: prev?.createdBy || who(),
              updatedAt: Date.now(),
            });
          }
        for (const t of existing.values()) if (!keep.has(t.id)) records.push({ ...t, deleted: true, updatedAt: Date.now() });
        await save('props', {
          ...fresh,
          cost: price,
          bought: date,
          acq: { price, date, financed, note: mv('aNote').trim(), rates: fx.rates || null, rateDate: fx.rateDate || '', ...(funds.length ? { funds } : {}) },
        });
        if (records.length) await DB.insertAll('tx', records, { replace: true });
        if (loanFilled) await loanApi.save();
        await loadAll();
        Sync.schedule();
        closeModal();
        toast(L('Alış bilgileri kaydedildi', 'Purchase saved'));
        render();
      });
      sum();
    },
  );
}
function valueForm(p, old) {
  openModal(
    '<h3>' +
      L(old ? 'Değerlemeyi düzenle' : 'Yeni değerleme', old ? 'Edit valuation' : 'New valuation') +
      '</h3><div class="mlform"><div class="fields2">' +
      field('vdate', 'Değerleme tarihi|Valuation date', old?.date || todayISO(), 'date') +
      field('vamount', 'Piyasa değeri|Market value', old?.amount ?? '') +
      '</div>' +
      field('vnote', 'Kaynak / not|Source / note', old?.note || '', 'text') +
      '<p class="small muted">' +
      L(
        'Tarihsel kur saklanır; kur alınamazsa daha sonra tamamlayabilirsiniz.',
        'Historical exchange rates are saved; missing rates can be filled later.',
      ) +
      '</p><div class="row formfoot">' +
      (old ? mb('vdelete', 'Sil|Delete', 'danger') : '') +
      mb('exit', 'Vazgeç|Cancel') +
      mb('ok', 'Kaydet|Save', 'primary') +
      '</div></div>',
    () => {
      mc('exit', requestCloseModal);
      async function persist(rows) {
        rows.sort((a, b) => a.date.localeCompare(b.date));
        const v = rows.at(-1);
        await save('props', {
          ...propById(p.id),
          valuations: rows,
          valuation: v?.amount ?? null,
          asof: v?.date ?? '',
        });
        closeModal();
        render();
      }
      if (old)
        mc('vdelete', async () => {
          if (confirm(L('Değerleme silinsin mi?', 'Delete valuation?')))
            await persist(valueRows(propById(p.id)).filter(v => v.id !== old.id));
        });
      mc('ok', async () => {
        const date = mv('vdate'),
          amount = mn('vamount');
        if (!Mortgage.valid(date) || date > todayISO() || !(amount > 0) || !Number.isFinite(amount))
          throw Error(L('Geçerli tarih ve pozitif değer girin.', 'Enter a valid date and positive amount.'));
        const rows = valueRows(propById(p.id)).filter(v => v.id !== old?.id);
        if (rows.some(v => v.date === date))
          throw Error(
            L('Bu tarihte değerleme var; o satırı düzenleyin.', 'A valuation exists for that date.'),
          );
        const fx =
          old?.date === date && old.rates
            ? { rates: old.rates, rateDate: old.rateDate, rateSource: old.rateSource }
            : await valueFX(date);
        rows.push({ id: old?.id || uid(), date, amount, note: mv('vnote').trim(), ...fx });
        await persist(rows);
      });
    },
  );
}
// Existing v0.11.1 lease fields are read without modifying prior data.
function leaseData(p, raw = D.recurring) {
  if (Array.isArray(p.leases)) return { leases: p.leases, tenants: p.tenants || [] };
  const r = raw.find(x => x.id === 'lease_' + p.id);
  if (!p.tenant && !p.from && !r) return { leases: [], tenants: [] };
  const id = 'tenant-' + p.id,
    from = Mortgage.valid(p.from) ? p.from : r?.start ? r.start + '-01' : '',
    to = Mortgage.valid(p.to) ? p.to : r?.end ? Mortgage.month(r.end + '-01', 1, 1) : '';
  return {
    tenants: [
      {
        id,
        name: p.tenant || L('Eski kiracı', 'Legacy tenant'),
        fields: [],
        deposits:
          p.deposit > 0
            ? [
                {
                  id: 'legacy-dep',
                  date: from || todayISO(),
                  amount: p.deposit,
                  kind: 'received',
                  note: L('Önceki bakiye', 'Previous balance'),
                },
              ]
            : [],
      },
    ],
    leases: [
      {
        id: 'legacy-' + p.id,
        tenantId: id,
        from,
        to: !p.to && r?.end ? addDays(to, -1) : to,
        day: r?.day || 1,
        rents: r?.amount > 0 ? [{ date: from || todayISO(), amount: r.amount }] : [],
        track: r?.start && r.start > from.slice(0, 7) ? r.start + '-01' : from,
        recId: r?.id || 'lease_' + p.id,
        auto: !!r && r.active !== false,
        legacy: true,
      },
    ],
  };
}
function leaseEnd(c) {
  return c.ended || c.to || '9999-12-31';
}
function rentAt(c, date) {
  return (
    [...(c.rents || [])]
      .filter(r => r.date <= date)
      .sort((a, b) => a.date.localeCompare(b.date))
      .at(-1)?.amount ?? 0
  );
}
function leaseRules(props, raw) {
  const all = [];
  for (const p of props) {
    const { leases, tenants } = leaseData(p, raw);
    for (const c of leases) {
      if (!c.recId) continue;
      const old = raw.find(r => r.id === c.recId),
        end = leaseEnd(c);
      all.push({
        ...old,
        id: c.recId,
        propertyId: p.id,
        leaseId: c.id,
        lease: c,
        type: 'in',
        category: 'Kira',
        desc: L('Kira', 'Rent'),
        day: c.day || 1,
        // Kirada ay = ait olduğu kira ayı (yattığı ay değil)
        start: c.from ? leaseFirstKey(c) : '9999-12',
        end: end === '9999-12-31' || !c.from ? '' : leaseLastPeriod(c),
        amount: rentAt(c, todayISO()) || c.rents?.[0]?.amount || 0,
        active: !!c.auto && isRental(p) && !p.archived && !!c.from,
      });
    }
  }
  return [...raw.filter(r => !all.some(a => a.id === r.id)), ...all];
}
function recurrenceAt(r, k) {
  const [y, m] = k.split('-').map(Number),
    date = k + '-' + pad(Math.min(r.day || 1, lastDay(y, m)));
  if (r.active === false || (r.start && k < r.start) || (r.end && k > r.end) || (r.skips || []).includes(k))
    return null;
  if (r.leaseId) {
    const x = rentPeriod(r.lease, k);
    return x && !x.stub && x.amount > 0 ? { r: { ...r, amount: x.amount }, date: x.due } : null;
  }
  // Yılda bir (DASK, emlak vergisi): başlangıç ayının yıl dönümleri
  if (r.freq === 'year' && r.start && k.slice(5) !== r.start.slice(5)) return null;
  const amount = recAmount(r, k);
  return { r: amount === r.amount ? r : { ...r, amount }, date };
}
/** Tekrarlayanın o aydaki tutarı: "şu aydan itibaren" satırlarının en sonuncusu, yoksa ilk tutar */
function recAmount(r, k) {
  const s = (r.steps || []).filter(x => x.from <= k).sort((a, b) => a.from.localeCompare(b.from)).at(-1);
  return s ? s.amount : r.amount;
}
/* ---------- Kira ayları ----------
   Sözleşme, başlangıç gününden itibaren birer aylık dönemlere bölünür. Her dönemin
     key : kiranın ait olduğu ay (YYYY-MM) → kayıttaki recurPeriod
     due : paranın yatması beklenen gün
   Peşinde (varsayılan) para dönem başlarken yatar: 1'inde başlayan kontratta 31.05 de 01.06 da Haziran kirasıdır.
   Peşin değilse dönem bitince yatar: aynı ödemeler Mayıs kirasıdır. */
const addMonthKey = (k, n) => addMonthsISO(k + '-01', n).slice(0, 7);
const monthDiff = (a, b) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7));
/** Dönem ayın 28'i ve sonrasında başlıyorsa ya da kirası ertesi ayın başında yatıyorsa (25'inde girip 1'inde ödeyen) ertesi ayın adını alır */
const leaseKeyOffset = c => {
  const sd = +c.from.slice(8, 10),
    day = c.day || 1;
  return sd >= 28 || (day < sd && (sd - day + 31) % 31 > 7) ? 1 : 0;
};
const leaseFirstKey = c => addMonthKey(c.from.slice(0, 7), leaseKeyOffset(c));
function rentDue(c, i) {
  const sd = +c.from.slice(8, 10),
    day = c.day || 1,
    start = addMonthsISO(c.from, c.prepaid === false ? i + 1 : i),
    gap = (sd - day + 31) % 31; // ödeme günü dönem başından kaç gün önce
  if (!gap) return start;
  const shift = gap <= 7 ? (day < sd ? 0 : -1) : day > sd ? 0 : 1,
    k = addMonthKey(start.slice(0, 7), shift);
  return k + '-' + pad(Math.min(day, lastDay(+k.slice(0, 4), +k.slice(5, 7))));
}
/** Sözleşmenin k ayına ait kira dönemi. stub: sonda birkaç gün sarkan parça (kira beklenmez) */
function rentPeriod(c, k) {
  if (!c?.from) return null;
  const i = monthDiff(leaseFirstKey(c), k),
    end = leaseEnd(c);
  if (i < 0) return null;
  const start = addMonthsISO(c.from, i);
  if (start > end) return null;
  const due = rentDue(c, i),
    stub = i > 0 && addDays(start, 6) > end;
  let amount = rentAt(c, c.prepaid !== false && due > start ? due : start);
  // Fesihte son ayın kirası kısmi alındıysa o tutar, hiç alınmadıysa 0 (beklenmez)
  if (c.ended && c.reason === 'terminated' && Number.isFinite(c.lastRent) && k === leaseLastPeriod(c)) amount = c.lastRent;
  return { i, key: k, start, due, stub, amount };
}
/** Sözleşmenin son kira ayı (YYYY-MM); sonda sarkan birkaç gün sayılmaz */
function leaseLastPeriod(c) {
  const end = leaseEnd(c),
    k0 = leaseFirstKey(c);
  let i = Math.max(0, monthDiff(c.from.slice(0, 7), end.slice(0, 7)));
  while (i > 0 && addDays(addMonthsISO(c.from, i), 6) > end) i--;
  return addMonthKey(k0, i);
}
/** Bu günde yatan para hangi ayın kirası? Vadesi en yakın dönem; hiçbirine yakın değilse '' */
function rentKeyOfDate(c, date) {
  const g = monthDiff(leaseFirstKey(c), date.slice(0, 7));
  let best = '',
    min = 21;
  for (let i = Math.max(0, g - 2); i <= g + 2; i++) {
    const x = rentPeriod(c, addMonthKey(leaseFirstKey(c), i));
    if (!x) continue;
    const d = Math.abs(Date.parse(date) - Date.parse(x.due)) / 864e5;
    if (d < min) [min, best] = [d, x.key];
  }
  return best;
}
/** Kayıtlı kiraların ay etiketleri topluca kaç ay kaymalı: önce sözleşme dışında en az kayıt kalsın, sonra çoğunluğun vadesine uysun.
 *  byDate: yalnız yattıkları güne bak ("peşin" kutusu değişince) */
function rentShift(c, rows, byDate = false) {
  if (!rows.length) return 0;
  const votes = new Map([[0, 0]]);
  for (const t of rows) {
    const k = rentKeyOfDate(c, t.date),
      s = k ? monthDiff(t.recurPeriod, k) : null;
    if (s !== null && Math.abs(s) <= 1) votes.set(s, (votes.get(s) || 0) + 1);
  }
  const out = s => (byDate ? 0 : 1) && rows.filter(t => !rentPeriod(c, addMonthKey(t.recurPeriod, s))).length;
  return [0, 1, -1].map(s => ({ s, o: out(s), v: votes.get(s) || 0 })).sort((a, b) => a.o - b.o || b.v - a.v || Math.abs(a.s) - Math.abs(b.s))[0].s;
}
async function propertyCommit(p, records = []) {
  await guardEntries(records);
  await new Promise((resolve, reject) => {
    const tx = DB.db.transaction(['props', 'tx'], 'readwrite');
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || Error('Transaction failed'));
    tx.objectStore('props').put({ ...p, updatedAt: Date.now() });
    for (const r of records) tx.objectStore('tx').put(r);
  });
  await loadAll();
  Sync.schedule();
  GoogleRem.schedule();
}
/** Kiracının kişileri: birden fazla kişi aynı sözleşmede olabilir (eski kayıtlarda tek kişi) */
function tenantPeople(t) {
  if (!t) return [];
  return Array.isArray(t.people) && t.people.length ? t.people : [{ id: t.id, name: t.name, fields: t.fields || [] }];
}
const joinTenantNames = people => people.map(x => x.name.trim()).filter(Boolean).join(' & ');
function tenantForm(p, t) {
  if (!t) return;
  const people = tenantPeople(t);
  openModal(
    '<h3>' +
      L('Kiracı bilgileri', 'Tenant details') +
      '</h3><div class="mlform"><div id="tpList"></div><button id="tpAdd" class="btn block">+ ' +
      L('Kiracı ekle', 'Add tenant') +
      '</button>' +
      '<label class="fld"><span>' + L('Not (ör. pet deposit ayrı, depozito 3 taksit)', 'Note (e.g. separate pet deposit)') + '</span><textarea class="inp" id="ml_tenantNote" rows="3" maxlength="3000">' + esc(t.note || '') + '</textarea></label>' +
      '<div class="row formfoot">' +
      mb('exit', 'Vazgeç|Cancel') +
      mb('ok', 'Kaydet|Save', 'primary') +
      '</div></div>',
    () => {
      const fieldRow = (box, f = { name: '', value: '' }) => {
        const el = document.createElement('div');
        el.className = 'custom-field';
        el.innerHTML =
          '<input class="inp custom-key" placeholder="' + L('Alan adı (ör. Telefon)', 'Field (e.g. Phone)') + '" aria-label="' + L('Alan adı', 'Field name') + '" value="' + esc(f.name) +
          '"><input class="inp custom-value" placeholder="' + L('Bilgi', 'Value') + '" aria-label="' + L('Bilgi', 'Value') + '" value="' + esc(f.value) +
          '"><button class="btn small" aria-label="' + L('Kaldır', 'Remove') + '">×</button>';
        $('.tp-fields', box).append(el);
        $('button', el).onclick = () => {
          el.remove();
          $('#modalBody').dataset.dirty = '1';
        };
      };
      const renumber = () =>
        $$('.tp-person').forEach((b, i, all) => {
          $('.tp-no', b).textContent = all.length > 1 ? L(`${i + 1}. kiracı`, `Tenant ${i + 1}`) : L('Kiracı', 'Tenant');
          $('.tp-del', b).hidden = all.length < 2;
        });
      const person = (x = { id: uid(), name: '', fields: [] }) => {
        const box = document.createElement('div');
        box.className = 'tp-person card';
        box.dataset.id = x.id;
        box.innerHTML =
          '<div class="spread"><strong class="tp-no"></strong><button class="link tp-del">' + L('Kaldır', 'Remove') + '</button></div>' +
          '<label class="fld"><span>' + L('Ad soyad', 'Full name') + '</span><input class="inp tp-name" type="text" autocomplete="off" value="' + esc(x.name) + '"></label>' +
          '<div class="tp-fields"></div><button class="btn small tp-field">+ ' + L('Alan ekle (telefon, e-posta…)', 'Add field (phone, e-mail…)') + '</button>';
        $('#tpList').append(box);
        (x.fields || []).forEach(f => fieldRow(box, f));
        $('.tp-field', box).onclick = () => fieldRow(box);
        $('.tp-del', box).onclick = () => {
          box.remove();
          renumber();
          $('#modalBody').dataset.dirty = '1';
        };
        renumber();
      };
      people.forEach(x => person(x));
      $('#tpAdd').onclick = () => person();
      mc('exit', requestCloseModal);
      mc('ok', async () => {
        const list = $$('.tp-person').map(b => ({
          id: b.dataset.id,
          name: $('.tp-name', b).value.trim().replace(/\s+/g, ' '),
          fields: $$('.custom-field', b)
            .map(el => ({ name: $('.custom-key', el).value.trim(), value: $('.custom-value', el).value.trim() }))
            .filter(f => f.name || f.value),
        }));
        if (!list.length || list.some(x => !x.name) || list.some(x => x.fields.some(f => !f.name)))
          throw Error(L('Her kiracının adı ve alan başlıkları gerekli.', 'Each tenant needs a name and field labels.'));
        const name = joinTenantNames(list),
          fresh = propById(p.id),
          d = leaseData(fresh);
        await save('props', {
          ...fresh,
          leases: d.leases,
          tenants: d.tenants.map(x =>
            x.id === t.id ? { ...x, name, fields: list[0].fields, people: list, note: mv('tenantNote').trim() } : x,
          ),
        });
        closeModal();
        render();
      });
    },
  );
}
const TENANT_DOC_TYPES = {
  contract: 'Sözleşme|Contract',
  payslip: 'Bordro / gelir belgesi|Payslip / income proof',
  id: 'Kimlik|ID',
  guarantor: 'Kefil belgeleri|Guarantor documents',
  deposit: 'Depozito makbuzu|Deposit receipt',
  other: 'Diğer|Other',
};
const tenantDocLabel = k => mt(TENANT_DOC_TYPES[k] || TENANT_DOC_TYPES.other);
/** Kiracı belgesi ekle: sözleşmeler [yıl]/Sözleşmeler, diğerleri [yıl]/Kiracı Bilgileri/[kiracı] klasörüne gider. */
async function addTenantDocument(p, t, file, type = 'other', date = todayISO(p), title = '', personId = '') {
  const d = await checkedDocument(file),
    id = uid(),
    docType = TENANT_DOC_TYPES[type] ? type : 'other',
    path = docPath(p, date, docType === 'contract' ? 'contract' : 'tenant', t.name),
    label = title || tenantDocLabel(docType),
    people = tenantPeople(t),
    person = people.length > 1 ? people.find(x => x.id === personId) : null,
    // Birden fazla kiracıda dosya adında kimin belgesi olduğu yazar: "2027-01-10_Bordro_ABC 456.pdf"
    prefix =
      docType === 'contract'
        ? date + '_' + safeName(label) + '_' + safeName(t.name)
        : person
          ? date + '_' + safeName(label) + '_' + safeName(person.name)
          : safeName(label);
  let filename = prefix + '.' + d.extension,
    num = 2;
  while (D.docs.some(x => x.path === path && x.filename.toLowerCase() === filename.toLowerCase()))
    filename = prefix + ' (' + num++ + ').' + d.extension;
  await save('docs', {
    id,
    propertyId: p.id,
    tenantId: t.id,
    kind: docType === 'contract' ? 'contract' : 'tenant',
    docType,
    sensitive: docType !== 'contract',
    description: label,
    date,
    path,
    filename,
    mime: d.mime,
    size: file.size,
    blob: d.blob,
    status: 'pending',
    ...(person ? { personId: person.id, personName: person.name } : {}),
    createdBy: who(),
    createdAt: Date.now(),
  });
}
function tenantDocuments(p, t) {
  if (!t) return;
  const docs = D.docs
    .filter(d => d.propertyId === p.id && d.tenantId === t.id)
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const others = leaseData(p).tenants.filter(x => x.id !== t.id);
  openModal(
    '<div class="spread"><h3>' +
      esc(t.name) +
      ' · ' +
      L('Belgeler', 'Documents') +
      '</h3><button class="link" id="tdClose">' +
      L('Kapat', 'Close') +
      '</button></div><div class="mlform"><div class="fields2">' +
      field('docType', 'Belge türü|Document type', 'contract', TENANT_DOC_TYPES) +
      field('docDate', 'Belge tarihi|Document date', todayISO(p), 'date') +
      '</div>' +
      field('docLabel', 'Belge adı · isteğe bağlı|Title · optional', '', 'text') +
      (tenantPeople(t).length > 1
        ? field('docPerson', 'Kimin belgesi|Whose document', '', Object.fromEntries([['', L('Hepsi / ortak', 'All / joint')], ...tenantPeople(t).map(x => [x.id, x.name])]))
        : '') +
      '<label class="fld"><span>' +
      L('Dosyalar', 'Files') +
      '</span><input id="tdFile" class="inp" type="file" multiple accept="image/*,application/pdf,.heic"></label><button class="btn primary block" id="tdAdd">' +
      L('Belgeyi ekle', 'Add document') +
      '</button></div><div class="history-list">' +
      (docs.length
        ? docs
            .map(
              d =>
                '<div class="history-row"><div class="spread"><strong>' +
                esc(d.filename) +
                '</strong><span class="tag">' +
                esc(tenantDocLabel(d.docType || (d.kind === 'contract' ? 'contract' : 'other'))) +
                '</span></div><div class="spread"><span class="small muted">' +
                (d.date ? fmtDate(d.date) + ' · ' : '') +
                esc(d.status === 'cloud' ? L('Eşitlendi', 'Synced') : L('Yerel / bekliyor', 'Local / pending')) +
                '</span><div class="row"><button class="btn small" data-tdopen="' +
                esc(d.id) +
                '">' +
                L('Aç', 'Open') +
                '</button>' +
                (others.length
                  ? '<select class="sel small" data-tdmove="' +
                    esc(d.id) +
                    '" aria-label="' +
                    L('Başka kiracıya taşı', 'Move to another tenant') +
                    '"><option value="">' +
                    L('Taşı…', 'Move…') +
                    '</option>' +
                    others.map(x => '<option value="' + esc(x.id) + '">' + esc(x.name) + '</option>').join('') +
                    '</select>'
                  : '') +
                '<button class="btn small danger" data-tddel="' +
                esc(d.id) +
                '">' +
                L('Sil', 'Delete') +
                '</button></div></div></div>',
            )
            .join('')
        : '<div class="empty small">' + L('Henüz belge yok', 'No documents yet') + '</div>') +
      '</div>',
    () => {
      $('#tdClose').onclick = requestCloseModal;
      $('#tdAdd').onclick = async e => {
        const b = e.currentTarget;
        b.disabled = true;
        try {
          const date = mv('docDate'),
            files = [...$('#tdFile').files];
          if (!files.length) throw Error(L('Dosya seçin.', 'Choose a file.'));
          if (!Mortgage.valid(date)) throw Error(L('Geçerli bir tarih seçin.', 'Pick a valid date.'));
          for (const file of files)
            await addTenantDocument(p, t, file, mv('docType'), date, mv('docLabel').trim(), ml('docPerson') ? mv('docPerson') : '');
          toast(L('Belge kaydedildi', 'Document saved'));
          tenantDocuments(propById(p.id), t);
        } catch (err) {
          toast(err.message, 5000);
        } finally {
          b.disabled = false;
        }
      };
      $$('[data-tdopen]').forEach(
        b =>
          (b.onclick = async () => {
            try {
              const d = await DB.get('docs', b.dataset.tdopen);
              const blob = d.blob || new Blob([await downloadCloudDocument(d, d.size)], { type: d.mime });
              await deliver(blob, d.filename);
            } catch (e) {
              toast(e.message, 5000);
            }
          }),
      );
      $$('[data-tdmove]').forEach(
        s =>
          (s.onchange = async () => {
            const target = others.find(x => x.id === s.value);
            const d = target && (await DB.get('docs', s.dataset.tdmove));
            if (!d) return;
            const from = d.cloudFromPath || d.path;
            d.tenantId = target.id;
            d.path = docTargetPath({ ...d, tenantId: target.id });
            if (d.status === 'cloud' && d.cloudFileId && from !== d.path) {
              d.cloudOp = 'move';
              d.cloudFromPath = from;
            }
            await save('docs', d);
            toast(L(`Belge ${target.name} kiracısına taşındı`, `Moved to ${target.name}`));
            tenantDocuments(propById(p.id), t);
          }),
      );
      $$('[data-tddel]').forEach(
        b =>
          (b.onclick = async () => {
            if (confirm(L('Belge silinsin mi?', 'Delete document?'))) {
              await deleteDoc(b.dataset.tddel);
              tenantDocuments(propById(p.id), t);
            }
          }),
      );
    },
  );
}
// Vergi payları iki kişilik: o1 / o2. Adlar kodda değil, uygulamada girilir. Pay girilen evin kaydında da
// durur (taxOwners), böylece öteki cihaza eşitlenir; en son yazılan ad geçerlidir.
function ownerNames() {
  const n = [store('ownerNames'), ...D.props.map(p => p.taxOwners)].filter(Boolean).sort((a, b) => (b.at || 0) - (a.at || 0))[0] || {};
  return { o1: String(n.o1 || '').slice(0, 40), o2: String(n.o2 || '').slice(0, 40) };
}
function ownerName(k) {
  if (k === 'joint') return L('İkimiz', 'Both');
  const n = ownerNames()[k];
  return n || (k === 'o1' ? L('Kişi 1', 'Person 1') : L('Kişi 2', 'Person 2'));
}
/** Eski kayıtlardaki ad anahtarlarını (ör. {date, ad1, ad2}) o1/o2'ye çevirir; adları bu cihazın ayarına yazar */
function normalizeOwnership(p) {
  if (!Array.isArray(p.ownership)) return null;
  let changed = false;
  const found = [];
  const list = p.ownership.map(x => {
    if (!x || ('o1' in x && 'o2' in x)) return x;
    const keys = Object.keys(x).filter(k => k !== 'date' && Number.isFinite(+x[k]));
    if (keys.length !== 2) return x;
    changed = true;
    keys.forEach(k => {
      if (!found.includes(k)) found.push(k);
    });
    return { date: x.date, o1: +x[keys[0]], o2: +x[keys[1]] };
  });
  if (!changed) return null;
  const n = ownerNames();
  if (!n.o1 && !n.o2 && found.length === 2) {
    const cap = s => s.charAt(0).toLocaleUpperCase('tr-TR') + s.slice(1);
    store('ownerNames', { o1: cap(found[0]), o2: cap(found[1]) });
  }
  return { ...p, ownership: list, updatedAt: Date.now() };
}
/** Bir evin o tarihteki vergi payı (0–1). Kişi seçiliyken pay girilmemişse null; ortakta evin tamamı */
function ownershipShare(p, date, owner, jurisdiction) {
  const v = [...(p.ownership || [])]
    .filter(s => s.date <= date)
    .sort((a, b) => a.date.localeCompare(b.date))
    .at(-1);
  if (owner === 'o1' || owner === 'o2') return v ? Number(v[owner]) / 100 : null;
  if (v) return Math.round((Number(v.o1) + Number(v.o2)) * 1e6) / 1e8;
  return jurisdiction === 'AU' ? (p.taxShare ?? 100) / 100 : 1;
}
const OWN_START = '2000-01-01'; // "baştan beri"
const ownPct = v => '%' + inTxt(Math.round(v * 1000) / 1000);
function ownershipForm(properties) {
  const names = ownerNames(),
    rows = properties.map(p => ({ p, history: [...(p.ownership || [])].sort((a, b) => a.date.localeCompare(b.date)), gone: [] })),
    since = d => (d === OWN_START ? L('baştan beri', 'from the start') : L(`${fmtDate(d)} tarihinden beri`, `since ${fmtDate(d)}`)),
    listHTML = r =>
      r.history.length > 1 || (r.history[0] && r.history[0].date !== OWN_START)
        ? r.history
            .map(
              h =>
                `<div class="spread small"><span>${since(h.date)} · ${esc(ownerName('o1'))} ${ownPct(h.o1)} · ${esc(ownerName('o2'))} ${ownPct(h.o2)}</span><span class="row nowrap"><button type="button" class="btn small" data-own-edit="${esc(h.date)}">${L('Düzenle', 'Edit')}</button><button type="button" class="btn small" data-own-del="${esc(h.date)}" aria-label="${L('Payı sil', 'Delete share')}">×</button></span></div>`,
            )
            .join('')
        : '';
  openModal(
    `<h3>${L('Vergide kimin payı ne kadar?', 'Who owns what share for tax?')}</h3>
    <p class="small muted">${L('Yalnız vergi raporunda kullanılır; kayıtlarda kişi sorulmaz. Tapudaki payı yaz.', 'Used in tax reports only; entries never ask for a person. Use the share on the title deed.')}</p>
    <div class="mlform"><div class="fields2">${field('ownN1', '1. kişinin adı|Person 1 name', names.o1, 'text')}${field('ownN2', '2. kişinin adı|Person 2 name', names.o2, 'text')}</div>
    <button type="button" class="btn small" id="ownHalf">${L('Boş evleri yarı yarıya yap', 'Set empty homes to half each')}</button>
    ${rows
      .map((r, i) => {
        const h = r.history.at(-1);
        return `<section class="formgroup own-row" data-own="${i}"><div class="spread"><h4>${esc(r.p.name)} ${countryBadge(r.p.country)}</h4></div>
        <div class="own-history">${listHTML(r)}</div>
        <div class="seg small-seg own-quick"><button type="button" data-q="100" data-own-name="o1"></button><button type="button" data-q="50">${L('Yarı yarıya', 'Half each')}</button><button type="button" data-q="0" data-own-name="o2"></button></div>
        <div class="fields2 own-fields">${field('ownE' + i, '%', h ? inTxt(h.o1) : '')}${field('ownS' + i, '%', h ? inTxt(h.o2) : '')}</div>
        <p class="small muted own-sum"></p>
        <details class="more"><summary>${L('Pay sonradan değiştiyse', 'If the share changed later')}</summary>${field('ownDate' + i, 'Bu pay hangi tarihten geçerli? Boşsa baştan beri|From which date? Empty = from the start', h && h.date !== OWN_START ? h.date : '', 'date')}</details></section>`;
      })
      .join('')}
    <div class="row formfoot">${mb('exit', 'Vazgeç|Cancel')}${mb('ok', 'Kaydet|Save', 'primary')}</div></div>`,
    root => {
      const num = k => {
          const t = mv(k).trim();
          return t === '' ? null : parseAmount(t);
        },
        sec = i => $(`[data-own="${i}"]`, root);
      const label = () => {
        const nm = k => mv(k === 'o1' ? 'ownN1' : 'ownN2').trim() || (k === 'o1' ? L('Kişi 1', 'Person 1') : L('Kişi 2', 'Person 2'));
        $$('[data-own-name]', root).forEach(b => (b.textContent = L('Tamamı ', 'All ') + nm(b.dataset.ownName)));
        rows.forEach((r, i) => {
          ml('ownE' + i).previousElementSibling.textContent = nm('o1') + ' (%)';
          ml('ownS' + i).previousElementSibling.textContent = nm('o2') + ' (%)';
        });
      };
      const draw = i => {
        const e = num('ownE' + i),
          s = num('ownS' + i),
          rest = e === null || s === null ? null : 100 - e - s;
        $$('[data-q]', sec(i)).forEach(b => b.classList.toggle('on', e === +b.dataset.q && s === 100 - +b.dataset.q));
        $('.own-sum', sec(i)).textContent =
          e === null && s === null
            ? L('Pay girilmemiş.', 'No share entered.')
            : rest > 0.0001
              ? L(`Kalan ${ownPct(rest)} başka birine ait sayılır, rapora girmez.`, `The remaining ${ownPct(rest)} counts as someone else’s and is left out.`)
              : '';
      };
      const set = (i, e, s) => {
        ml('ownE' + i).value = inTxt(e);
        ml('ownS' + i).value = inTxt(s);
        draw(i);
      };
      const round = v => Math.round(v * 1e6) / 1e6;
      label();
      ml('ownN1').oninput = ml('ownN2').oninput = label;
      const bindHistory = i => {
        const r = rows[i];
        $$('[data-own-edit]', sec(i)).forEach(
          b =>
            (b.onclick = () => {
              const h = r.history.find(x => x.date === b.dataset.ownEdit);
              set(i, h.o1, h.o2);
              ml('ownDate' + i).value = h.date === OWN_START ? '' : h.date;
              $('details', sec(i)).open = true;
            }),
        );
        $$('[data-own-del]', sec(i)).forEach(
          b =>
            (b.onclick = () => {
              const date = b.dataset.ownDel;
              r.gone.push(date);
              r.history = r.history.filter(x => x.date !== date);
              const h = r.history.at(-1);
              ml('ownE' + i).value = h ? inTxt(h.o1) : '';
              ml('ownS' + i).value = h ? inTxt(h.o2) : '';
              ml('ownDate' + i).value = h && h.date !== OWN_START ? h.date : '';
              $('.own-history', sec(i)).innerHTML = listHTML(r);
              bindHistory(i);
              draw(i);
            }),
        );
      };
      rows.forEach((r, i) => {
        draw(i);
        bindHistory(i);
        $$('[data-q]', sec(i)).forEach(b => (b.onclick = () => set(i, +b.dataset.q, 100 - +b.dataset.q)));
        // Birini yazınca öteki 100'e tamamlanır; ikinciyi düşürmek üçüncü bir ortağa pay bırakır
        ml('ownE' + i).oninput = () => {
          const e = num('ownE' + i);
          if (e !== null && e >= 0 && e <= 100) ml('ownS' + i).value = inTxt(round(100 - e));
          draw(i);
        };
        ml('ownS' + i).oninput = () => {
          const s = num('ownS' + i),
            e = num('ownE' + i);
          if (s !== null && s >= 0 && s <= 100 && (e === null || e + s > 100)) ml('ownE' + i).value = inTxt(round(100 - s));
          draw(i);
        };
      });
      $('#ownHalf', root).onclick = () => rows.forEach((r, i) => num('ownE' + i) === null && num('ownS' + i) === null && set(i, 50, 50));
      mc('exit', requestCloseModal);
      mc('ok', async () => {
        const now = Date.now(),
          n = { o1: mv('ownN1').trim().slice(0, 40), o2: mv('ownN2').trim().slice(0, 40), at: now },
          renamed = n.o1 !== names.o1 || n.o2 !== names.o2,
          changes = [];
        for (let i = 0; i < rows.length; i++) {
          const { p, gone } = rows[i],
            fresh = propById(p.id),
            e = num('ownE' + i),
            s = num('ownS' + i),
            date = mv('ownDate' + i) || OWN_START;
          let next = (fresh.ownership || []).filter(h => !gone.includes(h.date));
          if (e !== null || s !== null) {
            if (!Mortgage.valid(date) || e === null || s === null || !(e >= 0 && s >= 0 && e <= 100 && s <= 100) || e + s > 100.000001)
              throw Error(p.name + ': ' + L('Payları kontrol et. Toplam en fazla %100 olur.', 'Check the shares; the total cannot exceed 100%.'));
            next = [...next.filter(h => h.date !== date), { date, o1: e, o2: s }];
          }
          next.sort((a, b) => a.date.localeCompare(b.date));
          const changed = JSON.stringify(next.map(h => [h.date, h.o1, h.o2])) !== JSON.stringify([...(fresh.ownership || [])].sort((a, b) => a.date.localeCompare(b.date)).map(h => [h.date, h.o1, h.o2]));
          if (!changed && !(renamed && next.length)) continue;
          // Kilitli bir dönemin payı değişemez
          if (changed && fresh.taxLocks?.some(x => ownRates(fresh.ownership, x) !== ownRates(next, x)))
            throw Error(p.name + ': ' + L('Bu değişiklik kilitli bir vergi dönemini etkiliyor. Önce kilidi aç.', 'This changes a locked tax period. Unlock it first.'));
          changes.push({ ...fresh, ownership: next, taxOwners: n, updatedAt: now });
        }
        if (renamed) store('ownerNames', n);
        if (changes.length) {
          await DB.insertAll('props', changes, { replace: true });
          await loadAll();
          Sync.schedule();
        }
        closeModal();
        render();
      });
    },
  );
}
/** Kilitli dönemde geçerli paylar: dönem başındaki pay ve dönem içindeki değişiklikler */
function ownRates(list, { start, end }) {
  const a = [...(list || [])].sort((x, y) => x.date.localeCompare(y.date)),
    first = a.filter(h => h.date <= start).at(-1);
  return JSON.stringify([first && [first.o1, first.o2], ...a.filter(h => h.date > start && h.date <= end).map(h => [h.date, h.o1, h.o2])]);
}
function noticeBadge(n) {
  return n
    ? '<span class="notice-dot" aria-label="' +
        esc(n + ' ' + L('bekleyen uyarı', 'actionable notices')) +
        '">' +
        (n > 99 ? '99+' : n) +
        '</span>'
    : '';
}
function leaseReminders(today, end) {
  const result = [];
  for (const p of D.props.filter(isRental)) {
    for (const c of leaseData(p).leases) {
      if (!c.to || c.ended || !Mortgage.valid(c.to) || nextLease(p, c)) continue;
      for (const n of [30, 7, 0]) {
        const d = addDays(c.to, -n);
        if (d >= today && d <= end)
          result.push({
            id: 'leaseend:' + c.id + ':' + n,
            tarih: d,
            metin: p.name + ' · ' + L('Sözleşme bitişi', 'Lease ends') + ' · ' + fmtDate(c.to),
          });
      }
    }
  }
  for (const d of rentDebts()) if (d.due >= today && d.due <= end) result.push({ id: 'rentdebt:' + d.c.id + ':' + d.k, tarih: d.due, metin: d.p.name + ' · ' + rentLabel(d.k) + ' · ' + L('kalan borç', 'balance owed') });
  return result;
}

/** Ay ekle; ayın günü yoksa ayın son günü (31 Ocak + 1 ay = 28/29 Şubat). */
function addMonthsISO(iso, n) {
  const [y, m, d] = iso.split('-').map(Number),
    t = new Date(Date.UTC(y, m - 1 + n, 1)),
    last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
/* Security / pet / anahtar emanettir: alınması gelir, iadesi gider değildir; alıkonursa gelirdir.
   Son ay (v0.43) peşin alınmış kiradır: alınınca gelir, iade edilirse gider; kiraya sayılınca ya da alıkonunca yeni kayıt açılmaz. */
const DEPOSIT_TYPES = {
  security: 'Security depozito (güvence, bond)|Security deposit / bond',
  last: 'Son ay kirası (peşin alınan)|Last month’s rent (prepaid)',
  pet: 'Evcil hayvan depozitosu (pet deposit)|Pet deposit',
  key: 'Anahtar depozitosu (key deposit)|Key deposit',
  other: 'Diğer depozito|Other deposit',
};
const DEPOSIT_KINDS = { received: 'Alındı|Received', returned: 'İade|Returned', retained: 'Alıkondu|Retained' };
const depType = x => (DEPOSIT_TYPES[x.type] ? x.type : 'security');
const depTypeShort = x => mt(DEPOSIT_TYPES[depType(x)]).replace(/\s*\(.*\)$/, '');
const depSigned = x => (x.planned ? 0 : x.kind === 'received' ? x.amount : -x.amount);
/** Türe göre emanet bakiyesi (planlı taksitler sayılmaz). Bir tarihte eksiye düşerse hata. */
function depositBalances(rows) {
  const bal = {},
    // Aynı gün alınıp iade edildiyse önce alınan sayılır
    list = [...rows].filter(x => !x.planned).sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'received' ? 0 : 1) - (b.kind === 'received' ? 0 : 1));
  for (const x of list) {
    const k = depType(x);
    bal[k] = Money.add(bal[k] || 0, depSigned(x));
    if (bal[k] < -0.005) {
      const late = list.find(y => depType(y) === k && y.kind === 'received' && y.date > x.date),
        what = mt(DEPOSIT_KINDS[x.kind]).toLocaleLowerCase(I18N.lang);
      throw Error(
        late
          ? L(
              `Depozito ${fmtDate(late.date)} tarihinde alınmış görünüyor; ${what} (${fmtDate(x.date)}) ondan önce olamaz. Aşağıdaki "Alındı" satırında Düzenle ile alınma tarihini düzelt.`,
              `The deposit is recorded as received on ${fmtDate(late.date)}; ${what} (${fmtDate(x.date)}) cannot be earlier. Edit the received date below.`,
            )
          : L(
              `${fmtDate(x.date)} tarihindeki ${what}, o gün elimizdeki depozitodan fazla.`,
              `The ${fmtDate(x.date)} movement is more than the deposit held that day.`,
            ),
      );
    }
  }
  return bal;
}
/** Evin bütün depozito hareketleri: [{p, t, x}] */
function depositItems(p) {
  return leaseData(p).tenants.flatMap(t => (t.deposits || []).map(x => ({ p, t, x })));
}
/** Hareketin para kaydı: 'in' gelir, 'out' gider, '' kayıt yok. inc: alıkonulan emanet gelire yazılsın mı */
const depEntry = (x, inc) => (x.planned ? '' : depType(x) === 'last' ? { received: 'in', returned: 'out' }[x.kind] || '' : x.kind === 'retained' && inc ? 'in' : '');
/** Depozitolar değişince bağlı gelir/gider kayıtlarını eşle. Yalnız eklenen, değişen ve silinen hareketlere dokunur.
 *  Satırdaki geçici _inc, "gelire de yaz" kutusudur. Kiracı silinince onun hareketleri de silinmiş sayılır. */
async function depositEntries(p, before, after) {
  const flat = list => new Map(list.flatMap(t => (t.deposits || []).map(x => [x.id, { t, x }]))),
    was = flat(before),
    now = flat(after),
    changes = [],
    stamp = Date.now(),
    fixed = new Map(),
    drop = x => {
      const y = x.txId && D.tx.find(z => z.id === x.txId);
      if (y) changes.push({ ...y, deleted: true, updatedAt: stamp });
    };
  for (const [id, { x }] of was) if (!now.has(id)) drop(x);
  for (const [id, { t, x: x0 }] of now) {
    const old = was.get(id),
      { _inc, ...x } = x0;
    if (old && old.t.id === t.id && _inc === undefined && JSON.stringify(old.x) === JSON.stringify(x)) continue;
    const type = depEntry(x, _inc ?? !!x.txId),
      linked = x.txId ? D.tx.find(z => z.id === x.txId) : null;
    if (!type) {
      if (linked) drop(x);
      delete x.txId;
    } else {
      const same = linked && old && linked.type === type && old.x.kind === x.kind && depType(old.x) === depType(x),
        tx = {
          ...(linked || { id: uid(), createdBy: who() }),
          type,
          propertyId: p.id,
          currency: p.currency,
          date: x.date,
          category: type === 'out' ? 'Diğer' : 'Diğer kira geliri',
          desc: same ? linked.desc : `${t.name} · ${depType(x) === 'last' ? (type === 'in' ? L('son ay kirası (peşin)', 'last month’s rent (prepaid)') : L('son ay kirası iadesi', 'last month’s rent returned')) : L('alıkonulan depozito', 'retained deposit')}`,
          amount: x.amount,
          pending: false,
          ...(await rentRate(p, x.date, linked)),
          depositId: id,
          updatedAt: stamp,
        };
      changes.push(normalizeMoney('tx', tx));
      x.txId = tx.id;
    }
    fixed.set(id, x);
  }
  return { tenants: after.map(t => ({ ...t, deposits: (t.deposits || []).map(x => fixed.get(x.id) || x) })), changes };
}
/** Kiracıları depozito kayıtlarıyla birlikte tek işlemde yaz */
async function depositCommit(p, before, after) {
  const r = await depositEntries(p, before, after);
  await propertyCommit({ ...p, leases: leaseData(p).leases, tenants: r.tenants }, r.changes);
  if (r.changes.some(t => t.deleted)) await purgeOrphanDocs();
  if (r.changes.some(t => !t.deleted && !t.rate)) Rates.later();
  if (r.changes.length) FX.schedule();
  return r;
}
async function depositUpdate(p, tenantId, fn) {
  const fresh = propById(p.id),
    d = leaseData(fresh),
    t = d.tenants.find(x => x.id === tenantId);
  if (!t) throw Error(L('Kiracı bulunamadı.', 'Tenant not found.'));
  const next = fn(t.deposits || []);
  depositBalances(next);
  const r = await depositCommit(fresh, d.tenants, d.tenants.map(x => (x.id === t.id ? { ...t, deposits: next } : x)));
  return r.tenants.find(x => x.id === t.id);
}
/** Kiracı profilindeki satırlar: tür, tutar, ne zaman alındı, şimdi nerede */
function depositStatus(p, t) {
  const today = todayISO(p),
    mine = leasesOf(p).filter(c => c.tenantId === t.id),
    gone = mine.length > 0 && !mine.some(c => leaseEnd(c) >= today);
  return Object.keys(DEPOSIT_TYPES)
    .map(type => {
      const rows = (t.deposits || []).filter(x => depType(x) === type).sort((a, b) => a.date.localeCompare(b.date)),
        got = rows.filter(x => x.kind === 'received' && !x.planned),
        wait = rows.filter(x => x.planned);
      if (!rows.length) return null;
      const sum = k => Money.sum(rows.filter(x => x.kind === k && !x.planned), x => x.amount),
        held = Money.sum(rows, depSigned),
        back = sum('returned'),
        kept = sum('retained'),
        lastOut = rows.filter(x => x.kind !== 'received').at(-1),
        m = a => fmtMoney(a, p.currency),
        text = [
          got.length ? L(`${monthLabel(got[0].date.slice(0, 7))} ayında alındı`, `received ${monthLabel(got[0].date.slice(0, 7))}`) : '',
          wait.length ? L(`${wait.length} taksit bekleniyor`, `${wait.length} instalments pending`) : '',
          back > 0.004 ? L(`${m(back)} iade edildi (${fmtDate(lastOut.date)})`, `${m(back)} returned (${fmtDate(lastOut.date)})`) : '',
          kept > 0.004 ? (type === 'last' ? L(`${m(kept)} kiraya sayıldı`, `${m(kept)} counted as rent`) : L(`${m(kept)} alıkondu`, `${m(kept)} retained`)) : '',
          held > 0.004 ? (type === 'last' ? L('henüz kiraya sayılmadı', 'not used yet') : L('iadesi yapılmadı', 'not returned')) : '',
        ].filter(Boolean);
      return { type, label: depTypeShort({ type }), amount: got.length ? sum('received') : Money.sum(wait, x => x.amount), held, text: text.join(' · '), late: gone && held > 0.004 };
    })
    .filter(Boolean);
}
/** Planlı taksiti "Alındı" yap: bugünün tarihiyle (taksit tarihi geçmişse de bugün). */
async function depositReceive(p, tenantId, depId) {
  return depositUpdate(p, tenantId, rows =>
    rows.map(x => (x.id === depId ? { ...x, planned: false, plannedDate: x.date, date: todayISO(p) } : x)),
  );
}
/** Hareketi sil; gelire yazılmış alıkoymanın gelir kaydı (ve eki) da silinir. */
async function depositDelete(p, tenantId, depId) {
  const t = leaseData(propById(p.id)).tenants.find(x => x.id === tenantId),
    x = (t?.deposits || []).find(y => y.id === depId);
  if (!x) return;
  return depositUpdate(p, tenantId, rows => rows.filter(y => y.id !== depId));
}
function depositRowHTML({ p, t, x }, showTenant) {
  const today = todayISO(),
    late = x.planned && x.date < today,
    tx = x.txId ? D.tx.find(y => y.id === x.txId) : null;
  return (
    '<div class="history-row dep-row' + (x.planned ? ' dep-planned' : '') + '"><div class="spread"><strong>' +
    fmtDate(x.date) + ' · ' +
    (x.planned ? L('Planlı taksit', 'Planned instalment') : mt(DEPOSIT_KINDS[x.kind])) +
    '</strong><strong>' + fmtMoney(x.amount, p.currency) + '</strong></div><small>' +
    esc(depTypeShort(x)) + (showTenant ? ' · ' + esc(t.name) : '') + (x.note ? ' · ' + esc(x.note) : '') +
    (x.plannedDate && x.plannedDate !== x.date ? ' · ' + L('planlanan', 'planned') + ' ' + fmtDate(x.plannedDate) : '') +
    '</small> ' +
    (late ? '<span class="tag warn">' + L('gecikti', 'late') + '</span> ' : x.planned ? '<span class="tag">' + L('bekleyen', 'pending') + '</span> ' : '') +
    (tx ? (tx.type === 'in' ? '<span class="tag in">' + L('gelire yazıldı', 'recorded as income') + '</span> ' : '<span class="tag">' + L('gidere yazıldı', 'recorded as expense') + '</span> ') : '') +
    '<div class="row" style="gap:6px;margin-top:4px">' +
    '<button class="btn small" data-depcal="' + esc(t.id) + '|' + esc(x.id) + '">📅</button>' +
    (x.planned ? '<button class="btn small primary" data-deprecv="' + esc(t.id) + '|' + esc(x.id) + '">' + L('Alındı', 'Received') + '</button>' : '') +
    '<button class="btn small" data-depedit="' + esc(t.id) + '|' + esc(x.id) + '">' + L('Düzenle', 'Edit') + '</button>' +
    '<button class="btn small danger" data-depdel="' + esc(t.id) + '|' + esc(x.id) + '">' + L('Sil', 'Delete') + '</button></div></div>'
  );
}
function bindDepositRows(p, root, after) {
  $$('[data-depcal]', root).forEach(
    b =>
      (b.onclick = () => {
        const [tid, id] = b.dataset.depcal.split('|'),
          t = leaseData(propById(p.id)).tenants.find(x => x.id === tid),
          x = (t?.deposits || []).find(y => y.id === id);
        if (!x) return;
        const open = () => calendarDialog(depositEvent(propById(p.id), t, x));
        root.closest('#modal') ? withBack(() => tenantDeposits(p, t), open) : open();
      }),
  );
  $$('[data-depedit]', root).forEach(
    b =>
      (b.onclick = () => {
        const [tid, id] = b.dataset.depedit.split('|'),
          t = leaseData(propById(p.id)).tenants.find(x => x.id === tid);
        t && tenantDeposits(p, t, id);
      }),
  );
  $$('[data-deprecv]', root).forEach(
    b =>
      (b.onclick = async () => {
        const [tid, id] = b.dataset.deprecv.split('|');
        try {
          await depositReceive(p, tid, id);
          toast(L('Depozito taksiti alındı olarak işlendi', 'Deposit instalment marked received'));
          after(tid);
        } catch (e) {
          toast(e.message);
        }
      }),
  );
  $$('[data-depdel]', root).forEach(
    b =>
      (b.onclick = async () => {
        const [tid, id] = b.dataset.depdel.split('|');
        const x = (leaseData(propById(p.id)).tenants.find(t => t.id === tid)?.deposits || []).find(y => y.id === id);
        if (!x) return;
        if (!confirm(x.txId ? L('Hareket ve ona bağlı gelir/gider kaydı silinsin mi?', 'Delete movement and its linked entry?') : L('Hareket silinsin mi?', 'Delete movement?'))) return;
        try {
          await depositDelete(p, tid, id);
          after(tid);
        } catch (e) {
          toast(e.message);
        }
      }),
  );
}
/** Alınma tarihi, ait olduğu sözleşmenin bitişinden sonra görünen depozito (eski sürüm tarihi "bugün" yapıyordu) */
function depositMisdated(p, t) {
  for (const x of t.deposits || []) {
    if (x.kind !== 'received' || x.planned) continue;
    const c = leasesOf(p).find(c => c.id === depositLeaseId(p, t, x)),
      last = leasesOf(p).filter(c => c.tenantId === t.id).at(-1);
    if (c && last && x.date > leaseEnd(last)) return { x, date: c.from };
  }
  return null;
}
function tenantDeposits(p, t, editId = '') {
  p = propById(p.id) || p;
  t = leaseData(p).tenants.find(x => x.id === t.id) || t;
  const rows = [...(t.deposits || [])].sort((a, b) => b.date.localeCompare(a.date)),
    old = rows.find(x => x.id === editId) || null;
  let bal = {},
    wrong = '';
  try {
    bal = depositBalances(rows);
  } catch (e) {
    wrong = e.message;
  }
  const planned = rows.filter(x => x.planned),
    total = Money.sum(rows, depSigned),
    odd = depositMisdated(p, t),
    lastLease = leasesOf(p).filter(c => c.tenantId === t.id).at(-1),
    txt = v => String(v).replace('.', I18N.lang === 'en' ? '.' : ',');
  openModal(
    '<h3>' + esc(t.name) + ' · ' + (old ? L('Depozito hareketini düzenle', 'Edit deposit movement') : L('Depozito', 'Deposit')) + '</h3>' +
      ms('Emanet bakiye (toplam)|Held balance (total)', fmtMoney(total, p.currency)) +
      (Object.values(bal).filter(v => Math.abs(v) > 0.005).length > 1
        ? Object.entries(bal)
            .filter(([, v]) => Math.abs(v) > 0.005)
            .map(([k, v]) => ms(DEPOSIT_TYPES[k].replace(/\s*\(.*?\)/g, ''), fmtMoney(v, p.currency)))
            .join('')
        : '') +
      (planned.length ? ms('Bekleyen taksit|Pending instalments', planned.length + ' · ' + fmtMoney(Money.sum(planned, x => x.amount), p.currency)) : '') +
      (odd
        ? '<div class="alert" id="depOdd"><div>' +
          L(
            `Depozito ${fmtDate(odd.x.date)} tarihinde alınmış görünüyor, ama kontrat ondan önce bitmiş.`,
            `The deposit is dated ${fmtDate(odd.x.date)}, after the lease ended.`,
          ) +
          '</div><button class="btn small" id="depOddFix">' + L(`${fmtDate(odd.date)} yap`, `Set ${fmtDate(odd.date)}`) + '</button></div>'
        : '') +
      (wrong ? '<p class="small late">⚠️ ' + esc(wrong) + '</p>' : '') +
      '<div class="mlform dep-form"><div class="fields2">' +
      field('depositKind', 'Hareket|Movement', old?.kind || 'received', DEPOSIT_KINDS) +
      field('depositType', 'Tür|Type', old ? depType(old) : 'security', DEPOSIT_TYPES) +
      field('depositDate', 'Tarih|Date', old?.date || (!rows.length && lastLease ? lastLease.from : todayISO(p)), 'date') +
      field('depositAmount', 'Tutar|Amount', old ? txt(old.amount) : '') +
      '</div>' +
      field('depositCount', 'Taksit sayısı (ayda bir)|Instalments (monthly)', '1', 'int').replace('<label class="fld">', '<label class="fld" id="depInstBox">') +
      field('depositNote', 'Not|Note', old?.note || '', 'text') +
      '<label class="checks" id="depPlanBox"><label><input type="checkbox" id="ml_depositPlanned" ' + (old?.planned ? 'checked' : '') + '> ' + L('Henüz alınmadı (planlı)', 'Not received yet (planned)') + '</label></label>' +
      '<label class="checks" id="depIncomeBox" hidden><label><input type="checkbox" id="ml_depositIncome" ' + (!old || old.kind !== 'retained' || old.txId ? 'checked' : '') + '> ' + L('Gelire de yaz (kira geliri olarak)', 'Also record as income (rental income)') + '</label></label>' +
      '<p class="small muted" id="depWhy"></p><div class="row formfoot">' + mb('exit', old ? 'Vazgeç|Cancel' : 'Kapat|Close') + mb('depositAdd', old ? 'Kaydet|Save' : 'Ekle|Add', 'primary') + '</div></div>' +
      (old ? '' : '<div id="depRows">' + rows.map(x => depositRowHTML({ p, t, x }, false)).join('') + '</div>'),
    root => {
      const today = todayISO(p);
      const sync = () => {
        const k = mv('depositKind');
        $('#depInstBox').hidden = k !== 'received' || !!old;
        $('#depPlanBox').hidden = k !== 'received';
        const last = mv('depositType') === 'last';
        $('#depIncomeBox').hidden = k !== 'retained' || last;
        $('#depWhy').textContent = last
          ? {
              received: L('Peşin alınan son ay kirası gelirdir, alındığı gün gelire yazılır.', 'Prepaid last month’s rent is income on the day you receive it.'),
              returned: L('Alındığında gelir yazılmıştı; iade gider olarak yazılır.', 'It was income when received, so returning it is recorded as an expense.'),
              retained: L('Kiraya sayılınca yeni gelir yazılmaz, zaten alındığı gün yazıldı. Ayı kapatmak için o ayın kirasında "Yatmadı › Depozitoya sayıldı" seç.', 'No new income: it was recorded when received. To settle the month, open that rent and pick "Not paid › Counted from the deposit".'),
            }[k]
          : k === 'retained'
            ? L('Alıkonulan emanet artık bizim paramızdır; gelire yazılır.', 'A retained deposit becomes ours and is recorded as income.')
            : L('Emanet paradır: alınması gelir, iadesi gider değildir.', 'Held money: receiving it is not income, returning it is not an expense.');
      };
      let own = !!old;
      ['depositDate', 'depositAmount'].forEach(k => ml(k).addEventListener('input', () => (own = true)));
      ml('depositType').onchange = () => {
        sync();
        if (!own && mv('depositKind') !== 'received') ml('depositAmount').value = bal[mv('depositType')] > 0.004 ? txt(bal[mv('depositType')]) : '';
      };
      ml('depositKind').onchange = () => {
        sync();
        // Elimizde tek tür varsa onu seç
        const have = Object.keys(bal).filter(k => bal[k] > 0.004);
        if (!old && mv('depositKind') !== 'received' && have.length && !have.includes(mv('depositType'))) {
          ml('depositType').value = have[0];
          sync();
        }
        // İade / alıkoyma: kalan bakiye ve kontratın bitişi hazır gelir
        if (own) return;
        const out = mv('depositKind') !== 'received',
          end = lastLease && leaseEnd(lastLease) !== '9999-12-31' ? leaseEnd(lastLease) : today;
        ml('depositAmount').value = out && bal[mv('depositType')] > 0.004 ? txt(bal[mv('depositType')]) : '';
        ml('depositDate').value = out ? [end, today].sort()[0] : today;
      };
      sync();
      $('#depOddFix', root) &&
        ($('#depOddFix', root).onclick = async () => {
          try {
            tenantDeposits(p, await depositUpdate(p, t.id, list => list.map(x => (x.id === odd.x.id ? { ...x, date: odd.date } : x))));
            toast(L('Depozito tarihi düzeltildi', 'Deposit date corrected'));
          } catch (e) {
            toast(e.message, 6000);
          }
        });
      mc('exit', () => (old ? tenantDeposits(p, t) : closeModal()));
      let busy = false;
      mc('depositAdd', async () => {
        if (busy) return;
        busy = true;
        try {
          await submit();
        } finally {
          busy = false;
        }
      });
      const submit = async () => {
        const date = mv('depositDate'),
          amount = mn('depositAmount'),
          kind = mv('depositKind'),
          type = mv('depositType'),
          note = mv('depositNote').trim(),
          count = kind === 'received' && !old ? Math.max(1, Math.min(36, parseInt(mv('depositCount'), 10) || 1)) : 1,
          plannedAll = kind === 'received' && ml('depositPlanned').checked,
          income = kind === 'retained' && type !== 'last' && ml('depositIncome').checked;
        if (!Mortgage.valid(date) || !(amount > 0) || !Number.isFinite(amount))
          throw Error(L('Tarih ve tutarı kontrol edin.', 'Check date and amount.'));
        if (kind !== 'received' && date > today)
          throw Error(L('İade/alıkoyma ileri tarihli olamaz.', 'Return/retention cannot be in the future.'));
        const cents = Money.cents(amount),
          each = Math.floor(cents / count),
          adds = [];
        for (let i = 0; i < count; i++) {
          const d = i ? addMonthsISO(date, i) : date,
            a = (i === count - 1 ? cents - each * (count - 1) : each) / 100,
            { planned: _p, ...base } = old || {};
          adds.push({
            ...base,
            id: old?.id || uid(),
            date: d,
            amount: a,
            kind,
            type,
            _inc: income,
            note: count > 1 ? (note ? note + ' · ' : '') + (i + 1) + '/' + count : note,
            ...(kind === 'received' && (plannedAll || d > today) ? { planned: true } : {}),
          });
        }
        // Alınan depozitonun türü değişince (tek girişse) iadesi ve alıkoyması da aynı türe geçer
        const from = old && old.kind === 'received' && kind === 'received' && depType(old) !== type ? depType(old) : '',
          next = list => {
            const rest = list.filter(x => x.id !== old?.id),
              move = from && !rest.some(x => x.kind === 'received' && depType(x) === from);
            return [...(move ? rest.map(x => (depType(x) === from ? { ...x, type } : x)) : rest), ...adds];
          };
        const tenant = await depositUpdate(p, t.id, next);
        toast(old ? L('Depozito hareketi düzeltildi', 'Deposit movement updated') : L('Depozito hareketi eklendi', 'Deposit movement added'));
        tenantDeposits(p, tenant);
      };
      bindDepositRows(p, root, () => tenantDeposits(p, t));
    },
  );
}
/** Kayıtlar'daki ay görünümü için: o aya düşen depozito hareketleri (toplamlara girmez). */
function depositMonthHTML(p, k) {
  const items = depositItems(p)
    .filter(i => i.x.date.slice(0, 7) === k || (i.x.planned && i.x.date < todayISO() && k === todayISO().slice(0, 7)))
    .sort((a, b) => a.x.date.localeCompare(b.x.date));
  if (!items.length) return '';
  return (
    '<div class="section-title">' + L('Depozito', 'Deposit') + (items.some(i => i.x.txId) ? '' : ' <span class="muted small">· ' + L('gelire dahil değil', 'not income') + '</span>') + '</div><div class="card" id="depMonth">' +
    items.map(i => depositRowHTML(i, true)).join('') +
    '</div>'
  );
}
function bindDepositMonth(p) {
  const root = $('#depMonth');
  root && bindDepositRows(p, root, () => render());
}
// Monthly posted interest is edited separately from payment allocation.
function loanChargeForm(p, l, posting) {
  const cycle = posting.cycle || posting.date.slice(0, 7),
    old = l.events.find(e => e.kind === 'charge' && (e.cycle || e.date.slice(0, 7)) === cycle),
    money = n => fmtMoney(n, p.currency);
  openModal(
    '<h3>' +
      L('Banka faiz kesintisi', 'Bank interest posting') +
      ' · ' +
      esc(cycle) +
      '</h3><div class="mlform">' +
      ms('Hesaplanan faiz|Estimated interest', money(posting.estimate)) +
      '<div class="fields2">' +
      field('chargeDate', 'Kesinti tarihi|Posting date', old?.date || posting.date, 'date') +
      field('chargeValue', 'Bankanın kestiği faiz|Actual interest charged', old?.value ?? '') +
      '</div><div id="ml_chargeDiff"></div><p class="small muted">' +
      L(
        'Gerçek tutar bu dönemin tahmininin yerine geçer. Offset geçmişini girmeniz gerekmez. Onaylı taksit tutarları değişmez.',
        'Actual interest replaces the estimate. Offset history is optional. Confirmed payment amounts are unchanged.',
      ) +
      '</p><div id="ml_chargeReview"></div><div class="row formfoot">' +
      (old ? mb('chargeDelete', 'Gerçek tutarı sil|Remove actual', 'danger') : '') +
      mb('exit', 'Vazgeç|Cancel') +
      mb('chargeSave', 'Kaydet|Save', 'primary') +
      '</div></div>',
    () => {
      function proposed(remove = false) {
        const date = mv('chargeDate'),
          value = mn('chargeValue');
        if (
          !remove &&
          (!mv('chargeValue') ||
            !M.valid(date) ||
            date > todayISO() ||
            date < l.start ||
            !Number.isFinite(value) ||
            value < 0)
        )
          throw Error(L('Tarih ve tutarı kontrol edin.', 'Check date and amount.'));
        if (
          isPeriodLocked(p.id, cycle + '-01') ||
          (old && isPeriodLocked(p.id, old.date)) ||
          (!remove && isPeriodLocked(p.id, date))
        )
          throw Error(L('Bu vergi dönemi kilitli.', 'Tax period locked.'));
        const events = l.events.filter(
          e => !(e.kind === 'charge' && (e.cycle || e.date.slice(0, 7)) === cycle),
        );
        if (!remove) events.push({ id: old?.id || uid(), kind: 'charge', value, date, cycle });
        const a = {
            ...l,
            events: events.sort((a, b) => a.date.localeCompare(b.date)),
            updatedAt: Date.now(),
          },
          payments = paid(l),
          z = M.plan(a, payments, todayISO());
        if (!remove && !z.postings.some(x => x.cycle === cycle && x.verified))
          throw Error(L('Kesinti kredi planına düşmüyor.', 'Posting is outside the loan schedule.'));
        const affected = z.rows.filter(
          x =>
            x.actual &&
            x.actual.interestVerified !== true &&
            !isPeriodLocked(p.id, x.actual.date) &&
            Math.abs(x.actual.interest - x.estInterest) > 0.005,
        );
        return { a, affected };
      }
      const draw = () => {
        ml('chargeDiff').innerHTML = mv('chargeValue')
          ? ms('Fark|Difference', money(mn('chargeValue') - posting.estimate))
          : '';
        try {
          const q = proposed();
          ml('chargeReview').innerHTML = q.affected.length
            ? '<label class="mlcheck"><input id="recalcEstimate" type="checkbox"> ' +
              L(
                'Değişen ' +
                  q.affected.length +
                  ' doğrulanmamış taksitin tahmini faiz/anapara dağılımını güncelle',
                'Update estimated allocation of ' + q.affected.length + ' unverified payments',
              ) +
              '</label>'
            : '';
        } catch {
          ml('chargeReview').innerHTML = '';
        }
      };
      ml('chargeDate').oninput = ml('chargeValue').oninput = draw;
      draw();
      async function apply(remove) {
        const { a, affected } = proposed(remove),
          changes =
            !remove && $('#recalcEstimate')?.checked
              ? affected.map(x => ({
                  ...x.actual,
                  interest: x.estInterest,
                  principal: M.round(x.actual.amount - x.estInterest),
                  closing: x.balance,
                  interestVerified: false,
                  updatedAt: Date.now(),
                  history: [
                    ...(x.actual.history || []),
                    { date: x.actual.date, amount: x.actual.amount, interest: x.actual.interest },
                  ],
                }))
              : [];
        if (
          (old || affected.length) &&
          !confirm(
            L(
              'Faiz kaydı ve tahmini bakiye değişecek. Banka doğrulamalı taksitler korunur. Devam?',
              'Interest and estimated balance will change. Verified payments are preserved. Continue?',
            ),
          )
        )
          return;
        await financeCommit(a, changes);
        render();
        loanEvents(p, a);
      }
      mc('exit', () => loanEvents(p, l));
      mc('chargeSave', () => apply(false));
      if (old) mc('chargeDelete', () => apply(true));
    },
  );
}
function loanChanges(l) {
  const future = l.events
    .filter(e => ['rate', 'bank'].includes(e.kind) && e.date > todayISO())
    .sort((a, b) => a.date.localeCompare(b.date));
  const currentRate = l.events
    .filter(e => e.kind === 'rate' && e.date <= todayISO())
    .sort((a, b) => a.date.localeCompare(b.date))
    .at(-1);
  const currentPayment = l.events
    .filter(e => e.kind === 'bank' && e.date <= todayISO())
    .sort((a, b) => a.date.localeCompare(b.date))
    .at(-1);
  return { future, currentRate, currentPayment };
}
function loanChangeSummary(p, l) {
  const { future, currentRate, currentPayment } = loanChanges(l),
    z = plans.get(l.id),
    upcoming = z?.rows.find(x => (x.scheduled || x.date) >= todayISO());
  return (
    '<div class="loan-change-summary">' +
    ms(
      l.model === 'annuity' ? 'Oran|Rate' : 'Güncel faiz|Current rate',
      rateLabel(l, l.model === 'annuity' ? (l.statedRate ?? l.rate) : (currentRate?.value ?? l.rate)) +
        (currentRate ? ' · ' + fmtDate(currentRate.date) : ''),
    ) +
    ms(
      'Güncel taksit|Current payment',
      fmtMoney(currentPayment?.value ?? (l.bank || upcoming?.expected || z?.suggested || 0), p.currency),
    ) +
    (l.fixedUntil ? ms('Sabit faiz bitişi|Fixed rate ends', fmtDate(l.fixedUntil)) : '') +
    (future.length
      ? '<h4>' +
        L('Yaklaşan değişiklikler', 'Upcoming changes') +
        '</h4>' +
        future
          .map(e =>
            ms(
              (e.kind === 'rate' ? L('Faiz', 'Rate') : L('Taksit', 'Payment')) + ' · ' + fmtDate(e.date),
              e.kind === 'rate' ? e.value + '%' : fmtMoney(e.value, p.currency),
            ),
          )
          .join('')
      : '') +
    '</div>'
  );
}

function validatePropertyHistory(p, bad) {
  const validId = x => typeof x === 'string' && /^[\w-]{1,128}$/.test(x),
    finite = x => typeof x === 'number' && Number.isFinite(x) && x >= 0,
    txt = x => typeof x === 'string' && x.length < 10000,
    arr = (x, n) => Array.isArray(x) && x.length <= n;
  if (p.taxShare != null && (!finite(p.taxShare) || p.taxShare > 100)) bad(L('sahiplik payı', 'tax share'));
  if (p.acq !== undefined && p.acq !== null) {
    const q = p.acq;
    if (
      typeof q !== 'object' ||
      ['deposits', 'fx', 'costs'].some(
        k =>
          q[k] !== undefined &&
          (!arr(q[k], 200) ||
            q[k].some(x => !x || typeof x !== 'object' || (x.amount != null && !finite(x.amount)))),
      ) ||
      (q.price != null && !finite(q.price)) ||
      (q.loan != null && !finite(q.loan)) ||
      (q.date && !Mortgage.valid(q.date))
    )
      bad(L('alış bilgileri', 'purchase details'));
  }
  if (
    p.valuations !== undefined &&
    (!arr(p.valuations, 2000) ||
      p.valuations.some(
        v =>
          !v ||
          (v.id != null && (!Mortgage.valid(v.date) || !finite(v.amount) || !validId(v.id))) ||
          (v.id == null && (!finite(v.amount) || typeof v.date !== 'string')) ||
          (v.rates && (!finite(v.rates.TRY) || !finite(v.rates.USD) || !v.rates.TRY || !v.rates.USD)),
      ))
  )
    bad(L('değerleme', 'valuation'));
  if (
    p.ownership !== undefined &&
    (!arr(p.ownership, 2000) ||
      p.ownership.some(
        x =>
          !x ||
          !Mortgage.valid(x.date) ||
          !finite(x.o1 ?? Object.values(x).filter(v => typeof v === 'number')[0]) ||
          !finite(x.o2 ?? Object.values(x).filter(v => typeof v === 'number')[1]) ||
          (x.o1 ?? 0) + (x.o2 ?? 0) > 100.000001,
      ) ||
      new Set(p.ownership.map(x => x.date)).size !== p.ownership.length)
  )
    bad(L('sahiplik', 'ownership'));
  if (
    p.tenants !== undefined &&
    (!arr(p.tenants, 2000) ||
      p.tenants.some(
        t =>
          !t ||
          !validId(t.id) ||
          !txt(t.name) ||
          !arr(t.fields || [], 250) ||
          (t.fields || []).some(f => !f || !txt(f.name) || !txt(f.value)) ||
          (t.people !== undefined &&
            (!arr(t.people, 20) ||
              t.people.some(
                x => !x || !validId(x.id) || !txt(x.name) || !x.name.trim() || !arr(x.fields || [], 250) || (x.fields || []).some(f => !f || !txt(f.name) || !txt(f.value)),
              ))) ||
          !arr(t.deposits || [], 2000) ||
          (t.deposits || []).some(
            x =>
              !x ||
              !validId(x.id) ||
              !Mortgage.valid(x.date) ||
              !finite(x.amount) ||
              !['received', 'returned', 'retained'].includes(x.kind) ||
              (x.type != null && !DEPOSIT_TYPES[x.type]) ||
              (x.planned && x.kind !== 'received'),
          ),
      ) ||
      new Set(p.tenants.map(t => t.id)).size !== p.tenants.length)
  )
    bad(L('kiracı / depozito', 'tenant / deposit'));
  if (p.tz !== undefined && p.tz !== '' && !validTZ(p.tz)) bad(L('saat dilimi', 'time zone'));
  if (
    p.notes !== undefined &&
    (!arr(p.notes, 5000) ||
      p.notes.some(
        n =>
          !n ||
          !validId(n.id) ||
          (!n.deleted &&
            (!Mortgage.valid(n.date) ||
              !txt(n.title) ||
              !n.title.trim() ||
              (n.body != null && !txt(n.body)) ||
              (n.until && (!Mortgage.valid(n.until) || n.until < n.date)))),
      ) ||
      new Set(p.notes.map(n => n.id)).size !== p.notes.length)
  )
    bad(L('notlar', 'notes'));
  if (p.gaps !== undefined && (!arr(p.gaps, 1000) || p.gaps.some(g => !g || !Mortgage.valid(g.from) || !txt(g.note)))) bad(L('boş gün notu', 'vacancy note'));
  validateMarket(p, bad);
  if (p.leases !== undefined) {
    const badLease = c =>
          !c ||
          !validId(c.id) ||
          !validId(c.tenantId) ||
          !(p.tenants || []).some(t => t.id === c.tenantId) ||
          (c.signedAt && (typeof c.signedAt !== 'string' || isNaN(Date.parse(c.signedAt)))) ||
          (c.signedTZ && !validTZ(c.signedTZ)) ||
          ((!c.legacy || c.from) && !Mortgage.valid(c.from)) ||
          (c.to && (!Mortgage.valid(c.to) || c.to < c.from)) ||
          (c.ended && (!Mortgage.valid(c.ended) || c.ended < c.from)) ||
          !Number.isInteger(c.day) ||
          c.day < 1 ||
          c.day > 31 ||
          ((!c.legacy || c.track) && !Mortgage.valid(c.track)) ||
          c.track < c.from ||
          !validId(c.recId) ||
          !arr(c.rents, 2000) ||
          c.rents.some(x => !x || !Mortgage.valid(x.date) || !finite(x.amount)) ||
          (c.marks !== undefined &&
            (!arr(c.marks, 2000) ||
              c.marks.some(
                m =>
                  !m ||
                  !Mortgage.valid(m.key + '-01') ||
                  !finite(m.got || 0) ||
                  !arr(m.splits, 20) ||
                  m.splits.some(x => !x || typeof x.why !== 'string' || !finite(x.amount) || (x.date && !Mortgage.valid(x.date))),
              ))) ||
          (c.notes !== undefined && (!arr(c.notes, 1000) || c.notes.some(n => !n || !validId(n.id) || !Mortgage.valid(n.date) || !txt(n.text))));
    const leaseAt = list => {
      const c = arr(list, 2000) ? list.find(badLease) : null;
      return L('sözleşme', 'lease') + (c && Mortgage.valid(c.from) ? ' ' + fmtDate(c.from) : '');
    };
    if (!arr(p.leases, 2000) || p.leases.some(badLease)) bad(leaseAt(p.leases));
    // Yenilenen sözleşmeler eski sürümde aynı kira takibini (recId) paylaşıyordu; bu geçerlidir
    if (new Set(p.leases.map(c => c.id)).size !== p.leases.length) bad(L('sözleşme', 'lease'));
  }
}
