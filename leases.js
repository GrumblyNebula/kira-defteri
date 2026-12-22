/* Sözleşmeler (v0.4.0)
   Bir sözleşme = bir dönem = bir kira. Kira tek yerden (buradan) girilir; Tekrarlayan, bekleyenler, hatırlatma,
   depozito ve takvim buna bağlıdır. Durum tarihlerden kendiliğinden bulunur; yalnız "Feshedildi" elle verilir. */
'use strict';

/* ---------- Tarih ve süre ---------- */
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const yearEnd = from => addDays(addMonthsISO(from, 12), -1);
const isoOK = d => Mortgage.valid(d);
/** Son gün dahil süre: {months, days, diff: 1 yıldan fark (gün)} */
function leaseSpan(from, to) {
  const endEx = addDays(to, 1);
  let m = Math.max(0, (+endEx.slice(0, 4) - +from.slice(0, 4)) * 12 + (+endEx.slice(5, 7) - +from.slice(5, 7)));
  while (m > 0 && addMonthsISO(from, m) > endEx) m--;
  return { months: m, days: daysBetween(addMonthsISO(from, m), endEx), diff: daysBetween(yearEnd(from), to) };
}
function leaseSpanText(from, to) {
  const s = leaseSpan(from, to);
  if (!s.days) return { ok: true, text: L(`Tam ${s.months} ay ✓`, `Exactly ${s.months} months ✓`) };
  const near = Math.abs(s.diff) <= 45,
    n = Math.abs(s.diff);
  return {
    ok: false,
    near,
    text:
      L(`${s.months} ay ${s.days} gün`, `${s.months} months ${s.days} days`) +
      (near ? (s.diff < 0 ? L(`, 1 yıldan ${n} gün eksik`, `, ${n} days short of 1 year`) : L(`, 1 yıldan ${n} gün fazla`, `, ${n} days over 1 year`)) : ''),
  };
}
const monthLabel = k => `${AYLAR[+k.slice(5, 7) - 1].slice(0, 3)} ${k.slice(0, 4)}`;
function monthKeys(a, b) {
  const out = [];
  for (let k = a; k <= b && out.length < 1200; k = addMonthsISO(k + '-01', 1).slice(0, 7)) out.push(k);
  return out;
}

/* ---------- Durum ve bağlar ---------- */
const leasesOf = p => [...leaseData(p).leases].filter(c => c.from).sort((a, b) => a.from.localeCompare(b.from));
/** Aynı kiracıyla boşluksuz devam eden sözleşme */
const nextLease = (p, c) => leasesOf(p).find(x => x.id !== c.id && x.tenantId === c.tenantId && x.from > c.from && x.from <= addDays(leaseEnd(c), 1));
const prevLease = (p, c) => leasesOf(p).filter(x => x.id !== c.id && x.tenantId === c.tenantId && x.from < c.from && leaseEnd(x) >= addDays(c.from, -1)).at(-1);
function leaseState(p, c, t = todayISO(p)) {
  if (c.ended && c.reason === 'terminated' && c.ended <= t) return 'terminated';
  if (c.from > t) return 'upcoming';
  if (leaseEnd(c) >= t) return 'active';
  return nextLease(p, c) ? 'renewed' : 'ended';
}
const LEASE_STATES = {
  upcoming: 'Başlamadı|Not started',
  active: 'Aktif|Active',
  renewed: 'Yenilendi|Renewed',
  ended: 'Sona erdi|Ended',
  terminated: 'Feshedildi|Terminated',
};
const TERMINATED_BY = { tenant: 'Kiracı|Tenant', owner: 'Biz|Us', mutual: 'Karşılıklı|Mutual' };
const leaseRule = (p, c) => ({
  id: c.recId,
  propertyId: p.id,
  leaseId: c.id,
  lease: c,
  type: 'in',
  category: 'Kira',
  desc: L('Kira', 'Rent'),
  day: c.day || 1,
  active: true,
  skips: D.recurring.find(r => r.id === c.recId)?.skips || [],
});
/** Sözleşmenin bütün vadeleri: {key, dueDate, amount, taken, r, p} (r kaydedilmeye hazır) */
function leaseOccurrences(p, c, until = leaseEnd(c)) {
  if (!isoOK(c.from)) return [];
  const last = [leaseEnd(c), until, addDays(todayISO(p), 366 * 3)].sort()[0],
    rule = leaseRule(p, c);
  return monthKeys(c.from.slice(0, 7), last.slice(0, 7)).flatMap(k => {
    const o = recurrenceAt(rule, k);
    return o && o.date <= last ? [{ key: k, dueDate: o.date, amount: o.r.amount, r: o.r, p, taken: occTaken(rule, k) }] : [];
  });
}
const rentRows = (p, c) => D.tx.filter(t => t.propertyId === p.id && t.recurringId === c.recId && t.recurPeriod && t.recurPeriod >= c.from.slice(0, 7) && t.recurPeriod <= leaseEnd(c).slice(0, 7));

/* ---------- Depozito devri ---------- */
/** Hareket hangi sözleşmeye ait: kayıtlı bağ > tarihi kapsayan > kiracının ilk sözleşmesi */
function depositLeaseId(p, t, x) {
  const mine = leasesOf(p).filter(c => c.tenantId === t.id);
  if (x.leaseId && mine.some(c => c.id === x.leaseId)) return x.leaseId;
  return (mine.find(c => x.date >= c.from && x.date <= leaseEnd(c)) || mine[0])?.id || '';
}
function leaseDeposit(p, c) {
  const t = leaseData(p).tenants.find(x => x.id === c.tenantId);
  if (!t) return { own: 0, carried: 0, total: 0, planned: 0, rows: [], returned: 0, retained: 0, outDate: '' };
  const mine = leasesOf(p).filter(x => x.tenantId === t.id && x.from <= c.from).map(x => x.id),
    rows = (t.deposits || []).map(x => ({ ...x, _l: depositLeaseId(p, t, x) })),
    own = rows.filter(x => x._l === c.id),
    carried = Money.sum(rows.filter(x => mine.includes(x._l) && x._l !== c.id), depSigned);
  const out = own.filter(x => x.kind !== 'received');
  return {
    own: Money.sum(own, depSigned),
    carried,
    total: Money.add(Money.sum(own, depSigned), carried),
    planned: own.filter(x => x.planned).length,
    rows: own,
    /** Bu sözleşmede geri verilen / alıkonulan */
    returned: Money.sum(out.filter(x => x.kind === 'returned'), x => x.amount),
    retained: Money.sum(out.filter(x => x.kind === 'retained'), x => x.amount),
    outDate: out.map(x => x.date).sort().at(-1) || '',
  };
}

/* ---------- Eski kayıtların düzeltilmesi (açılışta, bir kez) ---------- */
/** Takip başlangıcı = sözleşme başlangıcı; otomatik kira hep açık; eski "sona erdi/yenilendi" işaretleri bitiş tarihine döner;
 *  yenilenen sözleşmelerin ortak kira takibi ayrılır (eski sürümde aynı recId eşitlemeyi durduruyordu). */
async function migrateLeases() {
  const props = [],
    txs = [],
    recs = [],
    now = Date.now(),
    raw = await DB.all('recurring');
  for (const p of await DB.all('props')) {
    if (p.deleted || !Array.isArray(p.leases) || !p.leases.length) continue;
    const seen = new Set();
    let changed = false;
    const map = new Map();
    for (const c of [...p.leases].sort((a, b) => (a.from || '').localeCompare(b.from || ''))) {
      const n = { ...c };
      if (n.from && n.track !== n.from) n.track = n.from;
      if (n.auto === false) n.auto = true;
      if (n.ended && n.reason !== 'terminated') {
        n.to = n.ended;
        n.ended = '';
      }
      if (!n.ended && n.reason) n.reason = '';
      if (n.from && seen.has(n.recId)) {
        const shared = n.recId,
          old = raw.find(r => r.id === shared && !r.deleted);
        n.recId = ('lease-' + n.id).slice(0, 128);
        const inside = k => k >= n.from.slice(0, 7) && k <= leaseEnd(n).slice(0, 7);
        for (const t of await DB.all('tx'))
          if (!t.deleted && t.propertyId === p.id && t.recurringId === shared && t.recurPeriod && inside(t.recurPeriod) && !isPeriodLocked(p.id, t.date))
            txs.push({ ...t, recurringId: n.recId, updatedAt: now });
        if (old?.skips?.some(inside)) recs.push({ ...old, id: n.recId, leaseId: n.id, lease: undefined, skips: old.skips.filter(inside), updatedAt: now });
      }
      seen.add(n.recId);
      if (JSON.stringify(n) !== JSON.stringify(c)) changed = true;
      map.set(c.id, n);
    }
    if (changed) props.push({ ...p, leases: p.leases.map(c => map.get(c.id) || c), updatedAt: now });
  }
  if (props.length) await DB.insertAll('props', props, { replace: true });
  if (txs.length) await DB.insertAll('tx', txs, { replace: true });
  if (recs.length) await DB.insertAll('recurring', recs, { replace: true });
  if (props.length) await loadAll();
  return props.length;
}

/* ---------- Seçim penceresi ---------- */
/** opts: [[değer, etiket, sınıf]] → seçilen değer ya da null */
function choiceBox(title, opts, note = '') {
  return new Promise(res => {
    openModal(
      `<h3>${esc(title)}</h3>${note ? `<p class="small muted">${esc(note)}</p>` : ''}<div class="choice-list">${opts
        .map(([, label, cls = ''], i) => `<button class="btn block ${cls}" data-choice="${i}">${esc(label)}</button>`)
        .join('')}<button class="btn block link-btn" id="cNo">${L('Vazgeç', 'Cancel')}</button></div>`,
      el => {
        const done = v => {
          closeModal();
          res(v);
        };
        $('#cNo', el).onclick = () => done(null);
        $$('[data-choice]', el).forEach(b => (b.onclick = () => done(opts[+b.dataset.choice][0])));
      },
    );
  });
}

/* ---------- Geçmiş aylar sorusu (kira ve tekrarlayan giderde aynı) ---------- */
/** box içine çizer. api.refresh(items), api.picked() → işlenecek kalemler ya da null (seçilmedi) */
function pastPicker(box, { income, initial = '' }) {
  let mode = initial,
    items = [],
    sig = null;
  const off = new Set();
  const open = () => items.filter(x => !x.taken);
  const draw = () => {
    const n = open().length;
    box.hidden = !n;
    if (!n) return (box.innerHTML = '');
    const opt = (v, t) => `<label class="past-opt${mode === v ? ' on' : ''}"><input type="radio" name="past" value="${v}" ${mode === v ? 'checked' : ''}><span>${t}</span></label>`;
    box.innerHTML = `<h4>${income ? L(`Geçmiş ${n} ayın kirası yattı mı?`, `Were the past ${n} rents received?`) : L(`Geçmiş ${n} ödeme yapıldı mı?`, `Were the past ${n} payments made?`)}</h4>
      <p class="small muted">${L('Her biri kendi vade tarihi ve o günün kuruyla kaydedilir.', 'Each is recorded on its own due date with that day’s rate.')}</p>
      <div class="past-opts">${opt('all', income ? L('Hepsi yattı', 'All received') : L('Hepsi ödendi', 'All paid'))}${opt('some', income ? L('Bazıları yatmadı', 'Some were not') : L('Bazıları ödenmedi', 'Some were not'))}${opt('later', L('Şimdi işleme', 'Not now'))}</div>
      ${mode === 'some' ? pastListHTML(items, off) : ''}
      ${mode === 'later' ? `<p class="small muted">${L('Bu aylar "gecikmiş" olarak bekler; sonra Hatırlatma ya da Kayıtlar ekranından onaylarsın.', 'These months stay pending; confirm them later.')}</p>` : ''}`;
    $$('[name="past"]', box).forEach(r => (r.onchange = () => ((mode = r.value), draw())));
    bindPastList(box, off);
  };
  return {
    refresh(list) {
      // Değişen bir şey yoksa yeniden çizme: yazı kutusundan çıkarken basılan seçenek kaybolmasın
      const key = JSON.stringify(list.map(x => [x.key, x.amount, x.taken, x.p.currency]));
      items = list;
      if (key === sig) return;
      sig = key;
      draw();
    },
    picked() {
      if (!open().length || mode === 'later') return [];
      if (!mode) return null;
      return open().filter(x => mode === 'all' || !off.has(x.key));
    },
    get mode() {
      return mode;
    },
  };
}
const pastListHTML = (items, off) =>
  `<div class="past-list">${items
    .map(
      x =>
        `<label class="${x.taken ? 'taken' : ''}"><input type="checkbox" data-past="${x.key}" ${x.taken || !off.has(x.key) ? 'checked' : ''} ${x.taken ? 'disabled' : ''}><span>${monthLabel(x.key)}</span><span class="num">${fmtMoney(x.amount, x.p.currency)}</span>${x.taken ? `<span class="tag">${L('kayıtlı', 'recorded')}</span>` : ''}</label>`,
    )
    .join('')}</div>`;
const bindPastList = (box, off, after) =>
  $$('[data-past]', box).forEach(
    c =>
      (c.onchange = () => {
        c.checked ? off.delete(c.dataset.past) : off.add(c.dataset.past);
        after && after();
      }),
  );

/* ---------- Sözleşmeler sayfası ---------- */
function leaseView() {
  const p = propById(S.propOpen);
  if (!p || !isRental(p)) return subBack();
  const { tenants } = leaseData(p),
    list = leasesOf(p).reverse(),
    today = todayISO(p),
    last = list[0];
  const card = c => {
    const t = tenants.find(x => x.id === c.tenantId),
      st = leaseState(p, c, today),
      occ = leaseOccurrences(p, c),
      paid = occ.filter(x => txIndex().rent.get(p.id + '|' + x.key)?.some(y => !y.pending)).length,
      overdue = occ.filter(x => !x.taken && x.dueDate <= today),
      dep = leaseDeposit(p, c),
      next = nextLease(p, c),
      left = st === 'active' && leaseEnd(c) !== '9999-12-31' ? daysBetween(today, leaseEnd(c)) : null,
      rent = c.rents?.at(-1)?.amount || 0,
      closed = ['ended', 'terminated'].includes(st);
    let depText = '';
    if (dep.total > 0.004 || dep.planned)
      depText = next
        ? `${fmtMoney(dep.total, p.currency)} → ${L('yeni kontrata devretti', 'carried to the new lease')}`
        : dep.carried > 0.004
          ? fmtMoney(dep.total, p.currency) + (dep.own > 0.004 ? ` (${fmtMoney(dep.carried, p.currency)} ${L('önceki kontrattan', 'from the previous lease')} + ${fmtMoney(dep.own, p.currency)} ${L('ek', 'extra')})` : ` (${L('önceki kontrattan', 'from the previous lease')})`)
          : fmtMoney(dep.total, p.currency) + (dep.planned ? ` · ${dep.planned} ${L('bekleyen taksit', 'pending')}` : '');
    const depOut = [
      dep.returned ? `${fmtMoney(dep.returned, p.currency)} ${L('iade edildi', 'returned')}` : '',
      dep.retained ? `${fmtMoney(dep.retained, p.currency)} ${L('alıkondu', 'retained')}` : '',
    ].filter(Boolean);
    return `<div class="card lease-card" data-leasecard="${esc(c.id)}"><button class="history-row" data-lease="${esc(c.id)}">
      <div class="spread"><strong>${esc(t?.name || '—')}</strong><span class="tag ${st === 'active' ? 'in' : st === 'terminated' ? 'warn' : ''}">${esc(mt(LEASE_STATES[st]))}</span></div>
      <p class="small muted">${fmtDate(c.from)} – ${leaseEnd(c) === '9999-12-31' ? L('bitiş yok', 'no end date') : fmtDate(leaseEnd(c))}${left !== null && left <= 60 ? ` · ${L(`${left} gün kaldı`, `${left} days left`)}` : ''}</p>
      ${ms('Aylık kira|Monthly rent', fmtMoney(rent, p.currency) + ` <span class="small muted">· ${L(`her ayın ${c.day}'i`, `day ${c.day}`)}</span>`)}
      ${occ.length ? ms('Kira|Rent', L(`${paid}/${occ.length} yattı`, `${paid}/${occ.length} received`)) : ''}
      ${depText ? ms('Depozito|Deposit', depText) : ''}
      ${depOut.length ? `<p class="small">${dep.total <= 0.004 ? '✓ ' : ''}${L('Depozito', 'Deposit')}: ${depOut.join(' · ')} · ${fmtDate(dep.outDate)}</p>` : ''}
      ${st === 'terminated' ? `<p class="small">${L('Fesih', 'Terminated')}: ${fmtDate(c.ended)}${TERMINATED_BY[c.endedBy] ? ' · ' + esc(mt(TERMINATED_BY[c.endedBy])) : ''}${c.endNote ? ' · ' + esc(c.endNote) : ''}</p>` : c.ended ? `<p class="small late">${L('Fesih tarihi', 'Termination date')}: ${fmtDate(c.ended)}</p>` : ''}
      ${closed && !next && dep.total > 0.004 ? `<p class="small late">⚠️ ${L('Depozito iade edilmedi görünüyor', 'Deposit not returned yet')}</p>` : ''}</button>
      <div class="lease-actions"><button class="btn small" data-tenant="${esc(c.tenantId)}">${L('Kiracı bilgileri', 'Tenant')}</button><button class="btn small" data-tdocs="${esc(c.tenantId)}">${L('Belgeler', 'Documents')}</button><button class="btn small" data-deposit="${esc(c.tenantId)}">${L('Depozito', 'Deposit')}</button></div>
      ${overdue.length ? `<button class="btn small primary block" data-leasebulk="${esc(c.id)}">${L(`${overdue.length} geçmiş kirayı onayla`, `Confirm ${overdue.length} past rents`)}</button>` : ''}
      <div class="lease-actions"><button class="btn small" data-cal="${esc(c.id)}">📅 ${L('Takvim', 'Calendar')}</button>${c.id === last.id && st !== 'terminated' ? `<button class="btn small" data-renew="${esc(c.id)}">${L('Yenile', 'Renew')}</button>` : ''}${st !== 'renewed' ? `<button class="btn small" data-term="${esc(c.id)}">${c.ended ? L('Feshi düzenle', 'Edit termination') : L('Feshet', 'Terminate')}</button>` : ''}</div></div>`;
  };
  let year = '';
  $('#view').innerHTML =
    sectionHead(p, L('Sözleşmeler', 'Leases')) +
    `<button class="btn primary block" id="leaseAdd">+ ${L('Sözleşme', 'Lease')}</button>` +
    (list.length
      ? list
          .map(c => {
            const y = c.from.slice(0, 4),
              h = y !== year ? `<div class="section-title">${y}</div>` : '';
            year = y;
            return h + card(c);
          })
          .join('')
      : `<div class="card empty" style="margin-top:12px">${L('Henüz sözleşme yok', 'No leases yet')}</div>`);
  const by = id => leaseData(propById(p.id)).leases.find(c => c.id === id),
    ten = id => leaseData(propById(p.id)).tenants.find(t => t.id === id),
    on = (sel, key, fn) => $$(`[data-${sel}]`).forEach(b => (b.onclick = () => fn(b.dataset[key || sel])));
  $('#subBack').onclick = subBack;
  $('#leaseAdd').onclick = () => openLeaseForm(p, {});
  on('lease', '', id => openLeaseForm(p, { id }));
  on('renew', '', id => openLeaseForm(p, { renewOf: id }));
  on('term', '', id => leaseTerminate(p, by(id)));
  on('leasebulk', '', id => leaseBulkRents(propById(p.id), by(id)));
  on('tenant', '', id => tenantForm(p, ten(id)));
  on('deposit', '', id => tenantDeposits(p, ten(id)));
  on('tdocs', '', id => tenantDocuments(p, ten(id)));
  on('cal', '', id => leaseCalendar(propById(p.id), by(id)));
}
async function leaseCalendar(p, c) {
  const opts = [['sign', leaseIsRenewal(p, c) ? L('Kontrat yenileme (imza günü)', 'Lease renewal (signing day)') : L('Yeni kontrat (imza günü)', 'New lease (signing day)')]];
  if (leaseEnd(c) !== '9999-12-31') opts.push(['end', L('Kontrat bitişi', 'Lease end') + ' · ' + fmtDate(leaseEnd(c))]);
  (c.rents || []).slice(1).forEach(r => opts.push(['r:' + r.date, L('Kira artışı', 'Rent increase') + ' · ' + fmtDate(r.date)]));
  const v = await choiceBox('📅 ' + L('Takvime ne eklensin?', 'What to add to the calendar?'), opts);
  if (!v) return;
  calendarDialog(v === 'sign' ? leaseSignEvent(p, c) : v === 'end' ? leaseEndEvent(p, c) : leaseRaiseEvent(p, c, c.rents.find(r => r.date === v.slice(2))));
}
/** Geçmiş kiraları onayla: sözleşmenin vadesi gelmiş ayları kutucuklu */
function leaseBulkRents(p, c) {
  if (!c) return;
  const items = leaseOccurrences(p, c, todayISO(p)),
    off = new Set();
  openModal(
    `<h3>${L('Geçmiş kiraları onayla', 'Confirm past rents')}</h3><div class="mlform"><p class="small muted">${fmtDate(c.from)} – ${leaseEnd(c) === '9999-12-31' ? '…' : fmtDate(leaseEnd(c))} · ${L('İşaretli aylar kendi vade tarihi ve o günün kuruyla "yattı" olarak kaydedilir. "Kayıtlı" yazan aylar zaten girilmiş; atlanır. Vadesi gelmemiş aylar listede yoktur.', 'Ticked months are recorded as received on their due dates. "Recorded" months already exist and are skipped. Months not due yet are not listed.')}</p>
    ${items.length ? pastListHTML(items, off) : `<div class="empty">${L('Vadesi gelmiş ay yok.', 'No months are due yet.')}</div>`}<div class="mlpreview" id="lbInfo"></div>
    <div class="row formfoot">${mb('exit', 'Vazgeç|Cancel') + mb('lbOk', 'Onayla|Confirm', 'primary')}</div></div>`,
    root => {
      const picked = () => items.filter(x => !x.taken && !off.has(x.key)),
        info = () => ($('#lbInfo', root).innerHTML = ms('Kaydedilecek kira|Rents to record', picked().length + ' · ' + fmtMoney(Money.sum(picked(), x => x.amount), p.currency)));
      bindPastList(root, off, info);
      info();
      mc('exit', closeModal);
      mc('lbOk', async () => {
        const list = picked();
        if (!list.length) throw Error(L('İşaretli ay yok.', 'No months ticked.'));
        ml('lbOk').textContent = L('Kaydediliyor…', 'Saving…');
        const z = await saveOccurrences(list);
        closeModal();
        toast(L(`${z.n} kira kaydedildi`, `${z.n} rents recorded`) + (z.noRate ? L(` · ${z.noRate} kaydın kuru arka planda tamamlanacak`, ` · ${z.noRate} rates will be filled in`) : ''), 4000);
        render();
      });
    },
  );
}

/* ---------- Sözleşme formu (tam sayfa) ---------- */
function openLeaseForm(p, { id = '', renewOf = '' }) {
  S.propOpen = p.id;
  S.leaseForm = { key: uid(), pid: p.id, id, renewOf };
  S.leaseDirty = false;
  openSub('leaseform');
}
/** Kaydedilmemiş form varken ayrılma sorusu; true = ayrılabilir */
function leaveLeaseForm() {
  if (S.view !== 'leaseform' || !S.leaseDirty) return true;
  if (!window.confirm(L('Kaydedilmemiş değişiklikler silinsin mi?', 'Discard unsaved changes?'))) return false;
  S.leaseDirty = false;
  return true;
}
function leaseFormView() {
  const F = S.leaseForm,
    p = propById(S.propOpen);
  if (!p || !F || F.pid !== p.id) {
    S.view = 'lease';
    return leaseView();
  }
  // Arka plandaki eşitleme ekranı yenilese bile yazılanlar kaybolmasın
  if ($('#leasePage')?.dataset.key === F.key) return;
  const d = leaseData(p),
    old = F.id ? d.leases.find(c => c.id === F.id) : null,
    src = F.renewOf ? d.leases.find(c => c.id === F.renewOf) : null,
    list = leasesOf(p),
    lastEnd = list.map(leaseEnd).filter(e => e !== '9999-12-31').sort().at(-1),
    from0 = old ? old.from : src && leaseEnd(src) !== '9999-12-31' ? addDays(leaseEnd(src), 1) : lastEnd ? addDays(lastEnd, 1) : todayISO(p),
    to0 = old ? old.to || '' : yearEnd(from0),
    tenant0 = old?.tenantId || src?.tenantId || '',
    rent0 = old?.rents?.[0]?.amount ?? '',
    day0 = old?.day || src?.day || +from0.slice(8, 10),
    signTZ = validTZ(old?.signedTZ) ? old.signedTZ : propTZ(p),
    signAt = old?.signedAt ? new Date(old.signedAt) : null,
    newId = old?.id || uid(),
    // Yalnız bu sözleşmeyle girilmiş tek depozito satırı buradan düzenlenir; birden fazlaysa Depozito ekranından
    ownDep = old ? leaseDeposit(p, old).rows.filter(x => x.kind === 'received') : [],
    depRow = ownDep.length === 1 && ownDep[0].kind === 'received' ? ownDep[0] : null,
    depMany = ownDep.length > 1 || (ownDep.length === 1 && !depRow);
  let toAuto = !old,
    dayAuto = !old && !src,
    depAuto = !depRow;
  $('#view').innerHTML =
    sectionHead(p, old ? L('Sözleşmeyi düzenle', 'Edit lease') : src ? L('Sözleşmeyi yenile', 'Renew lease') : L('Yeni sözleşme', 'New lease')) +
    `<div id="leasePage" class="card mlform lease-page" data-key="${F.key}">
    ${field('tenantId', 'Kiracı|Tenant', tenant0, Object.fromEntries([...d.tenants.map(t => [t.id, t.name]), ['', L('+ Yeni kiracı', '+ New tenant')]]))}
    <div id="tnNew">${field('tenantName', 'Kiracının adı|Tenant name', '', 'text')}<div id="tnExtra"></div><button class="btn small" id="tnAdd" type="button">+ ${L('Kiracı ekle', 'Add tenant')}</button></div>
    <div class="fields2">${field('from', 'Başlangıç|Start', from0, 'date') + field('to', 'Bitiş (son gün dahil)|End (last day included)', to0, 'date')}</div>
    <div class="span-note" id="spanNote"></div>
    <div class="fields2">${field('rent', `Aylık kira (${CURS[p.currency].label})|Monthly rent (${CURS[p.currency].label})`, String(rent0).replace('.', I18N.lang === 'en' ? '.' : ',')) + field('day', 'Ödeme günü (ayın kaçı)|Due day of month', day0, 'int')}</div>
    ${old?.rents?.length > 1 ? `<p class="small muted">${L('Bu sözleşmede sonradan değişen kira var', 'This lease has later rent changes')}: ${old.rents.slice(1).map(r => `${fmtDate(r.date)} → ${fmtMoney(r.amount, p.currency)}`).join(' · ')}</p>` : ''}
    <p class="small" id="depCarry" hidden></p>
    ${depMany ? `<p class="small muted">${L('Bu sözleşmenin depozito hareketleri Depozito ekranından düzenlenir.', 'Deposit movements are edited on the Deposit screen.')}</p>` : `<div class="fields2">${field('dep', `Depozito (${CURS[p.currency].label})|Deposit (${CURS[p.currency].label})`, depRow ? String(depRow.amount).replace('.', I18N.lang === 'en' ? '.' : ',') : '') + field('depDate', 'Depozito tarihi|Deposit date', depRow?.date || from0, 'date')}</div>`}
    <div class="fields2">${field('signedDate', 'İmza tarihi · isteğe bağlı|Signed on · optional', signAt ? zoneDate(signTZ, signAt) : '', 'date')}<label class="fld"><span>${L('İmza saati', 'Time')}</span><input id="ml_signedTime" class="inp" type="time" value="${signAt && old.signedTimeKnown !== false ? zoneTime(signTZ, signAt) : ''}"></label></div>
    <label class="fld"><span>${L('Kontrat dosyası · isteğe bağlı', 'Lease file · optional')}</span><input id="leaseDocs" class="inp" type="file" multiple accept="image/*,application/pdf,.heic"></label>
    <section class="formgroup" id="pastBox" hidden></section>
    <div class="mlpreview" id="leaseSum"></div>
    <div class="row formfoot">${old ? mb('del', 'Sil|Delete', 'danger') : ''}${mb('exit', 'Vazgeç|Cancel')}${mb('ok', 'Kaydet|Save', 'primary')}</div></div>`;
  const root = $('#leasePage'),
    past = pastPicker($('#pastBox', root), { income: true, initial: old ? 'later' : '' });
  const num = k => parseAmount(ml(k)?.value || '');
  /** Formdaki haliyle sözleşme (doğrulama yapmadan) */
  const draft = () => {
    const from = mv('from'),
      rent = num('rent'),
      day = parseInt(mv('day'), 10);
    return {
      ...(old || { id: newId, recId: 'lease-' + newId, reason: '', ended: '', endNote: '' }),
      tenantId: mv('tenantId'),
      from,
      to: mv('to'),
      day: day >= 1 && day <= 31 ? day : +from.slice(8, 10) || 1,
      track: from,
      auto: true,
      rents: [{ ...(old?.rents?.[0] || {}), date: from, amount: rent }, ...(old?.rents || []).slice(1).filter(r => r.date > from)],
    };
  };
  const valid = c => isoOK(c.from) && (!c.to || (isoOK(c.to) && c.to >= c.from));
  const refresh = () => {
    const c = draft(),
      note = $('#spanNote', root),
      ok = valid(c);
    let h = '';
    if (!isoOK(c.from)) h = `<span class="late">${L('Başlangıç tarihini seç.', 'Pick the start date.')}</span>`;
    else if (c.to && !ok) h = `<span class="late">⚠️ ${L('Bitiş, başlangıçtan önce olamaz.', 'End cannot be before the start.')}</span>`;
    else if (!c.to) h = `<span>${L('Bitiş yok: feshedene kadar sürer.', 'No end date: runs until terminated.')}</span>`;
    else {
      const s = leaseSpanText(c.from, c.to);
      h = `<span class="${s.ok ? 'pos' : 'late'}">${s.ok ? '' : '⚠️ '}${s.text}</span>${s.ok ? '' : ` <button type="button" class="btn small" id="toYear">${L('1 yıla tamamla', 'Make it 1 year')}</button>`}`;
    }
    if (ok) {
      const before = list.filter(x => x.id !== c.id && x.from < c.from).at(-1);
      if (before) {
        const gap = daysBetween(leaseEnd(before) === '9999-12-31' ? addDays(c.from, -1) : leaseEnd(before), c.from) - 1;
        h += `<span class="small muted">${L('Önceki sözleşme', 'Previous lease')}: ${leaseEnd(before) === '9999-12-31' ? L('bitiş yok', 'no end date') : fmtDate(leaseEnd(before))} · ${gap > 0 ? L(`arada ${gap} gün boşluk var`, `${gap} days gap`) : gap < 0 ? `<b class="late">${L(`${-gap} gün çakışıyor`, `${-gap} days overlap`)}</b>` : L('hemen ardından başlıyor ✓', 'starts right after ✓')}</span>`;
      }
      const bought = acqOf(p).date;
      if (bought && c.from < bought) h += `<span class="small late">⚠️ ${L(`Alış tarihinden (${fmtDate(bought)}) önce başlıyor`, `Starts before the purchase date (${fmtDate(bought)})`)}</span>`;
    }
    if (note._h !== h) note.innerHTML = note._h = h;
    $('#toYear', root) &&
      ($('#toYear', root).onclick = () => {
        ml('to').value = yearEnd(mv('from'));
        S.leaseDirty = true;
        refresh();
      });
    // Depozito devri
    const t = d.tenants.find(x => x.id === mv('tenantId')),
      held = t ? (old && old.tenantId === t.id ? leaseDeposit(p, old).carried : Money.sum(t.deposits || [], depSigned)) : 0,
      carry = $('#depCarry', root);
    carry.hidden = !(held > 0.004);
    carry.textContent = held > 0.004 ? L(`Depozito: önceki kontrattan ${fmtMoney(held, p.currency)} devrediyor.`, `Deposit: ${fmtMoney(held, p.currency)} carries over from the previous lease.`) : '';
    const lab = ml('dep')?.closest('label').querySelector('span');
    if (lab) lab.textContent = held > 0.004 ? L(`Ek depozito (${CURS[p.currency].label}) · varsa`, `Extra deposit (${CURS[p.currency].label}) · if any`) : L(`Depozito (${CURS[p.currency].label})`, `Deposit (${CURS[p.currency].label})`);
    // Geçmiş aylar + özet
    const good = ok && c.rents[0].amount > 0;
    past.refresh(good ? leaseOccurrences(p, c, todayISO(p)) : []);
    const all = good && c.to ? leaseOccurrences(p, c) : [];
    $('#leaseSum', root).innerHTML = good
      ? `<strong>${longDate(c.from)} – ${c.to ? longDate(c.to) : '…'}</strong><br>${c.to ? `${all.length} ${L('ay', 'months')} × ${fmtMoney(c.rents[0].amount, p.currency)}${c.rents.length > 1 ? '…' : ''} = <strong>${fmtMoney(Money.sum(all, x => x.amount), p.currency)}</strong> · ` : `${fmtMoney(c.rents[0].amount, p.currency)} / ${L('ay', 'month')} · `}${L(`her ayın ${c.day}'i`, `due on day ${c.day}`)}`
      : `<span class="muted">${L('Tarih ve kirayı girince özet burada görünür.', 'Enter dates and rent to see the summary.')}</span>`;
  };
  const showTenant = () => ($('#tnNew', root).hidden = !!mv('tenantId'));
  $('#tnAdd', root).onclick = () => {
    const lab = document.createElement('label');
    lab.className = 'fld';
    const n = $$('.tn-extra', root).length + 2;
    lab.innerHTML = `<span>${L(`${n}. kiracının adı`, `Tenant ${n} name`)}</span><div class="row nowrap"><input class="inp tn-extra" type="text" autocomplete="off"><button class="btn small" type="button" aria-label="${L('Kaldır', 'Remove')}">×</button></div>`;
    $('#tnExtra', root).append(lab);
    $('button', lab).onclick = () => lab.remove();
    $('input', lab).focus();
  };
  const changed = e => {
    if (e.target.name === 'past' || e.target.dataset.past) return void (S.leaseDirty = true);
    S.leaseDirty = true;
    const id = e.target.id;
    if (id === 'ml_to') toAuto = false;
    if (id === 'ml_day') dayAuto = false;
    if (id === 'ml_depDate') depAuto = false;
    if (id === 'ml_tenantId') showTenant();
    if (id === 'ml_from' && isoOK(mv('from'))) {
      if (toAuto) ml('to').value = yearEnd(mv('from'));
      if (dayAuto) ml('day').value = +mv('from').slice(8, 10);
      if (depAuto && ml('depDate')) ml('depDate').value = mv('from');
    }
    refresh();
  };
  root.addEventListener('input', changed);
  root.addEventListener('change', changed);
  showTenant();
  refresh();
  const leave = () => {
    S.leaseDirty = false;
    subBack();
  };
  $('#subBack').onclick = () => leaveLeaseForm() && subBack();
  mc('exit', () => leaveLeaseForm() && subBack());
  old && mc('del', () => leaseDelete(p, old));
  mc('ok', async () => {
    const btn = ml('ok'),
      c = draft(),
      fail = (tr, en) => {
        throw Error(L(tr, en));
      };
    const name = mv('tenantName').trim().replace(/\s+/g, ' ');
    if (!c.tenantId && !name) fail('Kiracının adını yaz.', 'Enter the tenant name.');
    if (!isoOK(c.from)) fail('Başlangıç tarihini seç.', 'Pick the start date.');
    if (!valid(c)) fail('Bitiş tarihi başlangıçtan önce olamaz.', 'End date cannot be before the start.');
    if (!(c.rents[0].amount > 0) || !Number.isFinite(c.rents[0].amount)) fail('Aylık kirayı yaz.', 'Enter the monthly rent.');
    const dayRaw = Number(mv('day') || c.from.slice(8, 10));
    if (!Number.isInteger(dayRaw) || dayRaw < 1 || dayRaw > 31) fail('Ödeme günü 1 ile 31 arasında olmalı.', 'Due day must be 1–31.');
    if (c.ended && c.ended < c.from) fail('Fesih tarihi başlangıçtan önce kalıyor.', 'The termination date is before the start.');
    c.rents = c.rents.filter(r => r.date <= leaseEnd(c));
    const sd = mv('signedDate'),
      st = $('#ml_signedTime').value;
    if (sd && !isoOK(sd)) fail('İmza tarihini kontrol et.', 'Check the signing date.');
    Object.assign(c, sd ? { signedAt: zonedToDate(sd, st || '12:00', signTZ).toISOString(), signedTZ: signTZ, signedTimeKnown: !!st } : { signedAt: '', signedTZ: '' });
    const depAmt = ml('dep') ? num('dep') : null,
      depDate = ml('depDate') ? mv('depDate') : '';
    if (depAmt !== null && !(depAmt >= 0)) fail('Depozito tutarını kontrol et.', 'Check the deposit.');
    if (depAmt > 0 && !isoOK(depDate)) fail('Depozito tarihini seç.', 'Pick the deposit date.');
    const files = [];
    for (const f of $('#leaseDocs', root).files || []) {
      await checkedDocument(f);
      files.push(f);
    }
    const picked = past.picked();
    if (picked === null) {
      $('#pastBox', root).scrollIntoView({ block: 'center' });
      fail('Geçmiş ayların kirası yattı mı? Birini seç.', 'Choose what to do with the past months.');
    }
    const fresh = propById(p.id),
      ds = leaseData(fresh);
    // Vergi kilidi
    if (old && fresh.taxLocks?.some(x => x.start <= leaseEnd(old) && x.end >= old.from) && ['from', 'to', 'day', 'tenantId'].some(k => c[k] !== old[k]))
      fail('Sözleşme kilitli bir vergi dönemine denk geliyor. Önce kilidi aç.', 'Lease overlaps a locked tax period. Unlock it first.');
    // Çakışan sözleşme: önce başlayan ve hâlâ süren, yenisinden bir gün önce biter
    const clash = ds.leases.filter(x => x.id !== c.id && x.from && x.from <= leaseEnd(c) && leaseEnd(x) >= c.from),
      later = clash.find(x => x.from >= c.from);
    if (later) fail(`Bu tarihlerde başlayan başka sözleşme var (${fmtDate(later.from)}). Tarihleri kontrol et.`, `Another lease starts within these dates (${fmtDate(later.from)}).`);
    if (
      clash.length &&
      !window.confirm(
        L(
          `Önceki sözleşme (${clash.map(x => ds.tenants.find(t => t.id === x.tenantId)?.name || '—').join(', ')}) ${fmtDate(leaseEnd(clash[0])).replace('31.12.9999', '…')} tarihine kadar görünüyor. Bitişi ${fmtDate(addDays(c.from, -1))} yapılsın mı?`,
          `The previous lease overlaps. End it on ${fmtDate(addDays(c.from, -1))}?`,
        ),
      )
    )
      return;
    const closing = clash.map(x => (x.ended ? { ...x, ended: addDays(c.from, -1) } : { ...x, to: addDays(c.from, -1) }));
    // Elle açılmış kira tekrarı aynı döneme denk geliyorsa sözleşme onun yerini alır (tek giriş)
    const manual = D.recurring.filter(r => !r.leaseId && r.propertyId === p.id && r.type === 'in' && r.category === 'Kira' && r.active !== false && (!r.end || r.end >= c.from.slice(0, 7)) && (!r.start || r.start <= leaseEnd(c).slice(0, 7)));
    if (manual.length && !window.confirm(L('Tekrarlayan\'da elle açılmış kira var. Bundan sonra kira sözleşmeden gelsin, elle açılan dursun mu? (Eski kayıtlar kalır)', 'A manual rent recurrence exists. Should the lease replace it? (Past entries stay)'))) return;
    // Bağlı kayıtlar
    const changes = [],
      now = Date.now();
    if (old) {
      const z = leaseCascade(fresh, old, c);
      changes.push(...z.pending);
      if (z.outside.length) {
        if (!window.confirm(L(`${z.outside.length} kira kaydı yeni tarihlerin dışında kalıyor. Silinsin mi?`, `${z.outside.length} rent entries fall outside the new dates. Delete them?`))) return;
        changes.push(...z.outside.map(t => ({ ...t, deleted: true, updatedAt: now })));
      }
      const fix = new Map();
      if (z.amount.length && window.confirm(L(`Kayıtlı ${z.amount.length} kiranın tutarı da ${fmtMoney(old.rents[0].amount, p.currency)} → ${fmtMoney(c.rents[0].amount, p.currency)} düzeltilsin mi?`, `Also correct ${z.amount.length} recorded rents to ${fmtMoney(c.rents[0].amount, p.currency)}?`)))
        for (const [t, a] of z.amount) fix.set(t.id, { ...t, amount: a });
      if (z.dates.length && window.confirm(L(`Kayıtlı ${z.dates.length} kiranın günü de ayın ${c.day}'ine alınsın mı? (Kurları o güne göre yenilenir)`, `Also move ${z.dates.length} recorded rents to day ${c.day}? (Rates are refreshed)`)))
        for (const [t, date] of z.dates) fix.set(t.id, { ...(fix.get(t.id) || t), date, rate: null, rateEst: false, rateManual: false, rateSource: '', rateDate: '', fx: undefined });
      for (const t of fix.values()) changes.push({ ...t, editedBy: who(), updatedAt: now });
    }
    for (const x of closing) changes.push(...leaseCascade(fresh, ds.leases.find(y => y.id === x.id), x).pending);
    // Kiracı + depozito
    const extra = $$('.tn-extra', root).map(x => x.value.trim().replace(/\s+/g, ' ')).filter(Boolean);
    let tenants = ds.tenants;
    if (!c.tenantId) {
      c.tenantId = uid();
      const people = [{ id: c.tenantId, name, fields: [] }, ...extra.map(n => ({ id: uid(), name: n, fields: [] }))];
      tenants = [...tenants, { id: c.tenantId, name: joinTenantNames(people), fields: [], deposits: [], ...(extra.length ? { people } : {}) }];
    }
    if (ml('dep'))
      tenants = tenants.map(t => {
        if (t.id !== c.tenantId && !(depRow && t.deposits?.some(x => x.id === depRow.id))) return t;
        const rest = (t.deposits || []).filter(x => x.id !== depRow?.id);
        if (t.id !== c.tenantId || !(depAmt > 0)) return { ...t, deposits: rest };
        const { _l, planned, ...base } = depRow || { id: uid(), kind: 'received', type: 'security', note: '' },
          row = { ...base, date: depDate, amount: Money.round(depAmt), leaseId: c.id, ...((planned && depDate >= todayISO(p)) || depDate > todayISO(p) ? { planned: true } : {}) };
        depositBalances([...rest, row]);
        return { ...t, deposits: [...rest, row] };
      });
    btn.textContent = L('Kaydediliyor…', 'Saving…');
    try {
      const leases = [...ds.leases.filter(x => x.id !== c.id).map(x => closing.find(y => y.id === x.id) || x), c];
      await propertyCommit({ ...fresh, tenants, leases }, changes);
      for (const r of manual) {
        const stop = addMonthsISO(c.from.slice(0, 7) + '-01', -1).slice(0, 7);
        const { lease, ...rec } = r;
        await save('recurring', !r.start || r.start > stop ? { ...rec, active: false } : { ...rec, end: stop });
      }
      let z = { n: 0, noRate: 0 };
      if (picked.length) {
        const now2 = leaseData(propById(p.id)).leases.find(x => x.id === c.id),
          keys = new Set(picked.map(x => x.key));
        z = await saveOccurrences(leaseOccurrences(propById(p.id), now2, todayISO(p)).filter(x => keys.has(x.key)));
      }
      const tenant = leaseData(propById(p.id)).tenants.find(x => x.id === c.tenantId);
      for (const f of files) await addTenantDocument(propById(p.id), tenant, f, 'contract', c.from);
      if (changes.some(t => !t.deleted && !t.rate)) fillMissingRates().then(n => n && S.view !== 'leaseform' && render()).catch(console.warn);
      toast(L('Sözleşme kaydedildi', 'Lease saved') + (z.n ? L(` · ${z.n} kira işlendi`, ` · ${z.n} rents recorded`) : '') + (z.noRate ? L(` · ${z.noRate} kur arka planda tamamlanacak`, ` · ${z.noRate} rates pending`) : ''), 4500);
      leave();
    } finally {
      btn.textContent = L('Kaydet', 'Save');
    }
  });
}
/** Sözleşme değişince bağlı kiralar: bekleyenler kendiliğinden; onaylılar için ne değişmeli listesi */
function leaseCascade(p, old, next) {
  const pending = [],
    outside = [],
    amount = [],
    dates = [],
    rule = leaseRule(p, next),
    before = leaseRule(p, old),
    now = Date.now();
  for (const t of D.tx.filter(t => t.propertyId === p.id && t.recurringId === old.recId && t.recurPeriod)) {
    const o = recurrenceAt({ ...rule, skips: [] }, t.recurPeriod),
      b = recurrenceAt({ ...before, skips: [] }, t.recurPeriod);
    if (t.pending) {
      if (!o) pending.push({ ...t, deleted: true, updatedAt: now });
      else if (t.amount !== o.r.amount || t.date !== o.date)
        pending.push({ ...t, amount: o.r.amount, date: o.date, rate: null, rateSource: '', rateDate: '', updatedAt: now });
      continue;
    }
    if (isPeriodLocked(p.id, t.date)) continue;
    if (!o) {
      outside.push(t);
      continue;
    }
    if (b && t.amount === b.r.amount && t.amount !== o.r.amount) amount.push([t, o.r.amount]);
    if (b && t.date === b.date && t.date !== o.date && o.date <= todayISO(p)) dates.push([t, o.date]);
  }
  return { pending, outside, amount, dates };
}
async function leaseDelete(p, c) {
  const fresh = propById(p.id),
    d = leaseData(fresh),
    rows = rentRows(fresh, c),
    paid = rows.filter(t => !t.pending),
    docs = D.docs.filter(x => x.propertyId === p.id && x.tenantId === c.tenantId).length;
  const span = `${fmtDate(c.from)} – ${leaseEnd(c) === '9999-12-31' ? '…' : fmtDate(leaseEnd(c))}`;
  const v = await choiceBox(
    L('Sözleşme silinsin mi?', 'Delete lease?') + ' ' + span,
    paid.length
      ? [
          ['all', L(`Sözleşmeyi ve ${paid.length} kira kaydını sil`, `Delete lease and ${paid.length} rent entries`), 'danger'],
          ['only', L('Yalnız sözleşmeyi sil, kiralar kalsın', 'Delete only the lease, keep rents')],
        ]
      : [['only', L('Sözleşmeyi sil', 'Delete lease'), 'danger']],
    L(`Kiracı bilgileri, depozito${docs ? ` ve ${docs} belge` : ''} Kiracı bilgileri sayfasında kalır.`, 'Tenant details, deposit and documents stay on the Tenants page.'),
  );
  if (!v) return;
  const now = Date.now(),
    changes = rows
      .filter(t => t.pending || v === 'all')
      .map(t => ({ ...t, deleted: true, updatedAt: now }))
      .concat(v === 'only' ? paid.filter(t => !isPeriodLocked(p.id, t.date)).map(t => ({ ...t, recurringId: null, updatedAt: now })) : []);
  await propertyCommit({ ...fresh, tenants: d.tenants, leases: d.leases.filter(x => x.id !== c.id) }, changes);
  await purgeOrphanDocs();
  toast(L('Sözleşme silindi', 'Lease deleted'));
  S.leaseDirty = false;
  if (S.view === 'leaseform') subBack();
  else render();
}

/* ---------- Fesih ---------- */
function leaseTerminate(p, c) {
  if (!c) return;
  const today = todayISO(p),
    date0 = c.ended || [today, leaseEnd(c)].sort()[0];
  openModal(
    `<h3>${L('Sözleşmeyi feshet', 'Terminate lease')}</h3><div class="mlform"><div class="fields2">${field('tDate', 'Son gün|Last day', date0 < c.from ? c.from : date0, 'date') + field('tBy', 'Kim feshetti|Terminated by', c.endedBy || 'tenant', TERMINATED_BY)}</div>
    ${field('tNote', 'Neden · isteğe bağlı|Reason · optional', c.endNote || '', 'text')}
    <div class="fields2">${field('tLast', 'Son ayın kirası|Last month’s rent', c.lastRent === 0 ? 'none' : c.lastRent > 0 ? 'part' : 'full', { full: 'Tam|Full', part: 'Kısmi|Partial', none: 'Alınmadı|Not received' }) + field('tAmt', `Alınan tutar (${CURS[p.currency].label})|Amount received (${CURS[p.currency].label})`, c.lastRent > 0 ? c.lastRent : '')}</div>
    <div class="mlpreview" id="tInfo"></div>
    <div class="row formfoot">${c.ended ? mb('tUndo', 'Feshi kaldır|Undo') : ''}${mb('exit', 'Vazgeç|Cancel')}${mb('tOk', 'Feshet|Terminate', 'danger')}</div></div>`,
    root => {
      const next = () => ({
        ...c,
        ended: mv('tDate'),
        reason: 'terminated',
        endedBy: mv('tBy'),
        endNote: mv('tNote').trim(),
        lastRent: mv('tLast') === 'full' ? undefined : mv('tLast') === 'none' ? 0 : parseAmount(mv('tAmt')),
      });
      const draw = () => {
        const n = next();
        ml('tAmt').closest('label').hidden = mv('tLast') !== 'part';
        if (!isoOK(n.ended) || n.ended < c.from) return ($('#tInfo', root).textContent = L('Tarihi kontrol et.', 'Check the date.'));
        const z = leaseCascade(p, c, n),
          dep = leaseDeposit(p, c).total,
          gone = leaseOccurrences(p, { ...c, ended: '' }).filter(x => x.dueDate > n.ended && !x.taken).length;
        $('#tInfo', root).innerHTML =
          ms('Son kira ayı|Last rent month', monthLabel(leaseLastPeriod(n))) +
          (gone ? ms('Beklenmeyecek ay|Months no longer expected', String(gone)) : '') +
          (z.outside.length ? ms('Fesihten sonraki kayıtlı kira|Recorded rents after termination', String(z.outside.length)) : '') +
          (dep > 0.004 ? `<p class="small late">⚠️ ${L(`${fmtMoney(dep, p.currency)} depozito bizde. İade için hatırlatma eklenecek.`, `Deposit of ${fmtMoney(dep, p.currency)} is held. A reminder will be added.`)}</p>` : '');
      };
      $('.mlform', root).addEventListener('input', draw);
      $('.mlform', root).addEventListener('change', draw);
      draw();
      mc('exit', closeModal);
      const commit = async n => {
        const fresh = propById(p.id),
          d = leaseData(fresh),
          z = leaseCascade(fresh, c, n),
          now = Date.now(),
          changes = [...z.pending];
        if (z.outside.length) {
          if (!window.confirm(L(`Fesihten sonraki ${z.outside.length} kira kaydı silinsin mi?`, `Delete ${z.outside.length} rents after termination?`))) return false;
          changes.push(...z.outside.map(t => ({ ...t, deleted: true, updatedAt: now })));
        }
        for (const [t, a] of z.amount) changes.push({ ...t, amount: a, updatedAt: now });
        await propertyCommit({ ...fresh, tenants: d.tenants, leases: d.leases.map(x => (x.id === c.id ? n : x)) }, changes);
        return true;
      };
      const remId = ('deprem_' + c.id).slice(0, 128);
      mc('tOk', async () => {
        const n = next();
        if (!isoOK(n.ended) || n.ended < c.from) throw Error(L('Fesih tarihini kontrol et.', 'Check the date.'));
        if (c.to && n.ended > c.to) throw Error(L('Fesih tarihi sözleşme bitişinden sonra olamaz.', 'Termination cannot be after the lease end.'));
        if (mv('tLast') === 'part' && !(n.lastRent > 0)) throw Error(L('Alınan tutarı yaz.', 'Enter the amount received.'));
        const next1 = leasesOf(p).find(x => x.id !== c.id && x.from > c.from && x.from <= n.ended);
        if (next1) throw Error(L('Bu tarihten önce başka sözleşme başlıyor.', 'Another lease starts before this date.'));
        const dep = leaseDeposit(p, c).total;
        if (!(await commit(n))) return;
        if (dep > 0.004)
          await save('reminders', { id: remId, title: L('Depozito iadesi', 'Return deposit'), propertyId: p.id, date: n.ended < todayISO(p) ? todayISO(p) : n.ended, repeat: 'none', offsets: [0], active: true });
        closeModal();
        toast(L('Sözleşme feshedildi', 'Lease terminated'));
        render();
      });
      c.ended &&
        mc('tUndo', async () => {
          if (!(await commit({ ...c, ended: '', reason: '', endedBy: '', endNote: '', lastRent: undefined }))) return;
          const r = D.reminders.find(x => x.id === remId);
          if (r) await softDelete('reminders', { ...r });
          closeModal();
          toast(L('Fesih kaldırıldı', 'Termination undone'));
          render();
        });
    },
  );
}

/* ---------- Kiracı bilgileri sayfası ---------- */
function tenantsView() {
  const p = propById(S.propOpen);
  if (!p || !isRental(p)) return subBack();
  const { tenants } = leaseData(p),
    leases = leasesOf(p),
    lastOf = t => leases.filter(c => c.tenantId === t.id).map(c => c.from).at(-1) || '',
    docsOf = t => D.docs.filter(d => d.propertyId === p.id && d.tenantId === t.id).length;
  $('#view').innerHTML =
    sectionHead(p, L('Kiracı bilgileri', 'Tenants')) +
    (tenants.length
      ? [...tenants]
          .sort((a, b) => lastOf(b).localeCompare(lastOf(a)))
          .map(t => {
            const mine = leases.filter(c => c.tenantId === t.id),
              held = Money.sum(t.deposits || [], depSigned),
              live = mine.some(c => leaseState(p, c) === 'active'),
              n = docsOf(t);
            return `<div class="card tenant-card"><div class="spread"><strong>${esc(t.name)}</strong><span class="tag ${live ? 'in' : ''}">${live ? L('oturuyor', 'living here') : mine.length ? L('eski kiracı', 'former') : L('sözleşmesi yok', 'no lease')}</span></div>
            ${mine.length ? `<p class="small muted">${fmtDate(mine[0].from)} – ${leaseEnd(mine.at(-1)) === '9999-12-31' ? '…' : fmtDate(leaseEnd(mine.at(-1)))} · ${mine.length} ${L('sözleşme', mine.length > 1 ? 'leases' : 'lease')}</p>` : ''}
            ${tenantPeople(t)
              .map(x => {
                const f = (x.fields || []).filter(y => y.value);
                return f.length || tenantPeople(t).length > 1 ? `<div class="small tenant-person"><b>${esc(x.name)}</b>${f.map(y => `<div class="spread"><span class="muted">${esc(y.name)}</span><span>${esc(y.value)}</span></div>`).join('')}</div>` : '';
              })
              .join('')}
            ${t.note ? `<p class="small tenant-note">${esc(t.note)}</p>` : ''}
            ${(t.deposits || []).length ? ms('Depozito (bizde)|Deposit held', fmtMoney(held, p.currency)) : ''}
            <div class="lease-actions"><button class="btn small" data-tenant="${esc(t.id)}">${L('Düzenle', 'Edit')}</button><button class="btn small" data-tdocs="${esc(t.id)}">${L('Belgeler', 'Documents')}${n ? ' · ' + n : ''}</button><button class="btn small" data-deposit="${esc(t.id)}">${L('Depozito', 'Deposit')}</button>${!mine.length ? `<button class="btn small danger" data-tenantdel="${esc(t.id)}">${L('Sil', 'Delete')}</button>` : ''}</div></div>`;
          })
          .join('')
      : `<div class="card empty">${L('Kiracı, sözleşme eklerken girilir.', 'Tenants are added with a lease.')}<br><button class="btn primary" id="tnLease" style="margin-top:10px">+ ${L('Sözleşme', 'Lease')}</button></div>`);
  const ten = id => leaseData(propById(p.id)).tenants.find(t => t.id === id);
  $('#subBack').onclick = subBack;
  $('#tnLease') && ($('#tnLease').onclick = () => openLeaseForm(p, {}));
  $$('[data-tenant]').forEach(b => (b.onclick = () => tenantForm(p, ten(b.dataset.tenant))));
  $$('[data-tdocs]').forEach(b => (b.onclick = () => tenantDocuments(p, ten(b.dataset.tdocs))));
  $$('[data-deposit]').forEach(b => (b.onclick = () => tenantDeposits(p, ten(b.dataset.deposit))));
  $$('[data-tenantdel]').forEach(
    b =>
      (b.onclick = async () => {
        const t = ten(b.dataset.tenantdel),
          n = docsOf(t);
        if (!(await confirmBox(L(`${t.name} silinsin mi?${n ? ` ${n} belgesi pCloud'dan da silinir.` : ''}${t.deposits?.length ? ' Depozito hareketleri de silinir.' : ''}`, `Delete ${t.name}?${n ? ` ${n} documents are deleted from pCloud too.` : ''}`)))) return;
        for (const d of D.docs.filter(d => d.propertyId === p.id && d.tenantId === t.id)) await deleteDoc(d.id);
        const fresh = propById(p.id),
          ld = leaseData(fresh);
        await save('props', { ...fresh, leases: ld.leases, tenants: ld.tenants.filter(x => x.id !== t.id) });
        render();
      }),
  );
}
