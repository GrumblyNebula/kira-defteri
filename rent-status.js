/* Kira ayının durumu (v0.42): tam yattı / kısmen yattı / yatmadı ve sebebi.
   Yatan para tx kaydıdır. Yatmayan kısmın hesabı sözleşmede durur:
     lease.marks = [{ key, got, splits: [{ why, amount, txId, made, depIds, date }], note, date }]
   why: expense (masrafa düştük) · deposit (depozitoya sayıldı) · waive (vazgeçtik) · later (sonra ödeyecek) · other */
'use strict';

const RENT_WHY = {
  expense: 'Masrafa düştük|Offset against an expense',
  deposit: 'Depozitoya sayıldı|Counted from the deposit',
  waive: 'Vazgeçtik|Waived',
  later: 'Sonra ödeyecek|Will pay later',
  other: 'Başka|Other',
};
/** Sözleşmenin kira beklenen ay sayısı */
const leasePlanned = (p, c) => {
  if (leaseEnd(c) === '9999-12-31') return 0;
  return monthDiff(leaseFirstKey(c), leaseLastPeriod(c)) + 1;
};
/** Ayın geçerli işareti. Dayandığı kayıt (depozito hareketi, kira) sonradan silindiyse işaret düşer ve ay yeniden beklenir. */
function rentMark(p, c, k) {
  const m = (c.marks || []).find(x => x.key === k);
  if (!m || !p) return null;
  const splits = m.splits.filter(s => {
    if (s.why !== 'deposit') return true;
    const t = leaseData(p).tenants.find(x => x.id === c.tenantId);
    return (s.depIds || []).some(id => t?.deposits?.some(d => d.id === id));
  });
  const money = m.got > 0 || splits.some(s => s.why === 'expense');
  if (money && !(txIndex().rec.get(c.recId + '|' + k) || []).some(t => !t.pending)) return null;
  return splits.length ? { ...m, splits } : null;
}
/** Ayı kapatan depozitoların hepsi peşin alınmış "son ay" kirası mı */
const rentByLast = (p, m) => {
  const ids = (m?.splits || []).filter(s => s.why === 'deposit').flatMap(s => s.depIds || []);
  if (!ids.length) return false;
  const rows = leaseData(p).tenants.flatMap(t => t.deposits || []).filter(x => ids.includes(x.id));
  return rows.length > 0 && rows.every(x => depType(x) === 'last');
};
const rentDebt = m => m?.splits.find(s => s.why === 'later' && s.amount > 0.004) || null;
/** {st: paid|partial|none|debt|late|wait, got, mark, txs} */
function rentStatus(p, c, x, today = todayISO(p)) {
  const txs = occTx(x.r, x.key).filter(t => !t.pending),
    mark = rentMark(p, c, x.key),
    got = Money.sum(txs, t => t.amount),
    offset = Money.sum((mark?.splits || []).filter(s => s.why === 'expense'), s => s.amount);
  const st = rentDebt(mark) ? 'debt' : mark ? (mark.splits.every(s => s.why === 'expense' || (s.why === 'deposit' && rentByLast(p, mark))) ? 'paid' : got > 0.004 ? 'partial' : 'none') : txs.length ? 'paid' : x.dueDate <= today ? 'late' : 'wait';
  return { st, got: Money.add(got, -offset), mark, txs };
}
/** Kısa açıklama: "3.000 ₺ masrafa düşüldü · 11.000 ₺ depozitodan" */
function rentMarkText(p, m) {
  const money = a => fmtMoney(a, p.currency),
    one = {
      expense: a => L(`${money(a)} masrafa düşüldü`, `${money(a)} offset`),
      deposit: () => (rentByLast(p, m) ? L('peşin ödenmişti (son ay)', 'prepaid (last month)') : L('depozitoya sayıldı', 'counted from the deposit')),
      waive: a => L(`${money(a)} alınmadı`, `${money(a)} waived`),
      later: a => L(`${money(a)} borç`, `${money(a)} owed`),
      other: a => L(`${money(a)} yatmadı`, `${money(a)} not received`),
    };
  return m.splits.filter(s => s.why === 'deposit' || s.amount > 0.004).map(s => one[s.why]?.(s.amount) || '').join(' · ');
}
/** Bütün açık kira borçları */
function rentDebts() {
  return D.props
    .filter(p => isRental(p) && !p.archived)
    .flatMap(p => leasesOf(p).flatMap(c => (c.marks || []).map(m => ({ p, c, k: m.key, m: rentMark(p, c, m.key) })).filter(x => rentDebt(x.m)).map(x => ({ ...x, amount: rentDebt(x.m).amount, due: rentDebt(x.m).date || rentPeriod(x.c, x.k)?.due || x.k + '-01' }))));
}
/** Sözleşme dönemi dışında kalmış ama yatmış kiralar (ör. fesihten sonraki ay) */
const leaseExtras = (p, c) => {
  const keys = new Set(leaseOccurrences(p, c).map(x => x.key));
  return D.tx.filter(t => t.propertyId === p.id && t.recurringId === c.recId && t.recurPeriod && !t.pending && !keys.has(t.recurPeriod)).sort((a, b) => a.date.localeCompare(b.date));
};
/** Bir ayın kaydettiklerini toplu değiştir: kira, sebep giderleri, depozito hareketleri, işaret. Hepsi tek işlemde yazılır. */
async function rentCommit(p, c, k, build) {
  const fresh = propById(p.id),
    d = leaseData(fresh),
    lease = d.leases.find(x => x.id === c.id),
    tenant = d.tenants.find(t => t.id === lease?.tenantId);
  if (!lease || !tenant) throw Error(L('Sözleşme bulunamadı.', 'Lease not found.'));
  const now = Date.now(),
    prev = (lease.marks || []).find(m => m.key === k) || null,
    own = (txIndex().rec.get(lease.recId + '|' + k) || []).slice().sort((a, b) => (a.part ? 1 : 0) - (b.part ? 1 : 0)),
    changes = new Map(),
    put = t => changes.set(t.id, { ...t, updatedAt: now }),
    kill = t => t && changes.set(t.id, { ...t, deleted: true, updatedAt: now });
  // Önce eski durumun izlerini kaldır
  let deposits = tenant.deposits || [];
  for (const s of prev?.splits || []) {
    if (s.made) kill(D.tx.find(t => t.id === s.txId));
    for (const id of s.depIds || []) {
      const row = deposits.find(x => x.id === id);
      if (row?.txId) kill(D.tx.find(t => t.id === row.txId));
      deposits = deposits.filter(x => x.id !== id);
    }
  }
  const r = await build({ lease, tenant, prev, own, put, kill, deposits });
  depositBalances(r.deposits);
  const marks = [...(lease.marks || []).filter(m => m.key !== k), ...(r.mark ? [r.mark] : [])].sort((a, b) => a.key.localeCompare(b.key));
  await propertyCommit(
    {
      ...fresh,
      tenants: d.tenants.map(t => (t.id === tenant.id ? { ...t, deposits: r.deposits } : t)),
      leases: d.leases.map(x => (x.id === lease.id ? { ...x, marks } : x)),
    },
    [...changes.values()].map(t => normalizeMoney('tx', t)),
  );
  await purgeOrphanDocs();
  FX.schedule();
  if ([...changes.values()].some(t => !t.deleted && !t.rate)) Rates.later();
  // Depozito bittiyse iade hatırlatması da kalkar
  const rem = D.reminders.find(x => x.id === ('deprem_' + lease.id).slice(0, 128));
  if (rem && !(leaseDeposit(propById(p.id), lease).total > 0.004)) await softDelete('reminders', { ...rem });
}
const rentRate = async (p, date, old) => {
  if (old && old.date === date && old.rate && old.currency === p.currency) return { rate: old.rate, rateSource: old.rateSource, rateDate: old.rateDate, rateEst: old.rateEst, rateManual: old.rateManual };
  const r = await Rates.get(p.currency, date);
  return { rate: r ? r.rate : null, rateSource: r ? r.source : '', rateDate: r ? r.rateDate : '', rateEst: false, rateManual: false };
};
/** Kira ayı penceresi */
function rentForm(p, c, k) {
  p = propById(p.id) || p;
  c = leaseData(p).leases.find(x => x.id === c.id) || c;
  const x = leaseOccurrences(p, c).find(y => y.key === k) || (z => z && { key: k, dueDate: z.due, amount: z.amount, r: { ...leaseRule(p, c), amount: z.amount }, p })(rentPeriod(c, k));
  if (!x) return;
  const today = todayISO(p),
    s0 = rentStatus(p, c, x),
    prev = s0.mark,
    own = (txIndex().rec.get(c.recId + '|' + k) || []).filter(t => !t.pending),
    main = own.find(t => !t.part) || own[0],
    foreign = !own.length && s0.txs.length, // elle girilmiş kira: buradan yönetilmez
    held = leaseDeposit(p, c).total + Money.sum((prev?.splits || []).filter(s => s.why === 'deposit'), s => s.amount),
    prevLast = (ids => Money.sum(leaseData(p).tenants.flatMap(t => t.deposits || []).filter(d => ids.includes(d.id) && depType(d) === 'last'), d => d.amount))((prev?.splits || []).flatMap(s => s.depIds || [])),
    heldLast = Money.add(leaseDeposit(p, c).last, prevLast),
    debt = rentDebt(prev),
    expect = x.amount || main?.amount || 0,
    txt = v => String(Money.round(v)).replace('.', I18N.lang === 'en' ? '.' : ','),
    parts = own.filter(t => t.part),
    outs = D.tx.filter(t => t.propertyId === p.id && t.type === 'out' && !t.pending && !t.loanId && !Categories.isAcq(t) && Math.abs(daysBetween(t.date, x.dueDate)) <= 120 && !prev?.splits.some(s => s.made && s.txId === t.id)).sort((a, b) => b.date.localeCompare(a.date)),
    // Son ayın kirası peşin alındıysa pencere ona hazır açılır
    useLast = !prev && !s0.txs.length && heldLast > 0.004 && k === leaseLastPeriod(c);
  let mode = prev ? (s0.got > 0.004 ? 'part' : 'none') : useLast ? 'none' : 'full',
    splits = (prev?.splits || []).map(s => ({ ...s }));
  openModal(
    `<h3>${rentLabel(k)}</h3><div class="mlform rent-form">
    ${ms('Kira|Rent', fmtMoney(expect, p.currency) + ` <span class="small muted">· ${L('vade', 'due')} ${fmtDate(x.dueDate)}</span>`)}
    ${s0.txs.length || prev ? `<p class="small muted">${L('Şu an', 'Now')}: ${s0.got > 0.004 ? L(`${fmtMoney(s0.got, p.currency)} yattı`, `${fmtMoney(s0.got, p.currency)} received`) : L('yatmadı', 'not received')}${prev ? ' · ' + rentMarkText(p, prev) : ''}</p>` : ''}
    ${useLast ? `<div class="alert"><div>${L(`Son ay kirası peşin alınmış (${fmtMoney(heldLast, p.currency)}). Kaydet dersen bu aya sayılır, yeni gelir yazılmaz.`, `Last month’s rent was prepaid (${fmtMoney(heldLast, p.currency)}). Save to use it for this month; no new income is recorded.`)}</div></div>` : ''}
    ${debt ? `<div class="alert rent-debt"><div><b>${L('Kalan borç', 'Still owed')}: ${fmtMoney(debt.amount, p.currency)}</b></div><div class="fields2">${field('debtDate', 'Yattığı gün|Received on', today, 'date') + field('debtAmt', 'Tutar|Amount', txt(debt.amount))}</div>${mb('debtOk', 'Kalanı yattı|Received', 'primary block')}</div>` : ''}
    ${
      foreign
        ? `<p class="small">${L('Bu ayın kirası elle girilmiş bir kayıt. Değiştirmek için kaydı aç.', 'This month was entered by hand. Open the entry to change it.')}</p>`
        : `<div class="seg three" id="rsMode"><button type="button" data-rm="full">${L('Tam yattı', 'Paid')}</button><button type="button" data-rm="part">${L('Kısmen yattı', 'Partly')}</button><button type="button" data-rm="none">${L('Yatmadı', 'Not paid')}</button></div>
    <div class="fields2">${field('rsDate', 'Yattığı gün|Received on', main?.date || prev?.date || tickDate(p, x.dueDate), 'date') + field('rsGot', `Yatan tutar (${CURS[p.currency].label})|Amount received (${CURS[p.currency].label})`, s0.got > 0.004 && mode === 'part' ? txt(s0.got) : '')}</div>
    <div id="rsRest"><h4 id="rsLeft"></h4><div id="rsSplits"></div><button type="button" class="btn small" id="rsAdd">+ ${L('Başka sebep', 'Another reason')}</button></div>
    <label class="fld" id="rsNoteBox"><span>${L('Not · isteğe bağlı', 'Note · optional')}</span><textarea class="inp" id="ml_rsNote" rows="2" maxlength="3000">${esc(prev?.note || '')}</textarea></label>
    <div class="mlpreview" id="rsInfo"></div>`
    }
    ${s0.txs.length ? `<button type="button" class="btn small" id="rsOpenTx">${L('Kira kaydını aç (belge, kur, ay)', 'Open the rent entry')}</button>` : ''}
    <div class="row formfoot">${(own.length || prev) && !foreign ? mb('rsUndo', 'Geri al|Undo', 'danger') : ''}${mb('exit', 'Vazgeç|Cancel')}${foreign ? '' : mb('rsOk', 'Kaydet|Save', 'primary')}</div></div>`,
    root => {
      mc('exit', closeModal);
      if ($('#rsOpenTx', root)) $('#rsOpenTx', root).onclick = () => withBack(() => rentForm(p, c, k), () => txForm(main || s0.txs[0]));
      if (debt)
        mc('debtOk', async () => {
          const amount = parseAmount(mv('debtAmt')),
            date = mv('debtDate');
          if (!isoOK(date) || date > today) throw Error(L('Yattığı günü seç; ileri tarih olamaz.', 'Pick a date that is not in the future.'));
          if (!(amount > 0) || amount > debt.amount + 0.004) throw Error(L('Tutar kalan borçtan fazla olamaz.', 'The amount cannot exceed what is owed.'));
          await rentPayDebt(p, c, k, amount, date);
          closeModal();
          render();
        });
      if (foreign) return;
      const got = () => (mode === 'full' ? expect : mode === 'none' ? 0 : parseAmount(mv('rsGot')) || 0),
        rest = () => Money.round(Math.max(0, expect - got())),
        usesDep = () => splits.some(s => s.why === 'deposit');
      const readSplits = () =>
        $$('.rs-split', root).forEach((b, i) => {
          const s = splits[i];
          s.amount = parseAmount($('.rs-amt', b).value) || 0;
          if ($('.rs-date', b)) s.date = $('.rs-date', b).value;
          if ($('.rs-pick', b)) s.pick = $('.rs-pick', b).value;
          if ($('.rs-cat', b)) s.cat = $('.rs-cat', b).value;
          if ($('.rs-desc', b)) s.desc = $('.rs-desc', b).value;
        });
      /** Tek sebep varsa kalan tutarın hepsi onundur */
      const fit = () => {
        if (mode === 'full') return (splits = []);
        if (!splits.length) splits = [{ why: mode === 'part' ? 'expense' : held > 0.004 ? 'deposit' : 'later', amount: 0 }];
        if (splits.length === 1) splits[0].amount = splits[0].why === 'deposit' ? Money.round(Math.min(held, rest())) : rest();
      };
      const info = () => {
        const left = Money.add(rest(), -Money.sum(splits, s => s.amount)),
          exp = Money.sum(splits.filter(s => s.why === 'expense'), s => s.amount),
          dep = Money.sum(splits.filter(s => s.why === 'deposit'), s => s.amount),
          // Son ay depozitosu alındığı gün gelir yazıldı; burada yalnız emanetten sayılan kısım gelirdir
          depInc = Money.round(Math.max(0, dep - heldLast)),
          inc = Money.add(got(), exp);
        $('#rsLeft', root).textContent = mode === 'none' ? L('Neden yatmadı?', 'Why was it not paid?') : L(`Kalan ${fmtMoney(rest(), p.currency)} ne oldu?`, `What happened to the remaining ${fmtMoney(rest(), p.currency)}?`);
        $('#rsInfo', root).innerHTML =
          (inc > 0.004 ? ms('Kira geliri|Rent income', fmtMoney(inc, p.currency)) : '') +
          (dep > 0.004 ? (dep - depInc > 0.004 ? ms('Peşin alınmış son ay|Prepaid last month', fmtMoney(Money.add(dep, -depInc), p.currency)) : '') + (depInc > 0.004 ? ms('Depozitodan gelir|Income from deposit', fmtMoney(depInc, p.currency)) : '') + ms('Kalan depozito|Deposit left', fmtMoney(Money.add(held, -dep), p.currency)) : '') +
          (exp > 0.004 ? ms('Gider|Expense', fmtMoney(exp, p.currency)) : '') +
          ms('Elimize geçen|Net', fmtMoney(got() + depInc, p.currency)) +
          (mode !== 'full' && usesDep() ? `<p class="small muted">${L('Depozitoya sayılınca bu ay kapanır, borç kalmaz.', 'Counting the deposit settles this month.')}</p>` : '') +
          (mode !== 'full' && !usesDep() && Math.abs(left) > 0.004 ? `<p class="small late">⚠️ ${left > 0 ? L(`${fmtMoney(left, p.currency)} için sebep seçilmedi.`, `${fmtMoney(left, p.currency)} has no reason yet.`) : L(`Sebepler kalandan ${fmtMoney(-left, p.currency)} fazla.`, `Reasons exceed the remainder by ${fmtMoney(-left, p.currency)}.`)}</p>` : '');
      };
      const draw = () => {
        fit();
        $$('[data-rm]', root).forEach(b => b.classList.toggle('on', b.dataset.rm === mode));
        ml('rsGot').closest('label').hidden = mode !== 'part';
        ml('rsDate').closest('label').querySelector('span').textContent = mode === 'none' ? L('Tarih', 'Date') : L('Yattığı gün', 'Received on');
        $('#rsRest', root).hidden = $('#rsNoteBox', root).hidden = mode === 'full';
        $('#rsAdd', root).hidden = usesDep() && splits.length > 1;
        $('#rsSplits', root).innerHTML = splits
          .map((s, i) => {
            const made = s.made && D.tx.find(t => t.id === s.txId),
              pick = s.pick ?? (s.txId && !s.made ? s.txId : 'new');
            return `<div class="rs-split card"><div class="fields2"><label class="fld"><span>${L('Sebep', 'Reason')}</span><select class="sel rs-why">${Object.entries(RENT_WHY)
              .filter(([w]) => w !== 'deposit' || held > 0.004)
              .map(([w, v]) => `<option value="${w}" ${w === s.why ? 'selected' : ''}>${esc(mt(v))}</option>`)
              .join('')}</select></label><label class="fld"><span>${L('Tutar', 'Amount')}</span><input class="inp rs-amt" inputmode="decimal" value="${s.amount ? txt(s.amount) : ''}" ${splits.length === 1 && s.why !== 'deposit' ? 'readonly' : ''}></label></div>
            ${
              s.why === 'expense'
                ? `<label class="fld"><span>${L('Gider', 'Expense')}</span><select class="sel rs-pick"><option value="new">${L('Yeni gider yaz', 'Record a new expense')}</option>${outs.map(t => `<option value="${esc(t.id)}" ${pick === t.id ? 'selected' : ''}>${fmtDate(t.date)} · ${esc(t.desc)} · ${fmtMoney(t.amount, p.currency)}</option>`).join('')}</select></label>
              <div class="rs-new" ${pick !== 'new' ? 'hidden' : ''}><div class="fields2"><label class="fld"><span>${L('Kategori', 'Category')}</span><select class="sel rs-cat">${Categories.keys('out', useOf(p)).map(q => `<option value="${esc(q)}" ${q === (s.cat || made?.category || 'Tamir/Bakım') ? 'selected' : ''}>${esc(q)}</option>`).join('')}</select></label><label class="fld"><span>${L('Açıklama', 'Description')}</span><input class="inp rs-desc" type="text" maxlength="200" value="${esc(s.desc ?? made?.desc ?? '')}" placeholder="${L('Örn. musluk tamiri', 'E.g. tap repair')}"></label></div>
              <label class="fld"><span>${L('Fiş / fatura · isteğe bağlı', 'Receipt · optional')}</span><input class="inp rs-file" type="file" accept="image/*,application/pdf"></label></div>`
                : s.why === 'later'
                  ? `<label class="fld"><span>${L('Ne zaman ödeyecek · isteğe bağlı', 'When will they pay · optional')}</span><input class="inp rs-date" type="date" value="${esc(s.date || '')}"></label>`
                  : ''
            }${splits.length > 1 ? `<button type="button" class="link rs-del">${L('Kaldır', 'Remove')}</button>` : ''}</div>`;
          })
          .join('');
        $$('.rs-split', root).forEach((b, i) => {
          $('.rs-why', b).onchange = e => {
            readSplits();
            splits[i] = { why: e.target.value, amount: e.target.value === 'deposit' ? Money.round(Math.min(held, splits[i].amount || rest())) : splits[i].amount };
            draw();
          };
          $('.rs-amt', b).oninput = () => (readSplits(), info());
          if ($('.rs-pick', b)) $('.rs-pick', b).onchange = e => ($('.rs-new', b).hidden = e.target.value !== 'new');
          if ($('.rs-del', b))
            $('.rs-del', b).onclick = () => {
              readSplits();
              splits.splice(i, 1);
              draw();
            };
        });
        info();
      };
      $$('[data-rm]', root).forEach(
        b =>
          (b.onclick = () => {
            readSplits();
            if (mode !== b.dataset.rm) splits = prev && b.dataset.rm !== 'full' && (b.dataset.rm === 'none') === !(s0.got > 0.004) ? prev.splits.map(s => ({ ...s })) : [];
            mode = b.dataset.rm;
            $('#modalBody').dataset.dirty = '1';
            draw();
          }),
      );
      // Yatan tutar yazılırken yalnız sebep tutarı ve özet değişir; açık kutular silinmez
      ml('rsGot').oninput = () => {
        readSplits();
        fit();
        $$('.rs-split', root).forEach((b, i) => ($('.rs-amt', b).value = splits[i].amount ? txt(splits[i].amount) : ''));
        info();
      };
      $('#rsAdd', root).onclick = () => {
        readSplits();
        const left = Money.round(Math.max(0, Money.add(rest(), -Money.sum(splits, s => s.amount))));
        splits.push({ why: ['waive', 'later', 'expense', 'other'].find(w => !splits.some(s => s.why === w)) || 'other', amount: left });
        draw();
      };
      draw();
      mc('rsOk', async () => {
        readSplits();
        const files = $$('.rs-split', root).map(b => $('.rs-file', b)?.files?.[0] || null),
          date = mv('rsDate'),
          note = mode === 'full' ? '' : mv('rsNote').trim();
        if (!isoOK(date)) throw Error(L('Tarihi seç.', 'Pick the date.'));
        // Vadesinden önce onaylanıp vade tarihiyle işlenen kira kendi tarihini korur
        if (date > today && !(main?.early && date === main.date)) throw Error(L('İleri tarih olamaz.', 'The date cannot be in the future.'));
        if (mode === 'part' && !(got() > 0 && got() < expect)) throw Error(L('Yatan tutar 0 ile kira arasında olmalı.', 'The amount must be between 0 and the rent.'));
        if (mode !== 'full') {
          if (splits.some(s => !(s.amount > 0))) throw Error(L('Her sebebin tutarını yaz.', 'Enter an amount for every reason.'));
          const sum = Money.sum(splits, s => s.amount);
          if (sum > rest() + 0.004) throw Error(L('Sebeplerin toplamı kalan tutardan fazla.', 'Reasons exceed the remaining amount.'));
          if (!usesDep() && rest() - sum > 0.004) throw Error(L('Kalan tutarın tamamı için sebep seç.', 'Give a reason for the whole remainder.'));
          if (new Set(splits.map(s => s.why)).size !== splits.length) throw Error(L('Aynı sebep iki kez seçilmiş.', 'The same reason is used twice.'));
          for (const s of splits)
            if (s.why === 'expense') {
              if (s.pick && s.pick !== 'new') continue;
              if (!s.desc?.trim()) throw Error(L('Giderin açıklamasını yaz.', 'Describe the expense.'));
            }
        }
        const checked = [];
        for (const f of files) checked.push(f ? await checkedDocument(f) : null);
        const exp = Money.sum(splits.filter(s => s.why === 'expense'), s => s.amount),
          total = Money.add(got(), exp),
          rate = await rentRate(p, date, main);
        const made = [];
        await rentCommit(p, c, k, async ({ lease, tenant, own, put, kill, deposits }) => {
          const base = own.find(t => !t.part) || own[0];
          own.filter(t => t !== base).forEach(kill);
          if (total > 0.004)
            put({
              ...(base || { id: freeRecTxId(lease.recId, k), createdBy: who(), confirmedBy: who(), type: 'in', propertyId: p.id, category: 'Kira', desc: L('Kira', 'Rent'), recurringId: lease.recId, recurPeriod: k }),
              currency: p.currency,
              // Tam yattı denince, işaretsiz mevcut kaydın elle girilmiş tutarı korunur
              amount: mode === 'full' && base && !prev && Math.abs(base.amount - expect) < 0.005 ? base.amount : total,
              date,
              pending: false,
              part: undefined,
              ...rate,
              ...(base ? { editedBy: who() } : {}),
            });
          else if (base) kill(base);
          if (mode === 'full') return { mark: null, deposits };
          let deps = deposits;
          const out = [];
          for (const [i, s] of splits.entries()) {
            const z = { why: s.why, amount: Money.round(s.amount) };
            if (s.why === 'later' && isoOK(s.date)) z.date = s.date;
            if (s.why === 'expense') {
              if (s.pick && s.pick !== 'new') z.txId = s.pick;
              else {
                const old = s.made ? D.tx.find(t => t.id === s.txId) : null,
                  t = {
                    ...(old || { id: uid(), createdBy: who() }),
                    type: 'out',
                    propertyId: p.id,
                    currency: p.currency,
                    date,
                    category: s.cat || 'Tamir/Bakım',
                    desc: s.desc.trim(),
                    amount: z.amount,
                    pending: false,
                    rentOf: lease.id + '|' + k,
                    ...rate,
                  };
                if (files[i] && !t.ek) t.ek = nextEk(p.id, date.slice(0, 7), t.id);
                put(t);
                Object.assign(z, { txId: t.id, made: true });
                if (files[i]) made.push([t, files[i], checked[i]]);
              }
            }
            if (s.why === 'deposit') {
              let need = z.amount;
              z.depIds = [];
              for (const [type, have] of Object.entries(depositBalances(deps)).sort((a, b) => (b[0] === 'last') - (a[0] === 'last'))) {
                const a = Money.round(Math.min(need, have));
                if (!(a > 0.004)) continue;
                if (type === 'last') {
                  const row = { id: uid(), date, amount: a, kind: 'retained', type, note: rentLabel(k), leaseId: lease.id };
                  deps = [...deps, row];
                  z.depIds.push(row.id);
                  need = Money.round(need - a);
                  continue;
                }
                const t = {
                  id: uid(),
                  type: 'in',
                  propertyId: p.id,
                  currency: p.currency,
                  date,
                  category: 'Diğer kira geliri',
                  desc: `${tenant.name} · ${rentLabel(k)} (${L('depozitodan', 'from deposit')})`,
                  amount: a,
                  pending: false,
                  createdBy: who(),
                  ...rate,
                };
                const row = { id: uid(), date, amount: a, kind: 'retained', type, note: rentLabel(k), leaseId: lease.id, txId: t.id };
                put({ ...t, depositId: row.id });
                deps = [...deps, row];
                z.depIds.push(row.id);
                need = Money.round(need - a);
              }
              if (need > 0.004) throw Error(L('Depozitoda bu kadar para yok.', 'The deposit does not cover this amount.'));
            }
            out.push(z);
          }
          return { mark: { key: k, got: got(), splits: out, note, date }, deposits: deps };
        });
        for (const [t, f, d] of made) await attachDoc(D.tx.find(y => y.id === t.id) || t, propById(p.id), f, d);
        if (made.length) await loadAll();
        closeModal();
        toast(L(`${rentLabel(k)} kaydedildi`, `${rentLabel(k)} saved`));
        render();
      });
      if (ml('rsUndo'))
        mc('rsUndo', async () => {
          const rel = (prev?.splits || []).some(s => s.made || s.depIds?.length);
          if (!window.confirm(L(`${rentLabel(k)} "beklenen" haline dönsün mü? Kira kaydı${rel ? ', bağlı gider ve depozito hareketi' : ''} silinir.`, `Reset ${rentLabel(k)}? The rent entry${rel ? ' and linked expense/deposit movement' : ''} will be deleted.`))) return;
          await rentCommit(p, c, k, async ({ own, kill, deposits }) => {
            own.forEach(kill);
            return { mark: null, deposits };
          });
          closeModal();
          toast(L('Geri alındı', 'Undone'));
          render();
        });
    },
  );
}
/** Sonradan yatan kalan: ayrı kira kaydı olarak eklenir, borç azalır */
async function rentPayDebt(p, c, k, amount, date) {
  const rate = await rentRate(p, date, null),
    fresh = propById(p.id),
    d = leaseData(fresh),
    lease = d.leases.find(x => x.id === c.id),
    m = lease?.marks?.find(x => x.key === k),
    debt = rentDebt(m);
  if (!debt) return;
  const left = Money.round(Math.max(0, debt.amount - amount)),
    splits = m.splits.map(s => (s === debt ? { ...s, amount: left } : s)).filter(s => s.why !== 'later' || s.amount > 0.004),
    marks = lease.marks.map(x => (x === m ? { ...m, got: Money.add(m.got || 0, amount), splits } : x)).filter(x => x.splits.length),
    has = (txIndex().rec.get(lease.recId + '|' + k) || []).length > 0,
    tx = { id: freeRecTxId(lease.recId, k + (has ? 'k' + Date.now().toString(36) : '')), type: 'in', propertyId: p.id, currency: p.currency, date, category: 'Kira', desc: L('Kira', 'Rent'), amount: Money.round(amount), recurringId: lease.recId, recurPeriod: k, pending: false, createdBy: who(), confirmedBy: who(), updatedAt: Date.now(), ...(has ? { part: true } : {}), ...rate };
  await propertyCommit({ ...fresh, tenants: d.tenants, leases: d.leases.map(x => (x.id === lease.id ? { ...x, marks } : x)) }, [normalizeMoney('tx', tx)]);
  if (!tx.rate) Rates.later();
  FX.schedule();
  toast(left > 0.004 ? L(`Kaydedildi · ${fmtMoney(left, p.currency)} borç kaldı`, `Saved · ${fmtMoney(left, p.currency)} still owed`) : L('Borç kapandı', 'Debt settled'));
}
