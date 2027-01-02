'use strict';
const Loans = { refresh: loanRefresh, reminders: loanReminders, view: loanView, pay: loanPay };
const M = Mortgage,
  plans = new Map(),
  loanBy = id => D.loans.find(l => l.id === id),
  paid = l => D.tx.filter(t => t.loanId === l.id && !t.pending && !t.loanAdjustment);
function loanRefresh() {
  plans.clear();
  for (const l of D.loans) {
    const p = propById(l.propertyId);
    if (!p) continue;
    let plan;
    try {
      plan = M.plan(l, paid(l), todayISO());
      plans.set(l.id, plan);
    } catch (e) {
      plans.set(l.id, { error: e.message, rows: [], postings: [], checks: [] });
      continue;
    }
    if (l.closed) continue;
    for (const x of plan.rows)
      if (!x.actual && x.date >= l.track && x.amount > 0) {
        // Bu taksite denk gelen bağlanmamış eski kayıt varsa ikinci bir "bekleyen" açma; eşleştirme listesinde çıkar
        if (legacyPayments(p, l, x).length) continue;
        const duplicate =
          D.recurring.some(
            r =>
              r.active !== false &&
              r.propertyId === p.id &&
              r.category === 'Kredi' &&
              (!r.start || r.start <= x.date.slice(0, 7)) &&
              (!r.end || r.end >= x.date.slice(0, 7)),
          );
        D.tx.push({
          id: `mt_${l.id}_${x.date}`,
          loanId: l.id,
          due: x.date,
          date: x.scheduled || x.date,
          type: 'out',
          propertyId: p.id,
          currency: p.currency,
          category: 'Kredi',
          amount: x.amount,
          possibleDuplicate: duplicate,
          interestVerified: false,
          interest: x.interest,
          principal: x.principal,
          desc: `${l.name} · ${x.i + 1}/${l.n}`,
          seq: x.i + 1,
          pending: true,
        });
      }
  }
}
function loanReminders(today, end) {
  return D.loans.flatMap(l => {
    const p = propById(l.propertyId);
    if (!p) return [];
    const result = M.reminders(l, plans.get(l.id)?.rows || [], today, end).map(({ id, tarih, row }) => ({
      id,
      tarih,
      t: D.tx.find(t => t.loanId === l.id && t.pending && !t.deleted && t.date === (row.scheduled || row.date)),
      metin: `${p.name} · ${l.name} · ${L('Ödeme onaylanmadı. Vade', 'Payment unconfirmed. Due')} ${fmtDate(row.scheduled || row.date)}`,
    }));
    if (l.notify && !l.closed) {
      for (const e of l.events.filter(e => ['rate', 'bank'].includes(e.kind))) {
        for (const n of [3, 0]) {
          const d = M.shift(e.date, -n);
          if (d >= today && d <= end)
            result.push({
              id: 'change:' + l.id + ':' + e.kind + ':' + e.date + ':' + n,
              tarih: d,
              metin:
                p.name +
                ' · ' +
                (e.kind === 'rate'
                  ? mt('Faiz değişikliği|Rate change')
                  : mt('Taksit değişikliği|Payment change')) +
                ' · ' +
                fmtDate(e.date) +
                (e.kind === 'rate' ? ' · ' + e.value + '%' : ''), // tutar yazılmaz: bu metin e-postaya gider
            });
        }
      }
      if (l.fixedUntil && M.valid(l.fixedUntil))
        for (const n of [30, 7, 0]) {
          const d = M.shift(l.fixedUntil, -n);
          if (d >= today && d <= end)
            result.push({
              id: 'fixed:' + l.id + ':' + n,
              tarih: d,
              metin: p.name + ' · ' + mt('Sabit faiz bitişi|Fixed rate ends') + ' · ' + fmtDate(l.fixedUntil),
            });
        }
    }
    if (l.notify && !l.closed && l.packageFee > 0 && M.valid(l.feeFirst)) {
      for (let i = 0; i < 110; i++) {
        const due = M.month(l.feeFirst, i * 12);
        if (due > end) break;
        const when = M.shift(due, l.delay);
        if (
          when >= today &&
          when <= end &&
          !l.events.some(
            e => e.kind === 'fee' && Math.abs(Date.parse(e.date) - Date.parse(due)) <= 30 * 864e5,
          )
        )
          result.push({
            id: 'loanfee:' + l.id + ':' + due,
            tarih: when,
            metin:
              p.name +
              ' · ' +
              mt('Paket ücreti kontrolü|Check annual package fee') +
              ' · ' +
              fmtMoney(l.packageFee, p.currency),
          });
      }
    }
    return result;
  });
}
const ml = k => document.getElementById('ml_' + k),
  mv = k => ml(k).value,
  mn = k => {
    const v = String(mv(k) ?? '').trim();
    return v === '' ? 0 : parseAmount(v);
  },
  mt = s => {
    const [a, b] = s.split('|');
    return L(a, b || a);
  };
function field(k, label, v = '', type = 'number') {
  const opts = typeof type === 'object';
  return `<label class="fld"><span>${mt(label)}</span>${
    opts
      ? `<select id="ml_${k}" class="sel">${Object.entries(type)
          .map(
            ([key, x]) => `<option value="${esc(key)}" ${key === v ? 'selected' : ''}>${esc(mt(x))}</option>`,
          )
          .join('')}</select>`
      : type === 'number'
        ? `<input class="inp" id="ml_${k}" value="${esc(v)}" type="text" inputmode="decimal" autocomplete="off" enterkeyhint="done">`
        : type === 'int'
          ? `<input class="inp" id="ml_${k}" value="${esc(v)}" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" enterkeyhint="done">`
          : `<input class="inp" id="ml_${k}" value="${esc(v)}" type="${type}"${type === 'text' ? ' autocomplete="off"' : ''}>`
  }</label>`;
}
const mb = (k, t, c = '') => `<button type="button" class="btn ${c}" id="ml_${k}">${mt(t)}</button>`,
  ms = (a, b) => `<div class="spread mlstat"><span>${mt(a)}</span><strong>${b}</strong></div>`,
  mc = (k, fn) => {
    ml(k).onclick = async e => {
      const b = e.currentTarget;
      b.disabled = true;
      try {
        await fn();
      } catch (err) {
        toast(err.message, 5000);
      } finally {
        b.disabled = false;
      }
    };
  };
function loanView() {
  const p = propById(S.propOpen);
  if (!p) {
    S.view = 'kayit';
    return render();
  }
  const loans = D.loans.filter(l => l.propertyId === p.id),
    money = n => fmtMoney(n, p.currency);
  $('#view').innerHTML =
    `<div class="spread">${mb('back', '‹ ' + esc(p.name))}<h2>Mortgage</h2></div>` +
    loans
      .map(l => {
        const z = plans.get(l.id);
        if (z.error)
          return (
            '<section class="card"><h3>' +
            esc(l.name) +
            '</h3><p class="late">' +
            esc(z.error) +
            '</p><div class="row">' +
            mb('edit' + l.id, 'Düzenle|Edit') +
            mb('event' + l.id, 'Hareketler|Events') +
            '</div></section>'
          );
        const rows = z.rows,
          a = paid(l),
          sum = k => money(Money.sum(a, t => t[k])),
          next = rows.find(x => !x.actual && x.date >= l.track && x.amount),
          last = rows.filter(x => x.actual).at(-1),
          pct = Math.round((100 * a.length) / l.n);
        return `<section class="card mlcard"><div class="mlhero"><div class="spread"><strong>${esc(l.name)}</strong><span>${l.closed ? mt('Arşiv|Archived') : loanModel(l) === 'annuity' ? mt('Sabit taksitli|Fixed instalment') + ' · ' + rateLabel(l, l.statedRate ?? l.rate) : mt('Değişken|Variable') + ' · ' + rateLabel(l, loanChanges(l).currentRate?.value ?? l.rate)}</span></div>
   <small>${mt(loanModel(l) === 'annuity' ? 'Kalan anapara|Remaining principal' : 'Güncel tahmini borç|Estimated current debt')}</small><h2>${money(loanDebt(l))}</h2>${fxSpan(loanDebt(l), p.currency, '', L('(bugünün kuruyla)', '(at today’s rate)'))}
   <progress value="${pct}" max="100"></progress><div class="spread">${a.length} / ${l.n} ${mt('onaylandı|confirmed')}<span>${pct}%</span></div></div>
   ${loanFinishHTML(p, l)}${loanChangeSummary(p, l)}${!l.closed && next ? ms('Sıradaki açık taksit|Next open payment', `${fmtDate(next.scheduled || next.date)} · ${money(next.amount)}`) : ''}
   ${loanModel(l) === 'annuity' ? ms('Kalan taksit toplamı|Remaining instalments total', money(rows.filter(x => x.date > todayISO()).reduce((s, x) => s + x.amount, 0))) + ms('Ödenen / kalan taksit|Paid / remaining', rows.filter(x => x.date <= todayISO()).length + ' / ' + rows.filter(x => x.date > todayISO()).length) : ''}${ms('Kayıtlı faiz payı|Recorded interest portion', sum('interest')) + ms('Ödenen anapara|Principal paid', sum('principal')) + ms('Toplam ödeme|Payments', sum('amount')) + (loanModel(l) === 'annuity' ? ms('Son vade|Last due', fmtDate(rows.at(-1)?.date || l.first)) : '') + ms('Tahmini kalan borç · plan sonu|Projected residual', money(z.remaining)) + ms('Offset tasarrufu · tahmin|Estimated offset savings', money(z.saved))}
   ${ms('Bugüne kadar tahmini kesilen faiz|Estimated interest charged to date', money(z.snapshot?.interest || 0))}${l.method === 'daily' ? ms('Faiz kesintisi · doğrulanmış|Verified interest postings', money(z.postings.filter(x => x.verified && x.date <= todayISO()).reduce((n, x) => n + x.amount, 0))) : ''}${D.tx.some(t => t.loanId === l.id && t.pending && t.possibleDuplicate) ? '<p class="late small">' + mt('Mevcut giderle eşleşebilecek taksit var. Ödeme planında kontrol edin.|Possible duplicate expense; reconcile in schedule.') + '</p>' : ''}${loanAnalytics(l, p, z)}
   ${(r => { const n = r.candidates.length + r.dupes.length + r.orphans.length + r.strays.length; return n ? `<div class="alert small">${L(`${n} ödeme eşleştirme bekliyor · Taksitler ve tarihler'e bakın`, `${n} payments need matching · see Instalments and dates`)}</div>` : ''; })(loanReconcile(p, l))}
   <div class="row">${mb('plan' + l.id, 'Taksitler ve tarihler|Instalments and dates', 'primary') + mb('event' + l.id, loanModel(l) === 'variable' ? 'Faiz, offset ve hareketler|Rates, offset & events' : 'Ek ödeme ve kontrol|Extra & checks') + mb('edit' + l.id, 'Düzenle|Edit') + mb('sim' + l.id, 'Simülasyon|Simulate') + mb('bulk' + l.id, 'Geçmişi onayla|Confirm history')}</div></section>`;
      })
      .join('') +
    `<div class="card">${mb('add', '+ Mortgage', 'primary')}<p class="small muted">${mt('Karma kredi için iki ayrı bölüm ekleyin. Ödenen tutarlar yalnızca onaylı kayıtları içerir.|Use two loans for split rates. Paid totals only include confirmed entries.')}</p></div>${useOf(p) === 'land' ? '' : '<div id="riBox"></div><div id="pjBox"></div>'}`;
  mc('back', () => closeProperty());
  if ($('#pjBox')) pjLoanCard(p, $('#pjBox'));
  Simple.loan(p, loans);
  rentInsteadCard(p, $('#riBox')).then(() => Simple.rentInstead($('#riBox'))).catch(console.warn);
  mc('add', () => loanEdit(p));
  fillFx($('#view'));
  for (const l of loans) {
    if (ml('plan' + l.id)) mc('plan' + l.id, () => loanSchedule(p, l));
    mc('event' + l.id, () => loanEvents(p, l));
    mc('edit' + l.id, () => loanEdit(p, l));
    if (ml('term' + l.id)) mc('term' + l.id, () => (loanEdit(p, l), ml('v_maturity')?.focus()));
    if (ml('sim' + l.id)) mc('sim' + l.id, () => loanSim(p, l));
    if (ml('bulk' + l.id)) mc('bulk' + l.id, () => loanBulk(p, l));
  }
}

// ---- Sade kredi formu (v0.12): iki tür — sabit taksitli (annuity) ve değişken faizli ----
const monthsBetween = (a, b) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7));
/** Bankanın taksitinden gerçek aylık oranı bul: taksit × anüite = anapara × (1+r)^ödemesizAy */
function solveAnnuityRate(balance, n, bank, d) {
  const g = r => bank * (r ? -Math.expm1(-n * Math.log1p(r)) / r : n) - balance * Math.pow(1 + r, d);
  if (!(g(0) >= 0)) return null;
  let lo = 0,
    hi = 0.25;
  if (g(hi) > 0) return null;
  for (let i = 0; i < 200; i++) {
    const m = (lo + hi) / 2;
    g(m) > 0 ? (lo = m) : (hi = m);
  }
  return (lo + hi) / 2;
}
/** Değişken kredide taksitle kaç ödemede biter (tahmin) */
function periodsFor(balance, annual, payment, freq) {
  const days = { weekly: 7, fortnight: 14 }[freq],
    r = (annual / 100) * (days ? days / 365 : 1 / 12);
  if (!(payment > 0)) return null;
  if (!r) return Math.ceil(balance / payment);
  if (payment <= balance * r) return null;
  return Math.min(4000, Math.ceil(-Math.log(1 - (balance * r) / payment) / Math.log1p(r)));
}
/** Değişken kredide sözleşmenin bitiş tarihine kadar kaç taksit var */
const loanTermCount = (first, maturity, freq) => {
  const days = { weekly: 7, fortnight: 14 }[freq];
  return days ? Math.floor(Math.round((Date.parse(maturity) - Date.parse(first)) / 864e5) / days) + 1 : monthsBetween(first, maturity) + (M.month(first, monthsBetween(first, maturity)) <= maturity ? 1 : 0);
};
/** Değişken kredinin iki bitişi: {contract, end, months (+ erken, − geç), left: sözleşme bitişinde kalan borç}. end '' ise bu ödemeyle bitmiyor */
function loanFinish(p, l) {
  if (loanModel(l) !== 'variable') return null;
  let b = pjLoanInit(p, l, {});
  // Plan, borç bitmeden taksit sayısı dolduğu için kesildiyse uzat (faiz sonradan artmış olabilir)
  if (b.residual > 1) b = pjLoanInit(p, { ...l, n: { weekly: 3900, fortnight: 2600 }[l.freq] || 1200 }, {});
  const paidOff = !(loanDebt(l) > 0.5),
    end = paidOff || b.residual > 1 ? '' : b.end,
    contract = l.maturity || '';
  return {
    contract,
    end,
    paidOff,
    months: contract && end ? pjMonths(end, contract) : 0,
    left: contract && !paidOff && (!end || end > contract) ? (b.next.filter(r => r.date <= contract).at(-1)?.balance ?? 0) : 0,
  };
}
const loanFinishWord = f =>
  f.months ? `${pjSpan(Math.abs(f.months))} ${f.months > 0 ? L('erken', 'early') : L('geç', 'late')}` : L('aynı ay', 'same month');
function loanFinishHTML(p, l) {
  let f = null;
  try {
    f = loanFinish(p, l);
  } catch {}
  if (!f || f.paidOff || l.closed) return '';
  const cell = (a, b, c = '') => `<div><small>${a}</small><strong class="${c}">${b}</strong></div>`;
  return `<div class="loan-ends">${cell(L('Sözleşme bitişi', 'Contract end'), f.contract ? fmtDate(f.contract) : `<button type="button" class="btn small" id="ml_term${l.id}">${L('Tarihi ekle', 'Add date')}</button>`)}${cell(L('Bu gidişle bitiş', 'At this pace'), f.end ? '≈ ' + esc(monthLabel(f.end.slice(0, 7))) : L('bitmiyor', 'never'), f.end ? '' : 'late')}${f.contract && f.end ? cell(L('Fark', 'Difference'), loanFinishWord(f), f.months > 0 ? 'pos' : f.months < 0 ? 'late' : '') : ''}</div>${f.left > 1 ? `<p class="small late">⚠️ ${L(`Bu ödemeyle sözleşme bittiğinde yaklaşık ${fmtMoney(f.left, p.currency)} borç kalır.`, `At this payment about ${fmtMoney(f.left, p.currency)} is still owed when the contract ends.`)}</p>` : ''}`;
}
/** Güncel borç: sabit taksitlide sözleşme anaparası, değişkende tahmini bakiye */
/** Alış ekranındaki kısa kredi kartı: ilerleme, ödenen/kalan taksit, kalan borç üç para biriminde */
function loanCardHTML(p, l) {
  const z = plans.get(l.id);
  if (!z || z.error) return `<div class="card mlcard"><strong>${esc(l.name)}</strong><p class="late small">${esc(z?.error || '')}</p></div>`;
  const today = todayISO(p),
    rows = z.rows,
    annuity = loanModel(l) === 'annuity',
    done = rows.filter(x => (x.scheduled || x.date) <= today).length,
    total = annuity ? l.n : rows.length,
    debt = loanDebt(l),
    start = annuity ? l.balance : l.balance,
    pct = annuity ? Math.round((100 * done) / Math.max(1, total)) : Math.max(0, Math.min(100, Math.round(100 * (1 - debt / Math.max(1, start)))));
  return `<div class="card mlcard loan-mini"><div class="spread"><strong>${esc(l.name)}</strong><span class="small muted">${annuity ? mt('Sabit taksitli|Fixed instalment') : mt('Değişken|Variable')} · ${rateLabel(l, l.statedRate ?? l.rate)}</span></div>
    <progress value="${pct}" max="100"></progress><div class="spread small"><span>${annuity ? `${done} / ${total} ${mt('taksit ödendi|instalments paid')} · ${total - done} ${mt('kaldı|left')}` : mt('Anapara ödenen|Principal repaid')}</span><span>%${pct}</span></div>
    ${ms('Kalan borç (bugün kapatırsak)|Remaining debt (if closed today)', fmtMoney(debt, p.currency))}<div class="right">${fxSpan(debt, p.currency, '', L('(bugünün kuruyla)', '(at today’s rate)'))}</div>
    ${annuity ? ms('Son taksit|Last instalment', fmtDate(rows.at(-1)?.date || l.first)) : ''}</div>`;
}
function loanDebt(l) {
  const z = plans.get(l.id);
  if (l.model === 'annuity' && z?.rows && !z.error) {
    const r = z.rows.filter(x => x.date <= todayISO()).at(-1);
    return r ? r.contract : l.balance;
  }
  const a = paid(l).sort((x, y) => x.due.localeCompare(y.due));
  return z?.snapshot?.balance ?? a.at(-1)?.closing ?? l.balance;
}
function loanModel(l) {
  return l.model || (l.method === 'daily' ? 'variable' : 'annuity');
}
/** Kredi formu. opts.mount verilirse form o kutunun içine çizilir (Alış ekranında gömülü);
 *  kaydetme opts.onReady'e verilen save() ile yapılır. opts.prefill yeni kredide alanları doldurur. */
function loanEdit(p, old, opts = {}) {
  const embedded = !!opts.mount;
  const money = n => fmtMoney(n, p.currency),
    au = p.currency === 'AUD';
  let model = old ? loanModel(old) : au ? 'variable' : 'annuity';
  const o = old || {};
  const guessStart = o.loanStart || (o.start && o.first && o.start < M.month(o.first, -1) ? o.start : '');
  const vals = {
    name: o.name || '',
    a_balance: model === 'annuity' ? (o.balance ?? '') : '',
    a_start: guessStart,
    a_first: model === 'annuity' ? o.first || '' : '',
    a_n: model === 'annuity' ? (o.n ?? '') : '',
    a_bank: model === 'annuity' ? o.bank || '' : '',
    a_unit: model === 'annuity' && old ? rateUnit(o) : au ? 'y' : 'm',
    a_rate: model === 'annuity' ? rateToUnit('annuity', model === 'annuity' && old ? rateUnit(o) : au ? 'y' : 'm', o.statedRate ?? o.rate ?? '') : '',
    a_business: model === 'annuity' && ['tr', 'weekend', 'none'].includes(o.business) ? o.business : 'tr',
    v_balance: model === 'variable' ? (o.balance ?? '') : '',
    v_asof: model === 'variable' ? o.start || todayISO() : todayISO(),
    v_unit: model === 'variable' && old ? rateUnit(o) : p.country === 'TR' ? 'm' : 'y',
    v_rate: model === 'variable' ? rateToUnit('variable', model === 'variable' && old ? rateUnit(o) : p.country === 'TR' ? 'm' : 'y', o.rate ?? '') : '',
    v_bank: model === 'variable' ? o.bank || '' : '',
    v_freq:
      model === 'variable' && ['fortnight', 'weekly', 'monthly'].includes(o.freq) ? o.freq : 'fortnight',
    v_first: model === 'variable' ? o.first || '' : '',
    v_post: o.post || 26,
    v_offset: model === 'variable' ? o.offset || '' : '',
    v_business: model === 'variable' && ['sa', 'weekend', 'none'].includes(o.business) ? o.business : 'sa',
    v_maturity: o.maturity || '',
    track: o.track || (old ? '' : todayISO().slice(0, 8) + '01'),
    delay: o.delay ?? 3,
    ...(!old && opts.prefill ? opts.prefill : {}),
  };
  const F = (k, label, type = 'number') => field(k, label, vals[k], type);
  (embedded ? (html, fn) => ((opts.mount.innerHTML = html), fn(opts.mount)) : openModal)(
    `${embedded ? '' : `<div class="spread"><h3>${mt(old ? 'Krediyi düzenle|Edit loan' : 'Yeni kredi|New loan')} · ${esc(p.name)}</h3><span class="tag">${esc(p.currency)}</span></div>`}<div class="mlform">
  <div class="seg" id="ml_model"><button type="button" data-model="annuity">${mt('Sabit taksitli|Fixed instalment')}</button><button type="button" data-model="variable">${mt('Değişken faizli|Variable rate')}</button></div>
  <p class="small muted" id="ml_modelhint"></p>
  ${F('name', 'Banka / kredi adı|Bank / loan name', 'text')}
  <section class="formgroup" data-show="annuity"><div class="fields2">
   ${F('a_balance', 'Anapara (çekilen kredi)|Principal borrowed') + F('a_bank', 'Taksit tutarı (bankadaki)|Instalment (from bank)')}
   ${F('a_first', 'İlk taksit tarihi|First instalment date', 'date') + F('a_n', 'Taksit sayısı|Number of instalments', 'int')}
   <div class="rate-pair">${F('a_rate', 'Faiz / kâr oranı (%)|Rate (%)') + field('a_unit', 'Birim|Unit', vals.a_unit, RATE_UNITS)}</div>${F('a_start', 'Kredi kullanım tarihi (ödemesiz dönem varsa)|Loan drawdown date (if grace period)', 'date')}
  </div>${field('a_business', 'Taksit günü tatile denk gelirse|If due date is a holiday', vals.a_business, { tr: 'Hafta sonu ve resmi tatilde sonraki iş günü|Next business day (weekends & TR holidays)', weekend: 'Hafta sonunda sonraki iş günü|Next business day (weekends)', none: 'Takvim günü|Calendar day' })}
  <p class="small muted">${mt('Taksit tutarını bankadan aynen gir; uygulama gerçek oranı ve ödemesiz dönemin faizini bundan hesaplar. Oran sadece taksit boşsa kullanılır.|Enter the instalment exactly as the bank shows; the app derives the exact rate and grace-period interest. The rate is only used if the instalment is blank.')}</p></section>
  <section class="formgroup" data-show="variable"><div class="fields2">
   ${F('v_balance', 'Bakiye|Balance') + F('v_asof', 'Bakiye tarihi|Balance date', 'date')}
   <div class="rate-pair">${F('v_rate', 'Faiz (%)|Rate (%)') + field('v_unit', 'Birim|Unit', vals.v_unit, RATE_UNITS)}</div>${F('v_bank', 'Taksit tutarı|Repayment')}
   ${field('v_freq', 'Ödeme sıklığı|Frequency', vals.v_freq, { fortnight: '14 günde bir|Fortnightly', weekly: 'Haftalık|Weekly', monthly: 'Aylık|Monthly' }) + F('v_first', 'Sonraki taksit tarihi|Next repayment date', 'date')}
   ${F('v_maturity', 'Kredi bitiş tarihi (bankadaki, isteğe bağlı)|Loan end date (from bank, optional)', 'date')}
   ${F('v_post', 'Faiz kesim günü|Interest posting day', 'int') + F('v_offset', 'Offset bakiyesi (isteğe bağlı)|Offset balance (optional)')}
  </div>${field('v_business', 'İş günü kuralı|Business day rule', vals.v_business, { sa: 'SA tatilleri ve hafta sonu|SA holidays & weekends', weekend: 'Hafta sonu|Weekends', none: 'Takvim günü|Calendar days' })}
  <p class="small muted">${mt('Bankadaki bugünkü (ya da bir tarihteki) bakiyeden başla; eski geçmişi girmen gerekmez. Geçmiş faiz için bankanın kestiği tutarlar esas alınır (Hareketler).|Start from the bank balance on a date; no need to enter old history. Past interest uses the amounts the bank posted (Events).')}</p></section>
  <div class="fields2">${F('track', 'Takibe başlama tarihi (öncesi ödenmiş sayılır)|Track from (earlier assumed paid)', 'date') + F('delay', 'Onaylanmazsa kaç gün sonra anımsat|Remind after (days)', 'int')}</div>
  <label class="mlcheck"><input id="ml_notify" type="checkbox" ${o.notify !== false ? 'checked' : ''}> ${mt('Ödenmediyse anımsat|Remind if unpaid')}</label>
  ${old ? `<label class="mlcheck"><input id="ml_closed" type="checkbox" ${o.closed ? 'checked' : ''}> ${mt('Krediyi arşivle (kapandı / refinanse)|Archive loan (closed / refinanced)')}</label>` : ''}
  <div id="ml_preview" class="mlpreview" aria-live="polite"></div>
  ${embedded ? '' : `<div class="row formfoot">${old ? mb('del', 'Sil|Delete', 'danger') : ''}${mb('cancel', 'Vazgeç|Cancel') + mb('save', 'Kaydet|Save', 'primary')}</div>`}</div>`,
    root => {
      const num = k => {
        const v = mv(k).trim();
        return v === '' ? null : parseAmount(v);
      };
      function setModel(m) {
        model = m;
        $$('#ml_model button', root).forEach(b => b.classList.toggle('on', b.dataset.model === m));
        $$('[data-show]', root).forEach(s => (s.hidden = s.dataset.show !== m));
        ml('modelhint').textContent =
          m === 'annuity'
            ? mt(
                'Taksiti baştan belli krediler (TR konut kredisi, katılım finansmanı).|Loans with a fixed instalment schedule.',
              )
            : mt(
                'Faizi bakiyeye göre işleyen krediler (AU home loan, offset).|Interest on daily balance (AU home loans, offset).',
              );
        preview();
      }
      function build() {
        const err = (k, tr, en) => {
          const e = Error(mt(tr + '|' + en));
          e.field = k;
          throw e;
        };
        const name = mv('name').trim() || mt('Kredi|Loan');
        const keep = {
          id: o.id || uid(),
          propertyId: p.id,
          events: o.events || [],
          holidays: o.holidays || [],
          notify: ml('notify').checked,
          closed: !!ml('closed')?.checked,
          delay: Math.max(0, Math.round(num('delay') ?? 3)),
          repeat: o.repeat || 0,
          before: o.before || 0,
          name,
        };
        if (model === 'annuity') {
          const balance = num('a_balance'),
            first = mv('a_first'),
            n = num('a_n'),
            bankIn = num('a_bank'),
            stated = rateFromUnit('annuity', mv('a_unit'), num('a_rate')),
            start = mv('a_start');
          if (!(balance > 0)) err('a_balance', 'Anapara gerekli', 'Principal required');
          if (!M.valid(first)) err('a_first', 'İlk taksit tarihi gerekli', 'First instalment date required');
          if (!(Number.isInteger(n) && n > 0 && n <= 600))
            err('a_n', 'Taksit sayısı 1–600 olmalı', 'Instalments 1–600');
          if (start && (!M.valid(start) || start > first))
            err(
              'a_start',
              'Kredi kullanım tarihi ilk taksitten önce olmalı',
              'Drawdown must precede first instalment',
            );
          const d = start ? Math.max(0, monthsBetween(start, first) - 1) : 0;
          let r,
            bank = bankIn;
          if (bank > 0) {
            r = solveAnnuityRate(balance, n, bank, d);
            if (r === null)
              err(
                'a_bank',
                'Bu taksitle kredi kapanmıyor; tutarı ve taksit sayısını kontrol et',
                'Instalment does not repay the loan; check amount and count',
              );
          } else {
            if (!(stated >= 0)) err('a_rate', 'Taksit ya da oran gerekli', 'Enter instalment or rate');
            r = stated / 100;
            const open = balance * Math.pow(1 + r, d);
            bank = M.round(M.pmt(open, r, n));
          }
          const opening = balance * Math.pow(1 + r, d);
          return {
            ...keep,
            model: 'annuity',
            kind: 'Fixed',
            method: 'monthly',
            freq: 'monthly',
            balance,
            n,
            bank,
            rate: r * 100,
            statedRate: stated ?? undefined,
            rateUnit: mv('a_unit'),
            loanStart: start || '',
            start: M.month(first, -1),
            first,
            grace: 'manual',
            opening,
            skip: 0,
            io: 0,
            extra: 0,
            offset: 0,
            interval: 14,
            other: 15,
            post: 1,
            repayMode: 'direct',
            monthlyBank: 0,
            business: mv('a_business'),
            track: mv('track') || first,
            graceMonths: d,
          };
        }
        const balance = num('v_balance'),
          asof = mv('v_asof'),
          rate = rateFromUnit('variable', mv('v_unit'), num('v_rate')),
          bank = num('v_bank'),
          freq = mv('v_freq'),
          first = mv('v_first'),
          post = Math.round(num('v_post') ?? 26),
          offset = num('v_offset') || 0,
          maturity = mv('v_maturity');
        if (!(balance > 0)) err('v_balance', 'Bakiye gerekli', 'Balance required');
        if (!M.valid(asof)) err('v_asof', 'Bakiye tarihi gerekli', 'Balance date required');
        if (!(rate >= 0 && rate <= 50)) err('v_rate', 'Yıllık faiz gerekli', 'Annual rate required');
        if (!(bank > 0)) err('v_bank', 'Taksit tutarı gerekli', 'Repayment required');
        if (!M.valid(first) || first < asof)
          err(
            'v_first',
            'Sonraki taksit, bakiye tarihinden sonra olmalı',
            'Next repayment must be on/after the balance date',
          );
        if (!(post >= 1 && post <= 31)) err('v_post', 'Faiz kesim günü 1–31', 'Posting day 1–31');
        if (maturity && (!M.valid(maturity) || maturity <= first || monthsBetween(asof, maturity) > 720))
          err('v_maturity', 'Bitiş tarihi, sonraki taksitten sonra ve en çok 60 yıl içinde olmalı', 'End date must be after the next repayment and within 60 years');
        const n = periodsFor(Math.max(0, balance - offset), rate, bank, freq);
        if (n === null) err('v_bank', 'Taksit, faizi karşılamıyor', 'Repayment does not cover interest');
        return {
          ...keep,
          model: 'variable',
          rateUnit: mv('v_unit'),
          kind: 'Variable',
          method: 'daily',
          freq,
          balance,
          rate,
          bank,
          start: asof,
          first,
          n: Math.min(4000, maturity ? Math.max(n + 12, loanTermCount(first, maturity, freq)) : n + 12),
          maturity,
          post,
          offset,
          grace: 'free',
          skip: 0,
          io: 0,
          extra: 0,
          opening: 0,
          interval: 14,
          other: 15,
          repayMode: 'direct',
          monthlyBank: 0,
          business: mv('v_business'),
          track: mv('track') || first,
        };
      }
      function preview() {
        $$('.mlform [aria-invalid]', root).forEach(i => {
          i.removeAttribute('aria-invalid');
          i.parentElement.querySelector('.field-error')?.remove();
        });
        try {
          const a = build();
          M.check(a);
          const z = M.plan(a, old ? paid(o) : []);
          const today = todayISO();
          const done = z.rows.filter(x => x.date <= today),
            left = z.rows.filter(x => x.date > today),
            next = left[0];
          let h = '';
          if (a.model === 'annuity') {
            h +=
              (a.statedRate != null && num('a_bank') > 0
                ? ms('Hesaplanan oran|Derived rate', rateLabel(a, a.rate)) +
                  ms('Bankanın yazdığı|Bank states', rateLabel(a, a.statedRate))
                : ms('Oran|Rate', rateLabel(a, a.rate))) +
              (num('a_bank') > 0 ? '' : ms('Hesaplanan taksit|Calculated instalment', money(a.bank))) +
              ms('Ödenen / kalan taksit|Paid / remaining', done.length + ' / ' + left.length) +
              (next
                ? ms(
                    'Sıradaki taksit|Next instalment',
                    fmtDate(next.scheduled || next.date) + ' · ' + money(next.amount),
                  )
                : '') +
              ms('Son taksit|Final instalment', fmtDate(z.rows.at(-1)?.scheduled || a.first)) +
              ms('Kalan anapara|Remaining principal', money(done.at(-1)?.contract ?? a.balance)) +
              ms(
                'Kalan taksit toplamı|Remaining instalments total',
                money(Money.sum(left, x => x.amount)),
              ) +
              ms('Toplam faiz / kâr|Total interest', money(Money.sum(z.rows, x => x.interest))) +
              (a.graceMonths
                ? ms(
                    'Ödemesiz dönem faizi (taksitlere dağıtılır)|Grace-period interest (spread over instalments)',
                    money(a.opening - a.balance),
                  )
                : '');
            if (Math.abs(z.remaining) > 1)
              h +=
                '<p class="late small">' +
                mt(
                  'Plan sonunda borç kalıyor; bilgileri kontrol et.|Balance remains at the end; check inputs.',
                ) +
                '</p>';
            h +=
              '<p class="small muted">' +
              mt(
                'Bankanın ekranıyla karşılaştır: kalan taksit sayısı, son taksit tarihi ve kalan borç tutmalı.|Compare with your bank: remaining count, final date and balance should match.',
              ) +
              '</p>';
          } else {
            const end = z.rows.at(-1);
            h +=
              ms(
                'Tahmini bitiş|Projected payoff',
                fmtDate(end?.scheduled || a.first) +
                  ' · ' +
                  fmtNum((z.rows.length * ({ weekly: 7, fortnight: 14 }[a.freq] || 30.44)) / 365.25) +
                  ' ' +
                  mt('yıl|years'),
              ) +
              (a.maturity && end
                ? ms('Sözleşme bitişi|Contract end', `${fmtDate(a.maturity)} · ${loanFinishWord({ months: pjMonths(end.scheduled || end.date, a.maturity) })}`)
                : '') +
              (next
                ? ms(
                    'Sıradaki taksit|Next repayment',
                    fmtDate(next.scheduled || next.date) + ' · ' + money(next.amount),
                  )
                : '') +
              ms(
                'Aylık faiz (bugünkü bakiyeyle, tahmini)|Monthly interest now (estimate)',
                money((Math.max(0, a.balance - a.offset) * a.rate) / 1200),
              );
          }
          ml('preview').innerHTML = h;
        } catch (e) {
          const f = e.field && ml(e.field);
          const msg = e.message.split(' / ')[I18N.lang === 'en' ? 1 : 0] || e.message;
          if (f && !f.closest('[hidden]')) {
            f.setAttribute('aria-invalid', 'true');
            const note = document.createElement('small');
            note.className = 'field-error';
            note.textContent = msg;
            f.parentElement.append(note);
          }
          ml('preview').textContent = msg;
        }
      }
      $$('#ml_model button', root).forEach(b => (b.onclick = () => setModel(b.dataset.model)));
      $('.mlform', root).oninput = preview;
      // Birim değişince girilen oranı çevir (anlam korunur: %1,29 aylık → %15,48 yıllık)
      for (const [unitK, rateK, mdl] of [['a_unit', 'a_rate', 'annuity'], ['v_unit', 'v_rate', 'variable']]) {
        let prevUnit = mv(unitK);
        ml(unitK).addEventListener('change', () => {
          const v = num(rateK);
          if (v != null && !isNaN(v))
            ml(rateK).value = String(+rateToUnit(mdl, mv(unitK), rateFromUnit(mdl, prevUnit, v)).toFixed(4)).replace('.', ',');
          prevUnit = mv(unitK);
          preview();
        });
      }
      setModel(model);
      if (!embedded) mc('cancel', requestCloseModal);
      if (old && !embedded)
        mc('del', async () => {
          if (
            paid(o).length &&
            !confirm(
              mt(
                'Bu krediye bağlı onaylı taksitler kalır (gider olarak). Kredi silinsin mi?|Confirmed payments stay as expenses. Delete loan?',
              ),
            )
          )
            return;
          if (!paid(o).length && !confirm(mt('Kredi silinsin mi?|Delete loan?'))) return;
          const changes = paid(o).map(t => ({
            ...t,
            loanId: undefined,
            due: undefined,
            seq: undefined,
            closing: undefined,
            updatedAt: Date.now(),
          }));
          await financeCommit({ ...o, deleted: true, updatedAt: Date.now() }, changes);
          closeModal();
          render();
        });
      const doSave = async () => {
        const a = build();
        M.check(a);
        M.plan(a, old ? paid(o) : []);
        if (
          !old &&
          D.recurring.some(
            r =>
              r.propertyId === p.id &&
              r.active !== false &&
              r.category === 'Kredi' &&
              (!r.end || r.end >= a.track.slice(0, 7)),
          )
        )
          throw Error(
            mt(
              'Çift gideri önlemek için eski kredi tekrarına bitiş ayı girin.|Set an end month on the existing repayment first.',
            ),
          );
        let changes = [];
        if (old && paid(o).length) {
          // Ödenmiş taksitleri numaralarına göre yeni plana taşı (tarih/tutar değişikliği)
          const relink = loanRelinkChanges(o, a);
          if (relink.amount.length &&
            !confirm(L(`${relink.amount.length} ödemenin tutarı ${fmtMoney(o.bank, p.currency)} → ${fmtMoney(a.bank, p.currency)} olarak düzeltilsin mi?`, `Correct ${relink.amount.length} payments from ${fmtMoney(o.bank, p.currency)} to ${fmtMoney(a.bank, p.currency)}?`)))
            for (const t of relink.moved) if (relink.amount.includes(t.id)) t.amount = paid(o).find(y => y.id === t.id).amount;
          const movedById = new Map(relink.moved.map(t => [t.id, t]));
          // Onaylı ama bankayla doğrulanmamış taksitlerin faiz/anapara payını yeni plana göre yeniden dağıt
          const list = paid(o).map(t => movedById.get(t.id) || t),
            z = M.plan(
              a,
              list.map(t => (t.interestVerified === true ? t : { ...t, interest: undefined })),
            );
          // Yalnız ad, bitiş tarihi ya da anımsatıcı değiştiyse hesap aynıdır; payları sormaya gerek yok
          const sameMath = a.model === 'variable' && loanModel(o) === 'variable' && ['balance', 'rate', 'bank', 'freq', 'start', 'first', 'post', 'offset', 'business'].every(k => (a[k] || 0) === (o[k] || 0));
          const splits = [];
          for (const t of list) {
            if (sameMath || t.interestVerified === true) continue;
            const row = loanRowFor(z.rows, t);
            if (!row) continue;
            const interest = M.round(Math.min(t.amount, row.interest)),
              principal = M.round(t.amount - interest);
            if (Math.abs(interest - t.interest) > 0.004 || Math.abs((t.closing ?? 0) - row.balance) > 0.004)
              splits.push({ ...t, interest, principal, closing: row.balance, updatedAt: Date.now() });
          }
          const splitOk =
            !splits.length ||
            confirm(
              mt(
                `${splits.length} onaylı taksitin faiz/anapara payı yeni plana göre güncellensin mi? (Bankayla doğrulanmış olanlara dokunulmaz)|Update the interest/principal split of ${splits.length} confirmed payments? (Bank-verified ones are kept)`,
              ),
            );
          const final = new Map(relink.moved.map(t => [t.id, t]));
          if (splitOk) for (const t of splits) final.set(t.id, t);
          changes = [...final.values()];
        }
        await financeCommit({ ...a, updatedAt: Date.now() }, changes);
        const n = old ? 0 : await loanAskPast(p.id, a.id);
        if (n) toast(L(`${n} taksit ödendi olarak kaydedildi`, `${n} instalments recorded as paid`), 4000);
        if (embedded) return a;
        closeModal();
        render();
      };
      if (!embedded) mc('save', doSave);
      opts.onReady?.({ save: doSave, build, check: () => M.check(build()) });
    },
  );
}

function loanSchedule(p, l) {
  const z = plans.get(l.id),
    money = n => fmtMoney(n, p.currency),
    rows = z.rows,
    rec = loanReconcile(p, l),
    paidCount = rows.filter(x => x.actual).length;
  openModal(
    `<div class="spread"><h3>${mt('Taksitler ve tarihler|Instalments and dates')} · ${esc(l.name)}</h3>${mb('exit', 'Kapat|Close')}</div>
 <p class="small muted">${L(`${paidCount} taksit ödendi olarak kayıtlı · toplam ${l.n}`, `${paidCount} instalments recorded as paid · ${l.n} total`)}</p>
 ${loanReconcileHTML(p, l, rec)}
 <div class="row">${mb('excel', 'Excel')}${mb('bulkSchedule', 'Geçmişi onayla|Confirm history')}${field('filter', 'Görünüm|View', 'all', { all: 'Tümü|All', interest: 'Faiz|Interest', principal: 'Anapara|Principal', amount: 'Taksit|Payment' })}</div>
 <div class="mlscroll"><table id="ml_table"><thead><tr>${['No', 'Vade|Due', 'Taksit|Payment', 'Faiz|Interest', 'Anapara|Principal', 'Bakiye|Balance'].map(x => `<th>${mt(x)}</th>`).join('')}</tr></thead><tbody></tbody></table></div><p class="small">${mt('✓ Onaylı · Diğer satırlar tahmin. Ödemeyi kaydetmek için vadesi gelen satıra dokunun.|✓ Confirmed · Other rows are estimates. Tap a due payment to record it.')}</p>`,
    root => {
      function draw() {
        const f = mv('filter'),
          keys = ['amount', 'interest', 'principal', 'balance'];
        $$('th', root).forEach((h, i) => (h.hidden = i > 1 && i < 5 && f !== 'all' && keys[i - 2] !== f));
        $('tbody', root).innerHTML = rows
          .map(
            x =>
              `<tr${x.actual ? ' class="paid"' : ''}><td class="num">${x.i + 1}</td><td><button class="btn" data-payloan="${x.i}" ${(x.scheduled || x.date) > todayISO() || !x.amount ? 'disabled' : ''}>${x.actual ? (x.actual.interestVerified === true ? '✓ ' : '≈ ') : ''}${fmtDate(x.scheduled || x.date)}</button>${x.actual && x.actual.date !== (x.scheduled || x.date) ? `<div class="small muted">${mt('ödendi|paid')} ${fmtDate(x.actual.date)}</div>` : ''}</td>${keys
                .filter(k => f === 'all' || k === f || k === 'balance')
                .map(k => `<td>${money(x[k])}</td>`)
                .join('')}</tr>`,
          )
          .join('');
        $$('[data-payloan]', root).forEach(
          b =>
            (b.onclick = () => {
              const x = rows[+b.dataset.payloan];
              withBack(() => loanSchedule(p, l), () => loanPay(x.actual || { loanId: l.id, due: x.date, seq: x.i + 1, id: `mt_${l.id}_${x.date}`, pending: true }));
            }),
        );
      }
      draw();
      loanReconcileBind(root, p, l, rec, () => {
        closeModal();
        render();
        loanSchedule(propById(p.id), loanBy(l.id));
      });
      ml('filter').onchange = draw;
      const active = rows.find(r => !r.actual && r.date >= l.track);
      if (active) {
        const target = $('[data-payloan="' + active.i + '"]', root);
        if (target) target.closest('.mlscroll').scrollTop = Math.max(0, target.offsetTop - 120);
      }
      mc('exit', closeModal);
      mc('bulkSchedule', () => withBack(() => loanSchedule(p, l), () => loanBulk(p, l)));
      mc('excel', () => {
        const w = new MiniXLSX.Workbook(),
          s = w.addSheet('Mortgage');
        [
          [
            'Due',
            'Payment',
            'Interest',
            'Principal',
            'Balance',
            'Confirmed',
            'Paid date',
            'Expected',
            'Rate %',
            'Offset',
          ],
          ...rows.map(x => [
            x.date,
            x.amount,
            x.interest,
            x.principal,
            x.balance,
            x.actual ? (x.actual.interestVerified === true ? 'Verified' : 'Paid, estimated interest') : 'No',
            x.actual?.date || '',
            x.expected,
            x.rate,
            x.off,
          ]),
        ].forEach((r, i) =>
          r.forEach((v, j) =>
            s.set(
              MiniXLSX.col(j + 1) + (i + 1),
              v,
              i ? (typeof v === 'number' ? MiniXLSX.S.moneyIn : MiniXLSX.S.text) : MiniXLSX.S.header,
            ),
          ),
        );
        const audit = w.addSheet('Interest postings');
        [
          [
            'Cycle',
            'Posted date',
            'Estimated interest',
            'Recorded / projected interest',
            'Verified',
            'Difference',
          ],
          ...z.postings.map(x => [
            x.cycle,
            x.date,
            x.estimate,
            x.amount,
            x.verified ? 'Yes' : 'No',
            x.amount - x.estimate,
          ]),
        ].forEach((r, i) =>
          r.forEach((v, j) =>
            audit.set(
              MiniXLSX.col(j + 1) + (i + 1),
              v,
              i ? (typeof v === 'number' ? MiniXLSX.S.moneyIn : MiniXLSX.S.text) : MiniXLSX.S.header,
            ),
          ),
        );
        const checks = w.addSheet('Balance checks');
        [
          ['Date', 'Estimated', 'Bank', 'Difference'],
          ...z.checks.map(x => [x.date, x.estimate, x.actual, x.diff]),
        ].forEach((r, i) =>
          r.forEach((v, j) =>
            checks.set(
              MiniXLSX.col(j + 1) + (i + 1),
              v,
              i ? (typeof v === 'number' ? MiniXLSX.S.moneyIn : MiniXLSX.S.text) : MiniXLSX.S.header,
            ),
          ),
        );
        return deliver(w.toBlob(), 'Mortgage.xlsx');
      });
    },
  );
}

const historicalLoanCategories = new Set(['Kredi', 'Kredi Anapara', 'Kredi Faizi']);
function legacyPayments(p, l, x) {
  const date = x.scheduled || x.date;
  return D.tx.filter(
    t =>
      !t.loanId &&
      !t.pending &&
      t.type === 'out' &&
      t.propertyId === p.id &&
      historicalLoanCategories.has(t.category) &&
      Math.abs(t.amount - x.amount) <= Math.max(0.02, x.amount * LEGACY_MATCH_RATIO) &&
      Math.abs(Date.parse(t.date) - Date.parse(date)) <= 7 * 864e5 &&
      !t.sharedId,
  );
}
function paymentRecord(p, l, x, t, { date, amount, interest, fx, verified, legacy }) {
  let rec = {
    ...(legacy || t),
    id: (legacy || t).id,
    loanId: l.id,
    due: x.date,
    seq: x.i + 1,
    propertyId: p.id,
    currency: p.currency,
    type: 'out',
    category: 'Kredi',
    desc: `${l.name} · ${x.i + 1}/${l.n}`,
    date,
    amount,
    interest,
    principal: M.round(amount - interest),
    interestVerified: verified,
    expected: x.expected,
    estimate: x.estInterest,
    pending: false,
    deleted: false,
    confirmedBy: who(),
    rate: fx || null,
    rateManual: !!fx,
    rateEst: false,
    rateDate: fx ? date : '',
    rateSource: fx ? 'Elle' : '',
    updatedAt: Date.now(),
  };
  if (legacy)
    rec = {
      ...rec,
      previousDesc: legacy.previousDesc || (legacy.desc && legacy.desc !== rec.desc ? legacy.desc : undefined),
      rate: legacy.rate,
      rateManual: legacy.rateManual,
      rateEst: legacy.rateEst,
      rateDate: legacy.rateDate,
      rateSource: legacy.rateSource,
      linkedLegacy: true,
      previousCategory: legacy.category,
    };
  if (!t.pending && t.id === rec.id && !legacy)
    rec.history = [
      ...(t.history || []),
      {
        date: t.date,
        amount: t.amount,
        interest: t.interest,
        interestVerified: t.interestVerified,
        at: t.updatedAt,
      },
    ];
  return rec;
}
/** Vadesi geçmiş, onaylanmamış taksitlerin kayıtları (eski kredi kayıtlarıyla eşleştirerek) */
function loanPastRecords(p, l, from, to) {
  const open = plans.get(l.id).rows.filter(
    x => !x.actual && x.amount > 0 && x.date >= from && (x.scheduled || x.date) <= to,
  );
  const chosen = new Set(),
    records = [],
    skipped = [];
  for (const x of open) {
    const date = x.scheduled || x.date,
      match = legacyPayments(p, l, x),
      recSoon = D.recurring.some(
        r =>
          r.active !== false &&
          r.propertyId === p.id &&
          historicalLoanCategories.has(r.category) &&
          (!r.start || r.start <= date.slice(0, 7)) &&
          (!r.end || r.end >= date.slice(0, 7)),
      );
    const ambiguous = D.tx.some(
      t =>
        !t.loanId &&
        !t.pending &&
        t.propertyId === p.id &&
        t.type === 'out' &&
        historicalLoanCategories.has(t.category) &&
        t.date.slice(0, 7) === date.slice(0, 7) &&
        !chosen.has(t.id),
    );
    if (
      recSoon ||
      match.length > 1 ||
      (match.length === 1 && chosen.has(match[0].id)) ||
      (!match.length && ambiguous) ||
      isPeriodLocked(p.id, date) ||
      (match[0] && isPeriodLocked(p.id, match[0].date))
    ) {
      skipped.push(x);
      continue;
    }
    const legacy = match[0];
    if (legacy) chosen.add(legacy.id);
    const rec = paymentRecord(
      p,
      l,
      x,
      { id: `mt_${l.id}_${x.date}`, pending: true },
      {
        date: legacy?.date || date,
        amount: x.amount,
        interest: x.estInterest,
        verified: false,
        legacy,
      },
    );
    rec.closing = x.balance;
    records.push(rec);
  }
  return { records, skipped };
}
async function loanCommitPast(l, records) {
  // Recalculate balances from the combined ledger while preserving recorded interest values.
  const result = M.plan(l, [...paid(l), ...records]);
  for (const t of records) {
    const x = loanRowFor(result.rows, t);
    if (!x) throw Error('Missing payment calculation');
    t.interest = x.estInterest;
    t.principal = M.round(t.amount - t.interest);
    t.closing = x.balance;
    t.estimate = x.estInterest;
  }
  await DB.insertAll('tx', records.map(t => normalizeMoney('tx', t)), { replace: true });
  await loadAll();
  Sync.schedule();
  GoogleRem.schedule();
}
/** Yeni kredi kaydedilirken: bugüne kadarki taksitler ödendi mi? Evet → hepsi aynı kayıtta işlenir. */
async function loanAskPast(pid, lid) {
  const l = loanBy(lid),
    p = propById(pid);
  if (!l || !p || plans.get(l.id)?.error) return 0;
  const { records } = loanPastRecords(p, l, l.first || '0000-01-01', todayISO(p));
  if (!records.length) return 0;
  const a = records[0],
    z = records.at(-1);
  if (
    !window.confirm(
      L(
        `Geçmiş ${records.length} taksit ödendi mi? (${fmtDate(a.date)} – ${fmtDate(z.date)}, ${fmtMoney(a.amount, p.currency)})\n\nTamam: hepsi kendi vadesiyle "ödendi" kaydedilir.\nVazgeç: şimdi işlenmez; sonra Mortgage sayfasından onaylarsın.`,
        `Were the past ${records.length} instalments paid? (${fmtDate(a.date)} – ${fmtDate(z.date)})\n\nOK: all are recorded as paid on their due dates.\nCancel: not now; confirm later on the Mortgage page.`,
      ),
    )
  )
    return 0;
  await loanCommitPast(l, records);
  fillMissingRates().then(n => n && $('#modal').classList.contains('hidden') && S.view !== 'leaseform' && render()).catch(console.warn);
  return records.length;
}
function loanBulk(p, l) {
  const rows = plans.get(l.id).rows;
  openModal(
    `<h3>${mt('Geçmiş taksitleri onayla|Confirm historical payments')}</h3><p>${mt('Yalnız gerçekten ödediğiniz dönemleri seçin. Faiz payı tahmini olarak etiketlenir. Eski kredi kayıtları varsa eşleştirilir; belirsiz satırlar beklemede kalır.|Select only payments actually made. Interest is marked estimated. Matching legacy entries are reused; ambiguous rows stay open.')}</p><div class="fields2">${field('fromDate', 'İlk vade|First due', rows.find(x => !x.actual)?.date || l.track, 'date') + field('toDate', 'Son vade|Last due', todayISO(), 'date')}</div><div id="ml_bulkinfo" class="mlpreview"></div><div class="row">${mb('exit', 'Vazgeç|Cancel') + mb('bulkApply', 'Onayla|Confirm', 'primary')}</div>`,
    root => {
      const preview = () => {
        const from = mv('fromDate'),
          to = mv('toDate');
        if (!M.valid(from) || !M.valid(to) || from > to || to > todayISO())
          throw Error(mt('Tarih aralığını kontrol edin|Check date range'));
        const { records, skipped } = loanPastRecords(p, l, from, to);
        ml('bulkinfo').innerHTML =
          ms('Onaylanacak|To confirm', records.length) +
          ms('Mevcut kayıtla eşleşen|Matched to existing', records.filter(t => t.linkedLegacy).length) +
          ms('İnceleme gerekli · atlanan|Skipped for review', skipped.length) +
          (skipped.length
            ? '<p class="small late">' +
              skipped
                .slice(0, 8)
                .map(x => fmtDate(x.date))
                .join(', ') +
              '</p>'
            : '');
        return records;
      };
      function draw() {
        try {
          preview();
        } catch (e) {
          ml('bulkinfo').textContent = e.message;
        }
      }
      root.querySelector('.fields2').oninput = draw;
      draw();
      mc('exit', closeModal);
      mc('bulkApply', async () => {
        const records = preview();
        if (!records.length) return;
        if (
          !confirm(
            mt(
              'Seçili taksitler gerçekten ödendi mi? Bu işlem tahmini faiz payını kaydeder.|Were all selected payments made? Estimated interest will be recorded.',
            ),
          )
        )
          return;
        await loanCommitPast(l, records);
        closeModal();
        render();
        fillMissingRates().then(n => n && render()).catch(console.warn);
      });
    },
  );
}
function loanPay(t) {
  const l = loanBy(t.loanId);
  if (!l) return;
  const p = propById(l.propertyId);
  if (t.loanAdjustment) return loanEvents(p, l);
  const z = plans.get(l.id),
    x = t.seq ? z.rows.find(r => r.i === t.seq - 1) : z.rows.find(r => r.date === t.due),
    money = n => fmtMoney(n, p.currency);
  if (!x) return;
  const legacy = t.pending ? legacyPayments(p, l, x) : [];
  const blocked = isPeriodLocked(p.id, t.date || x.scheduled || x.date);
  const prior = t.history || [],
    selectLegacy = legacy.length
      ? field(
          'link',
          'Mevcut gider kaydı|Existing expense',
          '',
          Object.fromEntries([
            ['', 'Yeni kayıt (yalnız eşleşme yoksa)|New entry (only if no match)'],
            ...legacy.map(a => [a.id, fmtDate(a.date) + ' · ' + money(a.amount) + ' · ' + a.desc]),
          ]),
        )
      : '';
  openModal(
    `<h3>${esc(l.name)} · ${fmtDate(x.scheduled || x.date)}</h3>
 ${prior.length ? '<details><summary>' + mt('Geçmiş|History') + '</summary>' + prior.map(h => ms(esc(h.date), money(h.amount) + ' · ' + money(h.interest))).join('') + '</details>' : ''}
 ${ms('Planlanan|Planned', money(x.expected)) + ms('Tahmini faiz payı|Estimated interest share', money(x.estInterest)) + ms('Dönem içi biriken faiz|Unposted interest', money(x.accrued))}
 ${selectLegacy}<div class="fields2">${field('date', 'Ödeme tarihi|Payment date', t.pending ? x.scheduled || x.date : t.date, 'date') + field('amt', 'Banka ödemesi|Bank payment', x.amount) + field('int', 'Faiz payı|Interest portion', x.interest) + field('fx', 'AUD kuru · isteğe bağlı|AUD rate · optional', t.rate || '')}</div>
 <label class="mlcheck"><input id="ml_verified" type="checkbox" ${t.interestVerified === true ? 'checked' : ''}> ${mt('Faiz payını banka ödeme planı / ekstresiyle doğruladım.|Interest amount verified against bank schedule / statement.')}</label>
 ${blocked ? '<p class="late">' + mt('Bu dönem kilitli.|This period is locked.') + '</p>' : ''}
 <div id="ml_diff" class="mlpreview"></div><p class="small muted">${mt('Günlük kredilerde aylık faiz kesintisini Hareketler ekranında girin. Taksit içindeki faiz payı ayrı bir bilgidir.|For daily loans, enter monthly interest posted in Events. Interest allocation is separate.')}</p>
 <div class="row">${mb('exit', 'Vazgeç|Cancel') + mb('ok', t.pending ? 'Ödendi|Paid' : 'Güncelle|Update', 'primary') + (!t.pending ? mb('undo', 'Onayı kaldır|Undo payment') : '')}</div>`,
    root => {
      function draw() {
        ml('diff').innerHTML =
          ms('Anapara|Principal', money(mn('amt') - mn('int'))) +
          ms('Taksit farkı|Payment difference', money(mn('amt') - x.expected)) +
          ms('Faiz farkı|Interest difference', money(mn('int') - x.estInterest));
      }
      draw();
      $('.fields2', root).oninput = draw;
      mc('exit', () => {
        closeModal();
        render();
      });
      if (ml('link'))
        ml('link').onchange = () => {
          const a = legacy.find(x => x.id === mv('link'));
          if (a) {
            ml('date').value = a.date;
            ml('amt').value = a.amount;
            ml('fx').value = a.rate || '';
            draw();
          }
        };
      if (blocked) {
        ml('ok').disabled = true;
        if (ml('undo')) ml('undo').disabled = true;
        return;
      }
      if (!t.pending)
        mc('undo', async () => {
          if (confirm(mt('Ödeme tekrar beklemeye alınsın mı?|Reopen payment?'))) {
            if (t.linkedLegacy) {
              const rec = {
                ...t,
                category: t.previousCategory || 'Kredi',
                loanId: undefined,
                due: undefined,
                seq: undefined,
                interest: undefined,
                principal: undefined,
                interestVerified: undefined,
                linkedLegacy: undefined,
              };
              await save('tx', rec);
            } else await softDelete('tx', { ...t });
            closeModal();
            render();
          }
        });
      mc('ok', async () => {
        const amount = M.round(mn('amt')),
          interest = M.round(mn('int')),
          date = mv('date'),
          fx = mn('fx'),
          verified = ml('verified').checked,
          existing = ml('link') ? legacy.find(a => a.id === mv('link')) : null;
        if (
          !M.valid(date) ||
          date > todayISO() ||
          date < l.start ||
          (x.i > 0 && date <= (z.rows[x.i - 1]?.actual?.date || z.rows[x.i - 1]?.scheduled || l.start)) ||
          date >= (z.rows[x.i + 1]?.actual?.date || z.rows[x.i + 1]?.scheduled || '9999-12-31') ||
          !(amount > 0) ||
          interest < 0 ||
          interest > amount ||
          fx < 0 ||
          !mv('int')
        )
          throw Error(
            mt(
              'Ödeme tarihi komşu taksitler arasında olmalı; tutarı kontrol edin.|Payment date must be between adjacent instalments; check amounts.',
            ),
          );
        if (legacy.length && !existing)
          throw Error(
            mt('Mevcut gideri seçerek çift kaydı önleyin.|Select the existing expense to avoid duplication.'),
          );
        const possible = D.tx.some(
          a =>
            !a.loanId &&
            !a.pending &&
            a.propertyId === p.id &&
            a.type === 'out' &&
            historicalLoanCategories.has(a.category) &&
            a.date.slice(0, 7) === date.slice(0, 7),
        );
        if (
          !existing &&
          possible &&
          !confirm(
            mt(
              'Bu ay başka kredi gideri var. Yeni ödemenin ayrı olduğundan emin misiniz?|Another loan expense exists in this month. Is this a distinct payment?',
            ),
          )
        )
          return;
        const other = paid(l).filter(r => r.id !== t.id);
        if (
          other.some(
            r => {
            const a = r.seq || (loanRowFor(z.rows, r)?.i ?? -2) + 1,
              b = x.i + 1;
            return a === b || (a < b && r.date > date) || (a > b && r.date < date);
          },
          )
        )
          throw Error(mt('Taksit sırasını kontrol edin|Check payment order'));
        const rec = paymentRecord(p, l, x, t, { date, amount, interest, fx, verified, legacy: existing });
        rec.closing = loanRowFor(M.plan(l, [...other, rec]).rows, rec).balance;
        const prev = await DB.get('tx', rec.id);
        if (prev && !prev.deleted && prev.updatedAt !== (existing || t).updatedAt)
          throw Error(mt('Kayıt değişti. Yenileyin.|Entry changed. Refresh.'));
        await save('tx', rec);
        closeModal();
        render();
        fillMissingRates().catch(console.warn);
      });
    },
  );
}
// ---- Kredi hareketleri (v0.12): sekmeli, her işlemin kendi alanları ----
const mlKinds = {
  rate: 'Faiz oranı|Rate',
  offset: 'Offset bakiyesi|Offset balance',
  bank: 'Taksit değişikliği|Repayment change',
  charge: 'Banka faiz kesintisi|Bank interest posted',
  extra: 'Ek anapara ödemesi|Extra repayment',
  redraw: 'Redraw',
  balance: 'Banka bakiye kontrolü|Bank balance check',
  fee: 'Krediye eklenen ücret|Fee debited to loan',
};
function loanEvents(p, l, tab) {
  const z = plans.get(l.id) || { rows: [], postings: [], checks: [] },
    money = n => fmtMoney(n, p.currency),
    today = todayISO(),
    variable = loanModel(l) === 'variable';
  const tabs = variable
    ? [
        ['rate', 'Faiz ve taksit|Rate & repayment'],
        ['charge', 'Kesilen faiz|Interest posted'],
        ['offset', 'Offset'],
        ['other', 'Diğer|Other'],
      ]
    : [['other', 'Ek ödeme ve kontrol|Extra & checks']];
  tab = tabs.some(t => t[0] === tab) ? tab : tabs[0][0];
  const ch = loanChanges(l),
    curRate = ch.currentRate?.value ?? l.rate,
    curBank =
      [...l.events]
        .filter(e => e.kind === 'bank' && e.date <= today)
        .sort((a, b) => a.date.localeCompare(b.date))
        .at(-1)?.value ?? l.bank;
  const offs = l.events.filter(e => e.kind === 'offset'),
    accounts = [...new Set(['main', ...offs.map(e => e.account || 'main')])],
    curOff = accounts.reduce(
      (s, a) =>
        s +
        ([...offs]
          .filter(e => (e.account || 'main') === a && e.date <= today)
          .sort((x, y) => x.date.localeCompare(y.date))
          .at(-1)?.value ?? (a === 'main' ? l.offset : 0)),
      0,
    );
  const snap = z.snapshot,
    list = kinds =>
      l.events
        .map((e, i) => ({ e, i }))
        .filter(x => kinds.includes(x.e.kind))
        .sort((a, b) => b.e.date.localeCompare(a.e.date));
  const row = ({ e, i }) =>
    `<div class="spread ev-row"><span>${fmtDate(e.date)} · ${esc(mt(mlKinds[e.kind] || e.kind))}${e.kind === 'offset' && accounts.length > 1 ? ' · ' + esc(e.account || 'main') : ''}${e.kind === 'bank' && e.note ? ' · ' + esc(e.note) : ''}</span><span class="row" style="gap:6px;flex-wrap:nowrap"><strong>${e.kind === 'rate' ? '%' + esc(String(e.value)) : money(e.value)}</strong>${mb('remove' + i, '×')}</span></div>`;
  let body = '';
  if (tab === 'rate') {
    body = `<div class="formgroup"><h4>${mt('Faiz değişikliği ekle|Add rate change')}</h4><div class="fields2">${field('rDate', 'Yeni faizin başladığı gün|Rate effective date', today, 'date') + field('rRate', rateUnit(l) === 'm' ? 'Yeni aylık faiz (%)|New monthly rate (%)' : 'Yeni yıllık faiz (%)|New annual rate (%)', '')}</div>
   <div class="fields2">${field('rBank', 'Yeni taksit (öneri, düzeltebilirsin)|New repayment (suggested, editable)', '') + field('rBankDate', 'Yeni taksit hangi ödemeden itibaren|New repayment from', '', 'date')}</div>
   <label class="mlcheck"><input type="checkbox" id="ml_keep"> ${mt('Taksiti değiştirme (aynı tutarı ödemeye devam)|Keep repayment unchanged (pay the same)')}</label>
   <p class="small muted" id="ml_rHint"></p><div class="row">${mb('addRate', 'Ekle|Add', 'primary')}</div></div>
   <div class="card list">${list(['rate', 'bank']).map(row).join('') || '<div class="muted small">' + mt('Henüz faiz/taksit değişikliği yok|No changes yet') + '</div>'}</div>`;
  } else if (tab === 'charge') {
    const posts = z.postings
      .filter(x => x.date <= today)
      .slice()
      .reverse();
    body = `<p class="small muted">${mt('Her ay bankanın "INTEREST" satırını gir. Vergi ve geçmiş için bankanın tutarı esas alınır; hesaplanan sadece tahmindir.|Enter the bank\'s monthly INTEREST line. The bank amount is used for tax and history; calculated is an estimate.')}</p>
   <div class="card list">${posts.map(x => `<button class="history-row charge-row" data-charge="${esc(x.cycle)}"><div class="spread"><strong>${fmtDate(x.date)}</strong>${x.verified ? `<strong>${money(x.amount)}</strong>` : `<span class="tag warn">${mt('gir|enter')}</span>`}</div><div class="spread small muted"><span>${mt('Hesaplanan|Calculated')} ${money(x.estimate)}</span>${x.verified ? `<span>${mt('Fark|Diff')} ${money(x.amount - x.estimate)}</span>` : ''}</div></button>`).join('') || '<div class="muted small">' + mt('Bu dönemde faiz kesintisi yok|No postings yet') + '</div>'}</div>`;
  } else if (tab === 'offset') {
    body = `<div class="formgroup"><h4>${mt('Offset bakiyesi gir|Set offset balance')}</h4><div class="fields2">${field('oDate', 'Tarih|Date', today, 'date') + field('oValue', 'Bakiye|Balance', '')}${accounts.length > 1 || offs.some(e => e.account && e.account !== 'main') ? field('oAcc', 'Hesap|Account', 'main', 'text') : ''}</div>
   <p class="small muted">${mt('Offset, taksiti değil faizi azaltır. Bakiye ay içinde çok değişiyorsa ortalama bir tutar yeterli; gerçek faiz zaten bankadan girilir.|Offset reduces interest, not the repayment. An average balance is fine; actual interest comes from the bank.')}</p><div class="row">${mb('addOff', 'Ekle|Add', 'primary')}</div></div>
   <div class="card list">${list(['offset']).map(row).join('') || '<div class="muted small">' + mt('Offset kaydı yok|No offset entries') + '</div>'}</div>`;
  } else {
    body = `<div class="formgroup"><h4>${mt('İşlem ekle|Add')}</h4><div class="fields2">${field('xKind', 'İşlem|Type', 'extra', variable ? { extra: mlKinds.extra, redraw: mlKinds.redraw, fee: mlKinds.fee, balance: mlKinds.balance } : { extra: mlKinds.extra, balance: mlKinds.balance }) + field('xDate', 'Tarih|Date', today, 'date') + field('xValue', 'Tutar|Amount', '')}</div>
   <div class="row">${mb('addX', 'Ekle|Add', 'primary')}</div></div>
   <div class="card list">${list(['extra', 'redraw', 'fee', 'balance']).map(row).join('') || '<div class="muted small">' + mt('Kayıt yok|No entries') + '</div>'}</div>
   ${z.checks?.length ? `<div class="section-title">${mt('Banka bakiyesi karşılaştırması|Bank balance comparison')}</div><div class="card list">${z.checks.map(c => ms(fmtDate(c.date), money(c.actual) + ' · Δ ' + money(c.diff))).join('')}</div>` : ''}`;
  }
  openModal(
    `<div class="spread"><h3>${esc(l.name)}</h3>${mb('exit', 'Kapat|Close')}</div>
  <div class="loan-sum">${variable ? ms('Güncel faiz|Current rate', rateLabel(l, curRate)) + ms('Güncel taksit|Current repayment', money(curBank)) + (curOff ? ms('Offset', '≈ ' + money(curOff)) : '') : ''}${ms('Tahmini bakiye|Estimated balance', money(loanModel(l) === 'annuity' ? (z.rows.filter(x => x.date <= today).at(-1)?.contract ?? l.balance) : (snap?.balance ?? l.balance)))}</div>
  ${tabs.length > 1 ? `<div class="seg ev-tabs">${tabs.map(([k, t]) => `<button type="button" data-tab="${k}" class="${k === tab ? 'on' : ''}">${mt(t)}</button>`).join('')}</div>` : ''}
  ${body}${z.error ? '<p class="late">' + esc(z.error) + '</p>' : ''}`,
    root => {
      mc('exit', closeModal);
      $$('[data-tab]', root).forEach(b => (b.onclick = () => loanEvents(p, l, b.dataset.tab)));
      $$('[data-charge]', root).forEach(
        b =>
          (b.onclick = () =>
            loanChargeForm(
              p,
              l,
              z.postings.find(x => x.cycle === b.dataset.charge),
            )),
      );
      async function change(events, txChanges = []) {
        const a = { ...l, events, updatedAt: Date.now() };
        M.check(a);
        M.plan(a, paid(l));
        await financeCommit(a, txChanges);
        render();
        loanEvents(p, a, tab);
      }
      const dup = (kind, date, acc) =>
        l.events.some(
          e => e.kind === kind && e.date === date && (kind !== 'offset' || (e.account || 'main') === acc),
        );
      const locked = date => {
        if (isPeriodLocked(p.id, date)) throw Error(mt('Bu tarih kilitli.|Date is locked.'));
      };
      if (tab === 'rate') {
        const days = { weekly: 7, fortnight: 14 }[l.freq];
        const suggest = () => {
          const date = mv('rDate'),
            rate = rateFromUnit(loanModel(l), rateUnit(l), parseAmount(mv('rRate')));
          ml('rBank').disabled = ml('rBankDate').disabled = ml('keep').checked;
          if (!M.valid(date) || !(rate >= 0)) {
            ml('rHint').textContent = '';
            return;
          }
          const nextDue = (z.rows.find(x => x.date > M.shift(date, 6)) || {}).date || '';
          if (!mv('rBankDate')) ml('rBankDate').value = nextDue;
          try {
            const s = M.plan(l, paid(l), date).snapshot,
              remaining = z.rows.filter(x => x.date >= (mv('rBankDate') || date)).length || 1,
              r = (rate / 100) * (days ? days / 365 : 1 / 12);
            const v = M.round(M.pmt(Math.max(0, (s?.balance ?? l.balance) - curOff), r, remaining));
            if (!ml('rBank').dataset.touched) ml('rBank').value = v;
            ml('rHint').textContent = mt(
              `Öneri: bakiye ${money(s?.balance ?? l.balance)}, kalan ${remaining} ödeme ile hesaplandı. Bankanın bildirdiği tutar farklıysa onu yaz.|Suggestion from balance ${money(s?.balance ?? l.balance)} over ${remaining} remaining payments. Use the bank's figure if different.`,
            );
          } catch {}
        };
        ml('rBank').oninput = () => {
          ml('rBank').dataset.touched = '1';
        };
        ['rDate', 'rRate', 'rBankDate', 'keep'].forEach(k =>
          ml(k).addEventListener(k === 'keep' ? 'change' : 'input', suggest),
        );
        mc('addRate', async () => {
          const date = mv('rDate'),
            rate = rateFromUnit(loanModel(l), rateUnit(l), parseAmount(mv('rRate')));
          if (!M.valid(date) || !(rate >= 0 && rate <= 50))
            throw Error(mt('Tarih ve faizi kontrol et.|Check date and rate.'));
          locked(date);
          if (dup('rate', date))
            throw Error(mt('Bu tarihte faiz değişikliği var.|A rate change exists on that date.'));
          const ev = [...l.events, { id: uid(), kind: 'rate', date, value: rate }];
          if (!ml('keep').checked) {
            const bd = mv('rBankDate'),
              bv = parseAmount(mv('rBank'));
            if (!M.valid(bd) || !(bv > 0))
              throw Error(mt('Yeni taksit ve tarihini kontrol et.|Check new repayment and date.'));
            if (dup('bank', bd))
              throw Error(mt('Bu tarihte taksit değişikliği var.|A repayment change exists on that date.'));
            ev.push({ id: uid(), kind: 'bank', date: bd, value: bv });
          }
          if (!confirmHistory(l, date)) return;
          return change(ev.sort((a, b) => a.date.localeCompare(b.date)));
        });
      }
      if (tab === 'offset')
        mc('addOff', async () => {
          const date = mv('oDate'),
            value = parseAmount(mv('oValue')),
            account = (ml('oAcc') ? mv('oAcc').trim() : '') || 'main';
          if (!M.valid(date) || !(value >= 0))
            throw Error(mt('Tarih ve bakiyeyi kontrol et.|Check date and balance.'));
          locked(date);
          if (dup('offset', date, account))
            throw Error(mt('Bu tarihte offset kaydı var.|An offset entry exists on that date.'));
          if (!confirmHistory(l, date)) return;
          return change(
            [...l.events, { id: uid(), kind: 'offset', date, value, account }].sort((a, b) =>
              a.date.localeCompare(b.date),
            ),
          );
        });
      if (tab === 'other')
        mc('addX', async () => {
          const kind = mv('xKind'),
            date = mv('xDate'),
            value = parseAmount(mv('xValue'));
          if (!M.valid(date) || date > today || !(value > 0))
            throw Error(
              mt('Tarih (bugün ya da önce) ve tutarı kontrol et.|Check date (today or earlier) and amount.'),
            );
          locked(date);
          if (dup(kind, date)) throw Error(mt('Bu tarihte aynı işlem var.|Same entry exists on that date.'));
          const e = { id: uid(), date, kind, value },
            changes = [];
          if (kind === 'extra') {
            const candidates = D.tx.filter(
              t =>
                !t.loanId &&
                !t.pending &&
                !t.sharedId &&
                t.propertyId === p.id &&
                historicalLoanCategories.has(t.category) &&
                t.date === date &&
                Math.abs(t.amount - value) < 0.01,
            );
            if (candidates.length > 1)
              throw Error(
                mt(
                  'Birden fazla eski gider var. Önce kayıtları kontrol edin.|Multiple existing expenses. Review them first.',
                ),
              );
            const prior = candidates[0];
            if (
              prior &&
              !confirm(
                mt('Mevcut gideri bu ek ödemeye bağlayalım mı?|Link existing expense to this extra payment?'),
              )
            )
              return;
            e.txId = prior?.id || 'ma_' + e.id;
            changes.push({
              ...prior,
              id: e.txId,
              loanId: l.id,
              loanAdjustment: true,
              loanEventId: e.id,
              due: date,
              date,
              amount: value,
              principal: value,
              interest: 0,
              closing: 0,
              interestVerified: true,
              propertyId: p.id,
              currency: p.currency,
              type: 'out',
              category: 'Kredi Anapara',
              previousCategory: prior?.category,
              desc: l.name + ' · ' + mt('Ek ödeme|Extra repayment'),
              pending: false,
              updatedAt: Date.now(),
            });
          }
          if (!confirmHistory(l, date)) return;
          return change(
            [...l.events, e].sort((a, b) => a.date.localeCompare(b.date)),
            changes,
          );
        });
      l.events.forEach((e, i) => {
        if (!ml('remove' + i)) return;
        mc('remove' + i, async () => {
          locked(e.date);
          if (!confirmHistory(l, e.date) || !confirm(mt('Kayıt silinsin mi?|Remove entry?'))) return;
          const t = e.txId && D.tx.find(t => t.id === e.txId);
          const txChanges = t
            ? [
                t.previousCategory
                  ? {
                      ...t,
                      loanId: undefined,
                      loanAdjustment: undefined,
                      loanEventId: undefined,
                      category: t.previousCategory,
                      updatedAt: Date.now(),
                    }
                  : { ...t, deleted: true, updatedAt: Date.now() },
              ]
            : [];
          return change(
            l.events.filter((_, j) => i !== j),
            txChanges,
          );
        });
      });
    },
  );
}

function confirmHistory(l, date) {
  return (
    !paid(l).some(t => t.date >= date) ||
    confirm(
      mt(
        'Bu hareket geçmiş hesaplanan bakiyeleri değiştirir. Kaydedilmiş taksit tutarları ve faiz payları korunur. Devam edilsin mi?|This changes historical estimates. Recorded payment amounts and interest portions are preserved. Continue?',
      ),
    )
  );
}

function loanSim(p, l) {
  const base = plans.get(l.id),
    money = n => fmtMoney(n, p.currency);
  openModal(
    `<h3>${mt('Plan karşılaştırması|Compare schedules')}</h3><p>${mt('Bugünden itibaren. Kayıtlar değişmez. Sonraki tarihli değişiklikler korunur.|From today. No changes saved. Later events still apply.')}</p>
 <div class="fields2">${field('off', 'Offset') + field('rt', 'Faiz %|Rate %') + field('payment', 'Taksit|Payment') + field('extraPay', 'Tek ek ödeme|One extra payment')}</div><div class="mlpreview" id="ml_result"></div><div class="row">${mb('noOffset', 'Offset olmadan karşılaştır|Compare without offset') + mb('exit', 'Kapat|Close')}</div>`,
    root => {
      function calc() {
        try {
          const events = [...l.events];
          for (const [k, kind] of Object.entries({
            off: 'offset',
            rt: 'rate',
            payment: 'bank',
            extraPay: 'extra',
          }))
            if (mv(k)) events.push({ date: todayISO() < l.start ? l.start : todayISO(), kind, value: mn(k) });
          const z = M.plan({ ...l, events }, paid(l));
          ml('result').innerHTML =
            ms(
              'Faiz · mevcut → yeni|Interest · current → new',
              money(base.interest) + ' → ' + money(z.interest),
            ) +
            ms('Taksit sayısı|Payments', base.rows.length + ' → ' + z.rows.length) +
            ms('Son bakiye|Residual', money(base.remaining) + ' → ' + money(z.remaining));
        } catch (e) {
          ml('result').textContent = e.message;
        }
      }
      $('.fields2', root).oninput = calc;
      calc();
      mc('exit', closeModal);
      mc('noOffset', () => {
        const date = todayISO() < l.start ? l.start : todayISO(),
          accounts = new Set([
            'main',
            ...l.events.filter(e => e.kind === 'offset').map(e => e.account || 'main'),
          ]);
        const events = [
          ...l.events.filter(e => e.kind !== 'offset' || e.date < date),
          ...[...accounts].map(account => ({ kind: 'offset', date, account, value: 0 })),
        ];
        const z = M.plan({ ...l, events }, paid(l));
        ml('result').innerHTML =
          ms(
            'Mevcut → offsetsiz toplam faiz|Current → no-offset interest',
            money(base.interest) + ' → ' + money(z.interest),
          ) +
          ms('Offset faiz avantajı|Offset interest advantage', money(z.interest - base.interest)) +
          ms(
            'Tahmini bitiş|Projected payoff',
            fmtDate(base.rows.at(-1)?.date) + ' → ' + fmtDate(z.rows.at(-1)?.date),
          ) +
          ms('Vade sonu borç · offsetsiz|Residual without offset', money(z.remaining));
      });
    },
  );
}

function loanAnalytics(l, p, z) {
  const money = n => fmtMoney(n, p.currency),
    now = todayISO();
  const rows = z.rows.filter(x => x.date <= now),
    last = rows.at(-1);
  const a = paid(l).filter(t => KiraExport.inPeriod(t, S.period)),
    sum = k => Money.sum(a, t => t[k]);
  const points = [{date:l.start, value:l.balance}, ...z.rows.map(r=>({
    date:r.date, value:l.model === 'annuity' ? r.contract ?? r.balance : r.balance
  }))];
  const chart = Insights.plot({
    title:mt('Tahmini borç|Projected debt'),topic:'balanceChart',unit:p.currency,
    labels:[mt('Kalan borç|Balance')],index:Math.max(0,points.findLastIndex(r=>r.date<=now)),
    rows:points.map(r=>({time:Date.parse(r.date),label:fmtDate(r.date),short:fmtDate(r.date).slice(3),values:[r.value]}))
  });
  const aRate = l.events.filter(e => e.kind === 'rate' && e.date <= now).sort((a,b)=>a.date.localeCompare(b.date)).at(-1)?.value ?? l.rate;
  const offset = z.snapshot?.offset ?? l.offset;
  const balance =
    loanModel(l) === 'annuity' ? loanDebt(l) : (z.snapshot?.balance ?? last?.balance ?? l.balance);
  return `<details class="mlanalytics"><summary>${mt('Analiz ve ödeme dağılımı|Analysis & allocation')} · ${esc(periodLabel(S.period))}</summary>
 ${ms('Anapara|Principal', money(sum('principal'))) + ms('Faiz|Interest', money(sum('interest'))) + ms('Banka doğrulamalı faiz|Bank-verified interest', money(a.filter(t => t.interestVerified === true).reduce((s, t) => s + t.interest, 0)))}
 <div class="mlratio"><div style="width:${sum('amount') ? (100 * sum('principal')) / sum('amount') : 0}%"></div></div>
 <small>${mt('Yeşil anapara · mavi faiz|Green principal · blue interest')}</small>
 ${ms('Offset', money(offset)) + ms('Tahmini faiz matrahı|Estimated interest base', money(Math.max(0, balance - offset)))}
 ${l.method === 'daily' ? ms('Yaklaşık günlük faiz|Approx. daily interest', money((Math.max(0, balance - offset) * aRate) / 36500)) : ''}
 ${ms('Tahmini toplam faiz|Projected lifetime interest', money(z.interest))}
 <h4>${mt('Borç eğrisi · plan|Balance projection')}</h4>${chart}

 <small>${mt('Tahmin, onaysız taksitlerin vadesinde ödendiğini varsayar. Kalan borcu banka ile kontrol edin.|Forecast assumes unpaid instalments are paid on time. Verify balance with the bank.')}</small></details>`;
}
