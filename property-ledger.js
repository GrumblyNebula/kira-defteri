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
    '</div>' +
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
    '</button><div id="valueChart"></div>';
  $('#subBack').onclick = subBack;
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
      form.addEventListener('change', e => {
        if (e.target.id === 'ml_aDate') autoFill();
        if (!e.target.closest('#acqLoan')) sum();
      });
      bindRows();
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
          acq: { price, date, financed, note: mv('aNote').trim(), rates: fx.rates || null, rateDate: fx.rateDate || '' },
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
function leaseStatus(c, t = todayISO()) {
  return c.ended && c.ended <= t
    ? c.reason === 'renewed'
      ? L('Yenilendi', 'Renewed')
      : c.reason === 'ended'
        ? L('Sona erdi', 'Ended')
        : L('Feshedildi', 'Terminated')
    : c.from > t
      ? L('Bekliyor', 'Upcoming')
      : leaseEnd(c) < t
        ? L('Sona erdi', 'Ended')
        : leaseEnd(c) <= addDays(t, 30)
          ? L('Yakında bitecek', 'Expiring soon')
          : L('Aktif', 'Active');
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
        start: (c.track || c.from || '9999-12-31').slice(0, 7),
        end: end === '9999-12-31' ? '' : end.slice(0, 7),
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
    const c = r.lease,
      amount = rentAt(c, date);
    if (date < c.from || date < (c.track || c.from) || date > leaseEnd(c) || !(amount > 0)) return null;
    return { r: { ...r, amount }, date };
  }
  return { r, date };
}
function leaseCollected(p, c) {
  // Only entries explicitly tied to this recurrence are definitely attributable.
  const rows = D.tx.filter(
    t =>
      !t.pending &&
      t.propertyId === p.id &&
      t.type === 'in' &&
      t.category === 'Kira' &&
      ((t.recurringId === c.recId &&
        t.recurPeriod &&
        t.recurPeriod >= c.from.slice(0, 7) &&
        t.recurPeriod <= leaseEnd(c).slice(0, 7)) ||
        (!t.recurringId && c.from && t.date >= c.from && t.date <= leaseEnd(c))),
  );
  const end = [todayISO(), leaseEnd(c)].sort()[0],
    start = c.from;
  if (!Mortgage.valid(start) || end < start) return { count: 0, total: 0, avg: 0, expected: 0, estimated: 0 };
  let expected = 0,
    count = 0;
  for (let d = start.slice(0, 7) + '-01'; d <= end && count < 2400; d = Mortgage.month(d, 1, 1)) {
    const dt = d.slice(0, 7) + '-' + pad(Math.min(c.day, lastDay(+d.slice(0, 4), +d.slice(5, 7))));
    if (dt < start || dt > end) continue;
    expected += rentAt(c, dt);
    count++;
  }
  const total = Money.sum(rows, t => t.amount || 0);
  return { count, total, avg: count ? total / count : 0, expected, estimated: count ? expected / count : 0 };
}
function leaseView() {
  const p = propById(S.propOpen);
  if (!p || !isRental(p)) return subBack();
  const { leases, tenants } = leaseData(p),
    sorted = [...leases].sort((a, b) => b.from.localeCompare(a.from));
  $('#view').innerHTML =
    sectionHead(p, L('Kiracı bilgileri', 'Tenants')) +
    '<div class="spread section-title"><h3>' +
    L('Kiracılık geçmişi', 'Rental history') +
    '</h3><button class="btn small primary" id="leaseAdd">+ ' +
    L('Sözleşme', 'Lease') +
    '</button></div>' +
    (sorted.length
      ? sorted
          .map(c => {
            const t = tenants.find(x => x.id === c.tenantId),
              s = leaseCollected(p, c);
            return (
              '<div class="card lease-card"><button class="history-row" data-lease="' +
              esc(c.id) +
              '"><div class="spread"><strong>' +
              esc(t?.name || '—') +
              '</strong><span class="tag ' +
              (leaseEnd(c) < todayISO() ? '' : 'in') +
              '">' +
              leaseStatus(c) +
              '</span></div><p class="small muted">' +
              (c.from ? fmtDate(c.from) : '—') +
              ' – ' +
              (leaseEnd(c) === '9999-12-31' ? L('Devam ediyor', 'Ongoing') : fmtDate(leaseEnd(c))) +
              '</p>' +
              (t?.note ? '<p class="small tenant-note">' + esc(t.note) + '</p>' : '') +
              (() => {
                const dep = t ? (t.deposits || []) : [],
                  held = dep.length ? Money.sum(dep, depSigned) : 0,
                  pend = dep.filter(x => x.planned).length;
                return dep.length
                  ? ms('Depozito (emanet)|Deposit held', fmtMoney(held, p.currency) + (pend ? ' · ' + pend + ' ' + L('bekleyen taksit', 'pending') : ''))
                  : '';
              })() +
              ms('Ortalama sözleşme kirası|Average contractual rent', fmtMoney(s.estimated, p.currency)) +
              ms('Ortalama tahsilat|Average collected rent', fmtMoney(s.avg, p.currency)) +
              '<span class="small muted">' +
              L('Aylık vade', 'Monthly due') +
              ' · ' +
              s.count +
              '</span></button><div class="row"><button class="btn" data-tenant="' +
              esc(c.tenantId) +
              '">' +
              L('Kiracı bilgileri', 'Tenant details') +
              '</button><button class="btn" data-tdocs="' +
              esc(c.tenantId) +
              '">' +
              L('Belgeler', 'Documents') +
              '</button><button class="btn" data-deposit="' +
              esc(c.tenantId) +
              '">' +
              L('Depozito', 'Deposit') +
              '</button></div><div class="row"><button class="btn small" data-leasebulk="' +
              esc(c.id) +
              '">' +
              L('Geçmiş kiraları onayla', 'Confirm past rents') +
              '</button></div><div class="row cal-row"><span class="small muted">📅 ' +
              L('Takvime ekle', 'Add to calendar') +
              ':</span><button class="btn small" data-calsign="' +
              esc(c.id) +
              '">' +
              (leaseIsRenewal(p, c) ? L('Yenileme', 'Renewal') : L('Kontrat', 'Lease')) +
              '</button>' +
              (leaseEnd(c) !== '9999-12-31' ? '<button class="btn small" data-calend="' + esc(c.id) + '">' + L('Bitiş', 'End') + '</button>' : '') +
              (c.rents || [])
                .slice(1)
                .map(r => '<button class="btn small" data-calraise="' + esc(c.id) + '|' + esc(r.date) + '">' + L('Artış', 'Increase') + ' ' + fmtDate(r.date) + '</button>')
                .join('') +
              '</div></div>'
            );
          })
          .join('')
      : '<div class="card empty">' + L('Henüz sözleşme yok', 'No leases yet') + '</div>') +
    '<button class="btn block" id="leaseTimeline" ' +
    (!sorted.length ? 'disabled' : '') +
    '>' +
    L(
      S.leaseTimeline ? 'Zaman çizelgesini gizle' : 'Zaman çizelgesi',
      S.leaseTimeline ? 'Hide timeline' : 'Timeline',
    ) +
    '</button><div id="leaseTimelineBody"></div>';
  $('#subBack').onclick = subBack;
  $('#leaseAdd').onclick = () => leaseForm(p);
  const leaseById = id => leaseData(propById(p.id)).leases.find(c => c.id === id);
  $$('[data-leasebulk]').forEach(b => (b.onclick = () => leaseBulkRents(propById(p.id), leaseById(b.dataset.leasebulk))));
  $$('[data-calsign]').forEach(b => (b.onclick = () => calendarDialog(leaseSignEvent(propById(p.id), leaseById(b.dataset.calsign)))));
  $$('[data-calend]').forEach(b => (b.onclick = () => calendarDialog(leaseEndEvent(propById(p.id), leaseById(b.dataset.calend)))));
  $$('[data-calraise]').forEach(b => {
    const [cid, date] = b.dataset.calraise.split('|');
    b.onclick = () => {
      const c = leaseById(cid);
      calendarDialog(leaseRaiseEvent(propById(p.id), c, c.rents.find(r => r.date === date)));
    };
  });
  $$('[data-lease]').forEach(
    b =>
      (b.onclick = () =>
        leaseForm(
          p,
          leases.find(c => c.id === b.dataset.lease),
        )),
  );
  $$('[data-tenant]').forEach(
    b =>
      (b.onclick = () =>
        tenantForm(
          p,
          tenants.find(t => t.id === b.dataset.tenant),
        )),
  );
  $$('[data-deposit]').forEach(
    b =>
      (b.onclick = () =>
        tenantDeposits(
          p,
          tenants.find(t => t.id === b.dataset.deposit),
        )),
  );
  $$('[data-tdocs]').forEach(
    b =>
      (b.onclick = () =>
        tenantDocuments(
          p,
          tenants.find(t => t.id === b.dataset.tdocs),
        )),
  );
  $('#leaseTimeline').onclick = () => {
    S.leaseTimeline = !S.leaseTimeline;
    render();
  };
  if (S.leaseTimeline && sorted.length) {
    const asc = sorted.filter(c => Mortgage.valid(c.from) && c.from <= todayISO()).reverse(),
      parts = [];
    let last = null;
    for (const c of asc) {
      if (last && c.from > addDays(last, 1))
        parts.push({
          name: L('Boş dönem', 'Vacant'),
          start: addDays(last, 1),
          end: addDays(c.from, -1),
          empty: true,
        });
      let end = [leaseEnd(c), todayISO()].sort()[0];
      if (end < c.from) continue;
      parts.push({ name: tenants.find(t => t.id === c.tenantId)?.name || '—', start: c.from, end });
      if (!last || end > last) last = end;
    }
    if (last && last < todayISO())
      parts.push({ name: L('Boş dönem', 'Vacant'), start: addDays(last, 1), end: todayISO(), empty: true });
    const days = x => Math.max(1, Math.round((Date.parse(x.end) - Date.parse(x.start)) / 864e5) + 1),
      total = parts.reduce((n, x) => n + days(x), 0),
      vacant = parts.filter(x => x.empty).reduce((n, x) => n + days(x), 0);
    $('#leaseTimelineBody').innerHTML =
      '<div class="card timeline"><div class="timeline-bar">' +
      parts
        .map(
          x =>
            '<span class="' +
            (x.empty ? 'vacant' : 'occupied') +
            '" style="flex:' +
            days(x) +
            '" title="' +
            esc(x.name) +
            '"></span>',
        )
        .join('') +
      '</div>' +
      parts
        .map(
          x =>
            '<div class="timeline-row ' +
            (x.empty ? 'vacant' : '') +
            '"><strong>' +
            esc(x.name) +
            '</strong><small>' +
            fmtDate(x.start) +
            ' – ' +
            fmtDate(x.end) +
            '</small></div>',
        )
        .join('') +
      (total ? ms('Boş geçen süre|Vacancy', fmtNum((vacant / total) * 100) + '%') : '') +
      '</div>';
  }
}
/** Sözleşmenin geçmiş kiralarını tek seferde onayla: her ay kendi vade tarihi ve o günün kuruyla.
 *  Zaten kaydı olan aylar (bu sözleşmeden ya da elle) atlanır. */
function leaseBulkRents(p, c) {
  if (!c) return;
  const today = todayISO(p),
    first = (c.track && c.track > c.from ? c.track : c.from).slice(0, 7),
    last = [leaseEnd(c), today].sort()[0].slice(0, 7);
  const monthsBetween = (a, b) => {
    const out = [];
    let [y, m] = a.split('-').map(Number);
    const [y2, m2] = b.split('-').map(Number);
    while (y < y2 || (y === y2 && m <= m2)) {
      out.push(`${y}-${String(m).padStart(2, '0')}`);
      if (++m > 12) {
        m = 1;
        y++;
      }
      if (out.length > 600) break;
    }
    return out;
  };
  const due = (a, b) =>
    monthsBetween(a, b)
      .flatMap(k => plannedForMonth(k, p.id).filter(x => x.r.leaseId === c.id && x.dueDate <= today))
      .filter((x, i, arr) => arr.findIndex(y => y.key === x.key) === i);
  if (!c.auto)
    return toast(L('Bu sözleşmede otomatik kira takibi kapalı. Sözleşmeyi düzenleyip açın.', 'Automatic rent is off for this lease. Edit the lease to turn it on.'), 5000);
  openModal(
    '<h3>' +
      L('Geçmiş kiraları onayla', 'Confirm past rents') +
      '</h3><div class="mlform"><p class="small muted">' +
      L(
        'Seçtiğin aylardaki kiralar, her biri kendi vade tarihi ve o günün kuruyla "yattı" olarak kaydedilir. Kaydı olan aylar atlanır.',
        'Rents in the chosen months are recorded as received on their own due dates with that day’s rate. Months already recorded are skipped.',
      ) +
      '</p><div class="fields2"><label class="fld"><span>' +
      L('İlk ay', 'From') +
      '</span><input class="inp" type="month" id="lbFrom" value="' +
      first +
      '" min="' +
      first +
      '" max="' +
      last +
      '"></label><label class="fld"><span>' +
      L('Son ay', 'To') +
      '</span><input class="inp" type="month" id="lbTo" value="' +
      last +
      '" min="' +
      first +
      '" max="' +
      last +
      '"></label></div><div class="mlpreview" id="lbInfo"></div><div class="row formfoot">' +
      mb('exit', 'Vazgeç|Cancel') +
      mb('lbOk', 'Onayla|Confirm', 'primary') +
      '</div></div>',
    root => {
      const info = () => {
        const a = $('#lbFrom', root).value,
          b = $('#lbTo', root).value;
        if (!a || !b || a > b) return ($('#lbInfo', root).textContent = L('Ayları kontrol et.', 'Check the months.'));
        const list = due(a, b),
          all = monthsBetween(a, b).length;
        $('#lbInfo', root).innerHTML =
          ms('Kaydedilecek kira|Rents to record', String(list.length)) +
          ms('Toplam|Total', fmtMoney(Money.sum(list, x => x.r.amount), p.currency)) +
          (all - list.length > 0 ? ms('Atlanacak ay (kayıtlı ya da vadesi gelmemiş)|Skipped months (recorded or not due)', String(all - list.length)) : '');
      };
      $('#lbFrom', root).onchange = $('#lbTo', root).onchange = info;
      info();
      mc('exit', closeModal);
      mc('lbOk', async () => {
        const a = $('#lbFrom', root).value,
          b = $('#lbTo', root).value;
        if (!a || !b || a > b) throw Error(L('Ayları kontrol et.', 'Check the months.'));
        const list = due(a, b);
        if (!list.length) throw Error(L('Bu aralıkta onaylanacak kira yok.', 'No rents to confirm in this range.'));
        const recs = [];
        let noRate = 0;
        for (const x of list) {
          const r = await Rates.get(p.currency, x.dueDate);
          if (!r) noRate++;
          recs.push({
            id: uid(),
            type: 'in',
            propertyId: p.id,
            currency: p.currency,
            date: x.dueDate,
            category: x.r.category,
            desc: x.r.desc,
            amount: x.r.amount,
            rate: r ? r.rate : null,
            rateSource: r ? r.source : '',
            rateDate: r ? r.rateDate : '',
            recurringId: x.r.id,
            recurPeriod: x.key,
            createdBy: who(),
            confirmedBy: who(),
            updatedAt: Date.now(),
          });
        }
        await DB.insertAll('tx', recs);
        await loadAll();
        Sync.schedule();
        closeModal();
        toast(L(`${recs.length} kira kaydedildi`, `${recs.length} rents recorded`) + (noRate ? L(` · ${noRate} kaydın kuru eksik`, ` · ${noRate} missing rates`) : ''), 4000);
        render();
      });
    },
  );
}
function leaseForm(p, old) {
  const d = leaseData(p),
    c = old || {
      id: uid(),
      tenantId: '',
      from: todayISO(),
      to: '',
      day: 1,
      rents: [],
      track: todayISO(),
      auto: true,
    };
  const candidate = D.recurring.filter(
    r =>
      !r.leaseId && r.propertyId === p.id && r.type === 'in' && r.category === 'Kira' && r.active !== false,
  );
  const tenantChoices = Object.fromEntries([
    ['', L('Yeni kiracı', 'New tenant')],
    ...d.tenants.map(t => [t.id, t.name]),
  ]);
  const rents = old?.rents?.length ? old.rents : [{ date: c.from, amount: '' }];
  const signTZ = validTZ(c.signedTZ) ? c.signedTZ : propTZ(p),
    signAt = c.signedAt ? new Date(c.signedAt) : old ? null : new Date(),
    signed = { tz: signTZ, date: signAt ? zoneDate(signTZ, signAt) : '', time: signAt ? zoneTime(signTZ, signAt) : '' };
  openModal(
    '<h3>' +
      L(old ? 'Sözleşmeyi düzenle' : 'Yeni sözleşme', old ? 'Edit lease' : 'New lease') +
      '</h3><div class="mlform">' +
      field('tenantId', 'Kiracı|Tenant', c.tenantId, tenantChoices) +
      field('tenantName', 'Yeni kiracı adı|New tenant name', '', 'text') +
      '<div id="tnExtra"></div><button class="btn small" id="tnAdd" type="button">+ ' + L('Kiracı ekle', 'Add tenant') + '</button>' +
      '<div class="fields2">' +
      field('signedDate', 'İmza tarihi · isteğe bağlı|Signed on · optional', signed.date, 'date') +
      '<label class="fld"><span>' + L('İmza saati', 'Signed at') + '</span><input id="ml_signedTime" class="inp" type="time" value="' + esc(signed.time) + '"></label></div>' +
      '<label class="fld"><span>' + L('İmza saatinin dilimi', 'Time zone of signing time') + '</span><select class="sel" id="ml_signedTZ">' + tzOptions(signed.tz) + '</select></label>' +
      '<div class="fields2">' +
      field('from', 'Başlangıç|Start', c.from, 'date') +
      field('to', 'Bitiş · isteğe bağlı|End · optional', c.to, 'date') +
      field('day', 'Ödeme günü · isteğe bağlı|Due day · optional', old ? c.day : '', 'int') +
      field('trackRent', 'Otomatik takip başlangıcı · isteğe bağlı|Track rent from · optional', old ? c.track || c.from : '', 'date') +
      '</div>' +
      '<h4>' +
      L('Kira geçmişi', 'Rent history') +
      '</h4><div id="rentFields"></div><button class="btn block" id="addRent">+ ' +
      L('Kira değişikliği', 'Rent change') +
      '</button>' +
      '<label class="mlcheck"><input id="leaseAuto" type="checkbox" ' +
      (c.auto ? 'checked' : '') +
      '> ' +
      L('Otomatik kira geliri ve hatırlatma', 'Automatic rent & reminders') +
      '</label>' +
      (!old && candidate.length
        ? field(
            'adopt',
            'Mevcut kira tekrarını bağla|Link existing rent recurrence',
            '',
            Object.fromEntries([
              ['', L('Seçilmedi', 'Not selected')],
              ...candidate.map(r => [r.id, r.desc + ' · ' + fmtMoney(r.amount, p.currency)]),
            ]),
          )
        : '') +
      (old
        ? '<div class="fields2">' +
          field('ended', 'Fiili bitiş / fesih tarihi|Actual end date', c.ended || '', 'date') +
          field('reason', 'Bitiş durumu|End status', c.reason || 'terminated', {
            terminated: 'Feshedildi|Terminated',
            renewed: 'Yenilendi|Renewed',
            ended: 'Sona erdi|Ended',
          }) +
          '</div>' +
          field('endNote', 'Bitiş nedeni / not|End reason / note', c.endNote || '', 'text')
        : '') +
      '<p class="small muted">' +
      L(
        'Vade günleri yalnız sözleşme süresinde oluşur. Kısmi ayları elle kaydedin. Aynı ayda elle girilmiş kira varsa otomatik ikinci kayıt oluşmaz; o ayı elle kontrol edin. Geçmiş onaylı tahsilatlar değişmez.',
        'Due dates must fall within the lease. Record partial months manually. Existing manual rent in a month suppresses a second automatic record; reconcile that month manually. Confirmed receipts remain unchanged.',
      ) +
      '</p>' +
      (!old
        ? '<h4>' +
          L('Belgeler · isteğe bağlı', 'Documents · optional') +
          '</h4><div class="fields2">' +
          field('leaseDocType', 'Belge türü|Document type', 'contract', TENANT_DOC_TYPES) +
          '<label class="fld"><span>' +
          L('Dosyalar', 'Files') +
          '</span><input id="leaseDocs" class="inp" type="file" multiple accept="image/*,application/pdf,.heic"></label></div>'
        : '') +
      '<div class="row formfoot">' +
      mb('exit', 'Vazgeç|Cancel') +
      mb('ok', 'Kaydet|Save', 'primary') +
      '</div></div>',
    root => {
      const container = $('#rentFields');
      const append = (r = { date: '', amount: '' }) => {
        const box = document.createElement('div');
        box.className = 'fields2 rent-field';
        box.innerHTML =
          '<label class="fld"><span>' +
          L('Geçerlilik tarihi', 'Effective date') +
          '</span><input type="date" class="inp rent-date" value="' +
          esc(r.date) +
          '"></label><label class="fld"><span>' +
          L('Aylık kira', 'Monthly rent') +
          '</span><div class="row rent-amount"><input class="inp rent-value" type="text" inputmode="decimal" autocomplete="off" value="' +
          esc(r.amount) +
          '"><button class="btn small" type="button" aria-label="' +
          L('Kaldır', 'Remove') +
          '">×</button></div></label>';
        container.append(box);
        $('button', box).onclick = () => {
          box.remove();
          $('#modalBody').dataset.dirty = '1';
        };
      };
      rents.forEach(append);
      $('#addRent').onclick = () => append();
      // İlk kira satırı: başlangıç tarihini ve bağlanan kira tekrarının tutarını kendiliğinden alır
      const firstRow = () => $('.rent-field', root);
      let lastFrom = c.from;
      ml('from').addEventListener('change', () => {
        const f = firstRow();
        if (f && (!$('.rent-date', f).value || $('.rent-date', f).value === lastFrom)) $('.rent-date', f).value = mv('from');
        lastFrom = mv('from');
      });
      if (ml('adopt'))
        ml('adopt').addEventListener('change', () => {
          const r = candidate.find(x => x.id === mv('adopt'));
          if (!r) return;
          if (!firstRow()) append();
          const f = firstRow();
          if (!$('.rent-value', f).value) $('.rent-value', f).value = r.amount;
          if (!$('.rent-date', f).value) $('.rent-date', f).value = mv('from');
          if (!mv('day') && r.day) ml('day').value = r.day;
        });
      const show = () => {
        const nw = !mv('tenantId');
        ml('tenantName').closest('label').hidden = !nw;
        $('#tnExtra').hidden = !nw;
        $('#tnAdd').hidden = !nw;
      };
      $('#tnAdd').onclick = () => {
        const lab = document.createElement('label');
        lab.className = 'fld';
        lab.innerHTML =
          '<span>' + L(`${$$('.tn-extra').length + 2}. kiracı adı`, `Tenant ${$$('.tn-extra').length + 2} name`) + '</span><div class="row"><input class="inp tn-extra" type="text" autocomplete="off"><button class="btn small" type="button" aria-label="' + L('Kaldır', 'Remove') + '">×</button></div>';
        $('#tnExtra').append(lab);
        $('button', lab).onclick = () => lab.remove();
        $('input', lab).focus();
      };
      ml('tenantId').onchange = show;
      show();
      mc('exit', requestCloseModal);
      mc('ok', async () => {
        const fresh = propById(p.id),
          ds = leaseData(fresh),
          id = mv('tenantId') || uid(),
          name = mv('tenantName').trim(),
          from = mv('from'),
          to = mv('to'),
          ended = ml('ended') ? mv('ended') : '',
          auto = $('#leaseAuto').checked;
        const fail = (tr, en) => {
          throw Error(L(tr, en));
        };
        const signedFields = () => {
          const sd = mv('signedDate'),
            st = $('#ml_signedTime').value,
            tz = $('#ml_signedTZ').value;
          if (!sd) return { signedAt: '', signedTZ: '' };
          if (!Mortgage.valid(sd)) fail('İmza tarihini kontrol edin.', 'Check the signing date.');
          return { signedAt: zonedToDate(sd, st || '12:00', tz).toISOString(), signedTZ: tz, signedTimeKnown: !!st };
        };
        if (!mv('tenantId') && !name) fail('Kiracı adını yazın.', 'Enter the tenant name.');
        if (!Mortgage.valid(from)) fail('Başlangıç tarihini seçin.', 'Pick the start date.');
        if (to && (!Mortgage.valid(to) || to < from)) fail('Bitiş tarihi başlangıçtan önce olamaz.', 'End date cannot be before the start.');
        // Yıl kayması gibi hataları yakala: bir aydan kısa sözleşme için sor (kaydı engellemez)
        if (to && Mortgage.valid(to) && addDays(from, 28) > to) {
          const days = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1;
          if (!confirm(L(`Sözleşme sadece ${days} gün sürüyor (${fmtDate(from)} – ${fmtDate(to)}). Doğru mu? Bitiş yılını kontrol et.`, `The lease lasts only ${days} days (${fmtDate(from)} – ${fmtDate(to)}). Correct? Check the end year.`)))
            return;
        }
        if (ended && (!Mortgage.valid(ended) || ended < from))
          fail('Fiili bitiş tarihi başlangıçtan önce olamaz.', 'Actual end cannot be before the start.');
        const dayRaw = String(mv('day') ?? '').trim(),
          day = dayRaw ? Number(dayRaw) : Number(from.slice(8, 10));
        if (!Number.isInteger(day) || day < 1 || day > 31) fail('Ödeme günü 1 ile 31 arasında olmalı.', 'Due day must be 1–31.');
        const track = mv('trackRent') || from;
        if (!Mortgage.valid(track) || track < from)
          fail('Otomatik takip başlangıcı sözleşme başlangıcından önce olamaz.', 'Tracking cannot start before the lease.');
        let rents = $$('.rent-field', root)
          .map(b => ({ date: $('.rent-date', b).value || '', amount: parseAmount($('.rent-value', b).value) }))
          .filter(r => r.amount !== null)
          .sort((a, b) => a.date.localeCompare(b.date));
        if (!rents.length && ml('adopt') && mv('adopt')) {
          const r = candidate.find(x => x.id === mv('adopt'));
          if (r?.amount > 0) rents = [{ date: from, amount: r.amount }];
        }
        for (const r of rents) if (!r.date) r.date = from;
        rents.sort((a, b) => a.date.localeCompare(b.date));
        for (const r of rents) {
          if (!Mortgage.valid(r.date)) fail('Kira satırlarındaki tarihleri kontrol edin.', 'Check the rent row dates.');
          if (!(r.amount > 0) || !Number.isFinite(r.amount)) fail('Kira tutarı sıfırdan büyük olmalı.', 'Rent must be greater than zero.');
          if (r.date < from) fail(`İlk kira tarihi ${fmtDate(from)} öncesi olamaz.`, `Rent cannot start before ${fmtDate(from)}.`);
          if (r.date > (ended || to || '9999-12-31')) fail('Kira tarihi sözleşme bitişinden sonra olamaz.', 'Rent date is after the lease end.');
        }
        if (new Set(rents.map(r => r.date)).size !== rents.length) fail('Aynı tarihte iki kira satırı var.', 'Two rent rows share a date.');
        // Yenilenen sözleşme: aynı mülkte hemen önceki sözleşmenin kira takibine devam et (ayrı takip açma)
        const previous = !old
          ? [...ds.leases]
              .filter(x => x.id !== c.id && x.recId && x.from < from)
              .sort((a, b) => b.from.localeCompare(a.from))[0]
          : null;
        const recId =
          c.recId ||
          (ml('adopt') && mv('adopt')) ||
          (previous && leaseEnd(previous) >= addDays(from, -1) ? previous.recId : '') ||
          'lease-' + c.id;
        const next = {
          ...c,
          tenantId: id,
          from,
          to,
          day,
          track,
          ended,
          reason: ml('reason') ? mv('reason') : '',
          endNote: ml('endNote') ? mv('endNote').trim() : '',
          rents,
          recId,
          auto,
          ...signedFields(),
        };
        // Önceden başlamış ve hâlâ açık sözleşme yeni sözleşmeden bir gün önce kapanır
        let closing = [];
        const overlaps = ds.leases.filter(x => x.id !== c.id && x.from <= leaseEnd(next) && leaseEnd(x) >= from);
        if (overlaps.length) {
          const closable = overlaps.every(x => x.from < from);
          if (!closable)
            throw Error(
              L(
                'Bu tarihlerde başlayan başka bir sözleşme var. Tarihleri kontrol edin.',
                'Another lease starts within these dates. Check the dates.',
              ),
            );
          const names = overlaps.map(x => ds.tenants.find(t => t.id === x.tenantId)?.name || '—').join(', ');
          if (
            !confirm(
              L(
                `Önceki sözleşme (${names}) ${fmtDate(addDays(from, -1))} tarihinde kapatılsın mı?`,
                `Close the previous lease (${names}) on ${fmtDate(addDays(from, -1))}?`,
              ),
            )
          )
            return;
          closing = overlaps.map(x => ({ ...x, ended: addDays(from, -1), reason: x.reason || 'ended' }));
        }
        if (
          auto &&
          candidate.some(
            r =>
              r.id !== recId &&
              (!r.end || r.end >= track.slice(0, 7)) &&
              (!r.start || r.start <= leaseEnd(next).slice(0, 7)),
          )
        )
          throw Error(
            L(
              'Aktif kira tekrarı mevcut. Yeni sözleşmeye bağlayın veya önce devre dışı bırakın.',
              'Existing active rent recurrence. Link it or deactivate it first.',
            ),
          );
        if (
          old &&
          fresh.taxLocks?.some(x => x.start <= leaseEnd(c) && x.end >= c.from) &&
          JSON.stringify(next) !== JSON.stringify(c)
        )
          throw Error(
            L(
              'Sözleşme kilitli bir vergi dönemine denk geliyor. Önce kilidi açın.',
              'Lease overlaps a locked tax period. Unlock it first.',
            ),
          );
        const extra = $$('.tn-extra').map(x => x.value.trim().replace(/\s+/g, ' ')).filter(Boolean),
          people = [{ id, name, fields: [] }, ...extra.map(n => ({ id: uid(), name: n, fields: [] }))];
        const tenants = mv('tenantId')
          ? ds.tenants
          : [...ds.tenants, { id, name: joinTenantNames(people), fields: [], deposits: [], ...(extra.length ? { people } : {}) }];
        const leases = [
            ...ds.leases.filter(x => x.id !== c.id).map(x => closing.find(y => y.id === x.id) || x),
            next,
          ],
          changes = [];
        for (const t of D.tx.filter(t => t.pending && t.recurringId === recId && t.recurPeriod)) {
          const occurrence = recurrenceAt(
            { leaseId: c.id, lease: next, day: next.day, active: next.auto },
            t.recurPeriod,
          );
          if (!occurrence) changes.push({ ...t, deleted: true, updatedAt: Date.now() });
          else if (t.amount !== occurrence.r.amount || t.date !== occurrence.date)
            changes.push({
              ...t,
              amount: occurrence.r.amount,
              date: occurrence.date,
              rate: null,
              rateSource: '',
              rateDate: '',
              updatedAt: Date.now(),
            });
        }
        if (
          changes.length &&
          !confirm(
            L(
              changes.length + ' bekleyen kira kaydı güncellenecek veya durdurulacak. Devam?',
              changes.length + ' pending rent records will change or stop. Continue?',
            ),
          )
        )
          return;
        await propertyCommit({ ...fresh, tenants, leases }, changes);
        const files = [...($('#leaseDocs', root)?.files || [])];
        if (files.length) {
          const tenant = tenants.find(x => x.id === id),
            type = mv('leaseDocType') || 'contract';
          let added = 0;
          for (const file of files)
            try {
              await addTenantDocument(propById(p.id), tenant, file, type, from);
              added++;
            } catch (err) {
              toast(file.name + ': ' + err.message, 5000);
            }
          if (added) toast(L(`${added} belge kaydedildi`, `${added} documents saved`));
        }
        closeModal();
        render();
      });
    },
  );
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
// Sahiplik oranları iki kişilik: o1 / o2. Adlar kodda değil, bu cihazın ayarında (ownerNames) durur.
function ownerNames() {
  const n = store('ownerNames') || {};
  return { o1: String(n.o1 || '').slice(0, 40), o2: String(n.o2 || '').slice(0, 40) };
}
function ownerName(k) {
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
function ownershipShare(p, date, owner, jurisdiction) {
  if (!owner || owner === 'legacy') return jurisdiction === 'AU' ? (p.taxShare ?? 100) / 100 : 1;
  const v = [...(p.ownership || [])]
    .filter(s => s.date <= date)
    .sort((a, b) => a.date.localeCompare(b.date))
    .at(-1);
  return v ? Number(v[owner]) / 100 : null;
}
function ownershipForm(properties) {
  const rows = properties.map(p => ({
    p,
    history: [...(p.ownership || [])].sort((a, b) => a.date.localeCompare(b.date)),
  }));
  openModal(
    '<h3>' +
      L('Sahiplik oranları', 'Ownership shares') +
      '</h3><p class="small muted">' +
      L(
        'Yalnız vergi raporunda kullanılır. Eski tek pay, siz atayana kadar mevcut rapor payı olarak kalır.',
        'Tax reports only. Legacy single share remains unassigned until you define ownership.',
      ) +
      '</p><div class="mlform"><div class="fields2">' +
      field('ownN1', '1. kişinin adı|Person 1 name', ownerNames().o1, 'text') +
      field('ownN2', '2. kişinin adı|Person 2 name', ownerNames().o2, 'text') +
      '</div><p class="small muted">' +
      L('Adlar sadece bu cihazda saklanır.', 'Names are stored on this device only.') +
      '</p>' +
      rows
        .map(
          ({ p, history }, i) =>
            '<section class="formgroup own-row" data-own="' +
            i +
            '"><h4>' +
            esc(p.name) +
            '</h4><div class="own-history">' +
            history
              .map(
                h =>
                  '<div class="spread small"><span>' +
                  fmtDate(h.date) +
                  ' · ' +
                  esc(ownerName('o1')) +
                  ' %' +
                  h.o1 +
                  ' · ' +
                  esc(ownerName('o2')) +
                  ' %' +
                  h.o2 +
                  '</span><button type="button" class="btn small" data-own-edit="' +
                  esc(h.date) +
                  '">' +
                  L('Düzenle', 'Edit') +
                  '</button></div>',
              )
              .join('') +
            '</div><div class="fields2 own-fields">' +
            field('ownDate' + i, 'Geçerlilik tarihi|Effective date', '', 'date') +
            field('ownE' + i, ownerName('o1') + ' (%)|' + ownerName('o1') + ' (%)', '') +
            field('ownS' + i, ownerName('o2') + ' (%)|' + ownerName('o2') + ' (%)', '') +
            '</div><small>' +
            L('Önceki rapor payı', 'Legacy report share') +
            ': ' +
            (p.taxShare ?? 100) +
            '%</small></section>',
        )
        .join('') +
      '<div class="row formfoot">' +
      mb('exit', 'Vazgeç|Cancel') +
      mb('ok', 'Kaydet|Save', 'primary') +
      '</div></div>',
    root => {
      rows.forEach(({ history }, i) =>
        $$('[data-own-edit]', $('[data-own="' + i + '"]', root)).forEach(
          b =>
            (b.onclick = () => {
              const h = history.find(h => h.date === b.dataset.ownEdit);
              ml('ownDate' + i).value = h.date;
              ml('ownE' + i).value = h.o1;
              ml('ownS' + i).value = h.o2;
            }),
        ),
      );
      mc('exit', requestCloseModal);
      mc('ok', async () => {
        store('ownerNames', { o1: mv('ownN1').trim().slice(0, 40), o2: mv('ownN2').trim().slice(0, 40) });
        const changes = [];
        for (let i = 0; i < rows.length; i++) {
          const { p, history } = rows[i],
            date = mv('ownDate' + i),
            e = mv('ownE' + i),
            s = mv('ownS' + i);
          if (!date && !e && !s) continue;
          if (
            !Mortgage.valid(date) ||
            !e ||
            !s ||
            !Number.isFinite(+e) ||
            !Number.isFinite(+s) ||
            +e < 0 ||
            +s < 0 ||
            +e > 100 ||
            +s > 100 ||
            +e + +s > 100.000001
          )
            throw Error(
              esc(p.name) +
                ': ' +
                L(
                  'Tarih ve oranları kontrol edin. Toplam en fazla %100.',
                  'Check date and shares; total cannot exceed 100%.',
                ),
            );
          const until = history.find(h => h.date > date)?.date || '9999-12-31';
          if (p.taxLocks?.some(x => x.end >= date && x.start < until))
            throw Error(p.name + ': ' + L('Vergi dönemi kilitli.', 'Tax period locked.'));
          changes.push({
            ...propById(p.id),
            ownership: [...history.filter(h => h.date !== date), { date, o1: +e, o2: +s }].sort((a, b) =>
              a.date.localeCompare(b.date),
            ),
            updatedAt: Date.now(),
          });
        }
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
// Notice counts are actionable, independent of the chosen report year.
function actionNotices(today = todayISO()) {
  const out = [],
    seen = new Set();
  function push(p, date, id, label) {
    if (!p || p.archived || date > today || seen.has(id)) return;
    seen.add(id);
    out.push({ p, date, id, label });
  }
  for (const t of D.tx) {
    if (!t.pending || t.possibleDuplicate || t.date > today) continue;
    const p = propById(t.propertyId);
    let date = t.type === 'in' ? addDays(t.date, 3) : t.date;
    if (t.loanId) {
      const l = loanBy(t.loanId);
      if (!l?.notify || l.closed) continue;
      date = addDays(t.date, l.delay || 0);
    }
    push(p, date, t.id, t.desc);
  }
  // Current and past due recurring entries, bounded by their actual tracking dates and 12 months.
  for (let i = 0; i < 12; i++) {
    const k = Mortgage.month(today.slice(0, 7) + '-01', -i, 1).slice(0, 7);
    for (const x of plannedForMonth(k)) {
      if (x.r.type === 'in' && !isRental(x.p)) continue;
      const date = x.r.type === 'in' ? addDays(x.dueDate, 3) : x.dueDate;
      push(x.p, date, x.r.id + ':' + k, x.r.desc);
    }
  }
  return out;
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
      if (!c.to || c.ended || !Mortgage.valid(c.to)) continue;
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
  return result;
}

// Property-level document list (tenant documents remain in the tenant archive).
function propertyDocsView(p, date) {
  const docs = D.docs
    .filter(d => d.propertyId === p.id && !d.tenantId)
    .sort((a, b) => b.date.localeCompare(a.date));
  openModal(
    '<div class="spread"><h3>' +
      esc(p.name) +
      ' · ' +
      L('Belgeler', 'Documents') +
      '</h3><button id="pdClose" class="link">' +
      L('Kapat', 'Close') +
      '</button></div><button class="btn primary block" id="pdAdd">' +
      L('Belge ekle', 'Add document') +
      '</button><div class="history-list">' +
      docs
        .map(
          d =>
            '<div class="history-row"><strong>' +
            esc(d.filename) +
            '</strong><div class="spread"><small>' +
            fmtDate(d.date) +
            '</small><div class="row"><button class="btn small" data-pdopen="' +
            esc(d.id) +
            '">' +
            L('Aç', 'Open') +
            '</button><button class="btn small" data-pdmenu="' +
            esc(d.id) +
            '">⋯</button></div></div></div>',
        )
        .join('') +
      '</div>',
    () => {
      $('#pdClose').onclick = closeModal;
      $('#pdAdd').onclick = () => propertyDocumentForm(date || todayISO(), p.id);
      $$('[data-pdmenu]').forEach(
        b => (b.onclick = () => docMenu(D.docs.find(d => d.id === b.dataset.pdmenu))),
      );
      $$('[data-pdopen]').forEach(
        b =>
          (b.onclick = async () => {
            try {
              const d = await DB.get('docs', b.dataset.pdopen);
              await deliver(
                d.blob || new Blob([await downloadCloudDocument(d, d.size)], { type: d.mime }),
                d.filename,
              );
            } catch (e) {
              toast(e.message);
            }
          }),
      );
    },
  );
}
/** Ay ekle; ayın günü yoksa ayın son günü (31 Ocak + 1 ay = 28/29 Şubat). */
function addMonthsISO(iso, n) {
  const [y, m, d] = iso.split('-').map(Number),
    t = new Date(Date.UTC(y, m - 1 + n, 1)),
    last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
const DEPOSIT_TYPES = {
  security: 'Güvence depozitosu (security deposit / bond)|Security deposit / bond',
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
  const bal = {};
  for (const x of [...rows].filter(x => !x.planned).sort((a, b) => a.date.localeCompare(b.date))) {
    const k = depType(x);
    bal[k] = Money.add(bal[k] || 0, depSigned(x));
    if (bal[k] < -0.005)
      throw Error(
        L(
          `${depTypeShort(x)}: bir tarihte bakiye eksiye düşüyor.`,
          `${depTypeShort(x)}: balance would be negative on a date.`,
        ),
      );
  }
  return bal;
}
/** Evin bütün depozito hareketleri: [{p, t, x}] */
function depositItems(p) {
  return leaseData(p).tenants.flatMap(t => (t.deposits || []).map(x => ({ p, t, x })));
}
async function depositUpdate(p, tenantId, fn) {
  const fresh = propById(p.id),
    d = leaseData(fresh),
    t = d.tenants.find(x => x.id === tenantId);
  if (!t) throw Error(L('Kiracı bulunamadı.', 'Tenant not found.'));
  const next = fn(t.deposits || []);
  depositBalances(next);
  const tenant = { ...t, deposits: next };
  await save('props', { ...fresh, leases: d.leases, tenants: d.tenants.map(x => (x.id === t.id ? tenant : x)) });
  return tenant;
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
  const tenant = await depositUpdate(p, tenantId, rows => rows.filter(y => y.id !== depId));
  const linked = x.txId && D.tx.find(y => y.id === x.txId);
  if (linked) await softDelete('tx', { ...linked });
  return tenant;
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
    (tx ? '<span class="tag in">' + L('gelire yazıldı', 'recorded as income') + '</span> ' : '') +
    '<div class="row" style="gap:6px;margin-top:4px">' +
    '<button class="btn small" data-depcal="' + esc(t.id) + '|' + esc(x.id) + '">📅</button>' +
    (x.planned ? '<button class="btn small primary" data-deprecv="' + esc(t.id) + '|' + esc(x.id) + '">' + L('Alındı', 'Received') + '</button>' : '') +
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
        x && calendarDialog(depositEvent(propById(p.id), t, x));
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
        if (!confirm(x.txId ? L('Hareket ve ona bağlı gelir kaydı silinsin mi?', 'Delete movement and its income entry?') : L('Hareket silinsin mi?', 'Delete movement?'))) return;
        try {
          await depositDelete(p, tid, id);
          after(tid);
        } catch (e) {
          toast(e.message);
        }
      }),
  );
}
function tenantDeposits(p, t) {
  p = propById(p.id) || p;
  t = leaseData(p).tenants.find(x => x.id === t.id) || t;
  const rows = [...(t.deposits || [])].sort((a, b) => b.date.localeCompare(a.date)),
    bal = depositBalances(rows),
    planned = rows.filter(x => x.planned),
    total = Money.sum(Object.values(bal));
  openModal(
    '<h3>' + esc(t.name) + ' · ' + L('Depozito', 'Deposit') + '</h3>' +
      ms('Emanet bakiye (toplam)|Held balance (total)', fmtMoney(total, p.currency)) +
      Object.entries(bal)
        .filter(([, v]) => Math.abs(v) > 0.005)
        .map(([k, v]) => ms(DEPOSIT_TYPES[k].replace(/\s*\(.*?\)/g, ''), fmtMoney(v, p.currency)))
        .join('') +
      (planned.length ? ms('Bekleyen taksit|Pending instalments', planned.length + ' · ' + fmtMoney(Money.sum(planned, x => x.amount), p.currency)) : '') +
      '<div class="mlform"><div class="fields2">' +
      field('depositDate', 'Tarih (taksitliyse ilk taksit)|Date (first instalment)', todayISO(), 'date') +
      field('depositType', 'Tür|Type', 'security', DEPOSIT_TYPES) +
      field('depositKind', 'Hareket|Movement', 'received', DEPOSIT_KINDS) +
      field('depositAmount', 'Tutar (taksitliyse toplam)|Amount (total if instalments)', '') +
      field('depositCount', 'Taksit sayısı (ayda bir)|Instalments (monthly)', '1', 'int').replace('<label class="fld">', '<label class="fld" id="depInstBox">') +
      field('depositNote', 'Not|Note', '', 'text') +
      '</div><label class="checks" id="depPlanBox"><label><input type="checkbox" id="ml_depositPlanned"> ' + L('Henüz alınmadı (planlı)', 'Not received yet (planned)') + '</label></label>' +
      '<label class="checks" id="depIncomeBox" hidden><label><input type="checkbox" id="ml_depositIncome"> ' + L('Gelire de yaz (kira geliri olarak)', 'Also record as income (rental income)') + '</label></label>' +
      '<p class="small muted">' +
      L(
        'Depozito gelir değildir; gelir-gider toplamlarına, Excel kârına ve vergi satırlarına girmez. İleri tarihli ya da taksitli girişler "planlı" olur; Kayıtlar\'da da görünür, "Alındı" dersin. Alıkonulan kısmı vergide gelir saymak gerekiyorsa "Gelire de yaz"ı işaretle.',
        'Deposits are not income: they stay out of totals, Excel profit and tax lines. Future or instalment entries are "planned"; they also show in Entries where you mark them received. Tick "Also record as income" if a retained amount is taxable.',
      ) +
      '</p><div class="row formfoot">' + mb('exit', 'Kapat|Close') + mb('depositAdd', 'Ekle|Add', 'primary') + '</div></div>' +
      '<div id="depRows">' + rows.map(x => depositRowHTML({ p, t, x }, false)).join('') + '</div>',
    root => {
      const sync = () => {
        const k = mv('depositKind');
        $('#depInstBox').hidden = k !== 'received';
        $('#depPlanBox').hidden = k !== 'received';
        $('#depIncomeBox').hidden = k !== 'retained';
      };
      ml('depositKind').onchange = sync;
      sync();
      mc('exit', () => {
        closeModal();
        render();
      });
      mc('depositAdd', async () => {
        const date = mv('depositDate'),
          amount = mn('depositAmount'),
          kind = mv('depositKind'),
          type = mv('depositType'),
          note = mv('depositNote').trim(),
          count = kind === 'received' ? Math.max(1, Math.min(36, parseInt(mv('depositCount'), 10) || 1)) : 1,
          plannedAll = kind === 'received' && ml('depositPlanned').checked,
          today = todayISO();
        if (!Mortgage.valid(date) || !(amount > 0) || !Number.isFinite(amount))
          throw Error(L('Tarih ve tutarı kontrol edin.', 'Check date and amount.'));
        if (kind !== 'received' && date > today)
          throw Error(L('İade/alıkoyma ileri tarihli olamaz.', 'Return/retention cannot be in the future.'));
        const cents = Money.cents(amount),
          each = Math.floor(cents / count),
          adds = [];
        for (let i = 0; i < count; i++) {
          const d = i ? addMonthsISO(date, i) : date,
            a = (i === count - 1 ? cents - each * (count - 1) : each) / 100;
          adds.push({
            id: uid(),
            date: d,
            amount: a,
            kind,
            type,
            note: count > 1 ? (note ? note + ' · ' : '') + (i + 1) + '/' + count : note,
            ...(kind === 'received' && (plannedAll || d > today) ? { planned: true } : {}),
          });
        }
        if (kind === 'retained' && ml('depositIncome').checked) {
          const r = await Rates.get(p.currency, date),
            txId = uid();
          await save('tx', {
            id: txId,
            type: 'in',
            propertyId: p.id,
            currency: p.currency,
            date,
            category: 'Diğer kira geliri',
            desc: t.name + ' · ' + L('alıkonulan depozito', 'retained deposit'),
            amount,
            rate: r ? r.rate : null,
            rateSource: r ? r.source : '',
            rateDate: r ? r.rateDate : '',
            depositId: adds[0].id,
            createdBy: who(),
          });
          adds[0].txId = txId;
        }
        const tenant = await depositUpdate(p, t.id, rows => [...rows, ...adds]);
        tenantDeposits(p, tenant);
      });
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
    '<div class="section-title">' + L('Depozito', 'Deposit') + ' <span class="muted small">· ' + L('gelire dahil değil', 'not income') + '</span></div><div class="card" id="depMonth">' +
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
  if (p.taxShare != null && (!finite(p.taxShare) || p.taxShare > 100)) bad();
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
      bad();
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
    bad();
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
    bad();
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
    bad();
  if (p.tz !== undefined && p.tz !== '' && !validTZ(p.tz)) bad();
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
    bad();
  if (p.leases !== undefined) {
    if (
      !arr(p.leases, 2000) ||
      p.leases.some(
        c =>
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
          c.rents.some(x => !x || !Mortgage.valid(x.date) || !finite(x.amount)),
      )
    )
      bad();
    if (
      new Set(p.leases.map(c => c.id)).size !== p.leases.length ||
      new Set(p.leases.map(c => c.recId)).size !== p.leases.length
    )
      bad();
  }
}
