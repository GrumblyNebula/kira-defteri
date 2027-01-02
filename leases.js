/* Sözleşmeler (v0.4.0)
   Bir sözleşme = bir dönem = bir kira. Kira tek yerden (buradan) girilir; Tekrarlayan, bekleyenler, anımsatıcı,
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
const rentLabel = k => L(`${AYLAR[+k.slice(5, 7) - 1]} ${k.slice(0, 4)} kirası`, `${AYLAR[+k.slice(5, 7) - 1]} ${k.slice(0, 4)} rent`);
/** Kayıt bir kontrat kirasıysa ait olduğu ay, değilse '' */
const rentMonthOf = t =>
  t.recurPeriod && t.category === 'Kira' && t.type === 'in' && (!t.recurringId || D.recurring.some(r => r.id === t.recurringId && r.leaseId)) ? t.recurPeriod : '';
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
/** Sözleşmenin bütün kira ayları: {key, dueDate, amount, taken, r, p} (r kaydedilmeye hazır). until: vadesi bu güne kadar olanlar */
function leaseOccurrences(p, c, until = '') {
  if (!isoOK(c.from)) return [];
  const rule = leaseRule(p, c),
    last = addMonthKey([leaseEnd(c), addDays(todayISO(p), 366 * 3)].sort()[0].slice(0, 7), 1);
  return monthKeys(leaseFirstKey(c), last).flatMap(k => {
    const x = rentPeriod(c, k);
    if (!x || (until && x.due > until) || rule.skips.includes(k)) return [];
    const taken = occTaken(rule, k);
    if ((x.stub || !(x.amount > 0)) && !taken) return [];
    return [{ key: k, dueDate: x.due, amount: x.amount, r: { ...rule, amount: x.amount }, p, taken }];
  });
}
const rentRows = (p, c) => D.tx.filter(t => t.propertyId === p.id && t.recurringId === c.recId && t.recurPeriod);

/* ---------- Depozito devri ---------- */
/** Hareket hangi sözleşmeye ait: kayıtlı bağ > tarihi kapsayan > kiracının ilk sözleşmesi */
function depositLeaseId(p, t, x) {
  const mine = leasesOf(p).filter(c => c.tenantId === t.id);
  if (x.leaseId && mine.some(c => c.id === x.leaseId)) return x.leaseId;
  return (mine.find(c => x.date >= c.from && x.date <= leaseEnd(c)) || mine[0])?.id || '';
}
function leaseDeposit(p, c) {
  const t = leaseData(p).tenants.find(x => x.id === c.tenantId);
  if (!t) return { last: 0, own: 0, carried: 0, total: 0, planned: 0, rows: [], returned: 0, retained: 0, outDate: '' };
  const mine = leasesOf(p).filter(x => x.tenantId === t.id && x.from <= c.from).map(x => x.id),
    rows = (t.deposits || []).map(x => ({ ...x, _l: depositLeaseId(p, t, x) })),
    own = rows.filter(x => x._l === c.id),
    carried = Money.sum(rows.filter(x => mine.includes(x._l) && x._l !== c.id), depSigned);
  const out = own.filter(x => x.kind !== 'received');
  return {
    own: Money.sum(own, depSigned),
    carried,
    total: Money.add(Money.sum(own, depSigned), carried),
    /** Toplamın içindeki peşin alınmış son ay kirası */
    last: Money.sum(rows.filter(x => (x._l === c.id || mine.includes(x._l)) && depType(x) === 'last'), depSigned),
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
    let changed = false,
      real = false;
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
      if (JSON.stringify(n) !== JSON.stringify(c)) real = true;
      // v0.41: kaydın ayı artık yattığı ay değil, ait olduğu kira ayı. Yattığı gün ve tutar değişmez.
      // Zaman damgası yalnız +1: başka cihazdaki ya da yedekteki daha yeni gerçek bir düzeltmeyi ezmesin
      // kv 2 (v0.42): 25'inde başlayıp ertesi ayın 1'inde ödenen kira, ödendiği ayın kirasıdır
      if (n.from && (n.prepaid === undefined || (n.kv || 0) < 2)) {
        const first = n.prepaid === undefined;
        if (first) n.prepaid = true;
        n.kv = 2;
        const mine = (await DB.all('tx')).map(t => txs.find(x => x.id === t.id) || t).filter(t => !t.deleted && t.propertyId === p.id && t.recurringId === n.recId && t.recurPeriod && Mortgage.valid(t.date)),
          s = first || (leaseKeyOffset(n) && +n.from.slice(8, 10) < 28) ? rentShift(n, mine) : 0;
        if (s) {
          for (const t of mine) {
            const z = { ...t, recurPeriod: addMonthKey(t.recurPeriod, s), updatedAt: (t.updatedAt || 0) + 1 },
              at = txs.findIndex(x => x.id === t.id);
            at < 0 ? txs.push(z) : (txs[at] = z);
          }
          const rec0 = recs.find(r => r.id === n.recId) || raw.find(r => r.id === n.recId && !r.deleted);
          if (rec0?.skips?.length) recs.push({ ...rec0, skips: rec0.skips.map(k => addMonthKey(k, s)), updatedAt: (rec0.updatedAt || 0) + 1 });
        }
      }
      seen.add(n.recId);
      if (JSON.stringify(n) !== JSON.stringify(c)) changed = true;
      map.set(c.id, n);
    }
    if (changed) props.push({ ...p, leases: p.leases.map(c => map.get(c.id) || c), updatedAt: real ? now : (p.updatedAt || 0) + 1 });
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
      `<h3>${esc(title)}</h3>${note ? `<p class="small muted pre">${esc(note)}</p>` : ''}<div class="choice-list">${opts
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
      ${mode === 'later' ? `<p class="small muted">${L('Bu aylar "gecikmiş" olarak bekler; sonra Anımsatıcı ya da Kayıtlar ekranından onaylarsın.', 'These months stay pending; confirm them later.')}</p>` : ''}`;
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
        `<label class="${x.taken ? 'taken' : ''}"><input type="checkbox" data-past="${x.key}" ${x.taken || !off.has(x.key) ? 'checked' : ''} ${x.taken ? 'disabled' : ''}><span>${monthLabel(x.key)}${x.r?.leaseId ? `<small class="muted"> · ${fmtDate(x.dueDate)}</small>` : ''}</span><span class="num">${fmtMoney(x.amount, x.p.currency)}</span>${x.taken ? `<span class="tag">${L('kayıtlı', 'recorded')}</span>` : ''}</label>`,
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

/* ---------- Sözleşme notları ---------- */
const leaseNoteList = c => [...(c.notes || [])].sort((a, b) => a.date.localeCompare(b.date));
const leaseNotesHTML = c =>
  c.notes?.length ? `<div class="lease-notes" data-no-i18n>${leaseNoteList(c).map(n => `<p class="small"><span class="muted">✎ ${fmtDate(n.date)}</span> ${esc(n.text)}</p>`).join('')}</div>` : '';
const newLeaseNote = (p, text) => ({ id: uid(), date: todayISO(p), text: text.trim() });
/** Sözleşmenin notları: ekle, düzelt, sil. E-postalara ve takvime gitmez. */
function leaseNotes(p, id, editId = '') {
  p = propById(p.id) || p;
  const c = leaseData(p).leases.find(x => x.id === id);
  if (!c) return;
  const old = (c.notes || []).find(n => n.id === editId) || null;
  const store1 = async (fn, msg) => {
    const fresh = propById(p.id),
      d = leaseData(fresh);
    await propertyCommit({ ...fresh, tenants: d.tenants, leases: d.leases.map(x => (x.id === id ? { ...x, notes: fn(x.notes || []) } : x)) });
    toast(msg);
    leaseNotes(p, id);
  };
  openModal(
    `<h3>${old ? L('Notu düzenle', 'Edit note') : L('Kontrat notları', 'Lease notes')}</h3><div class="mlform">
    <p class="small muted">${fmtDate(c.from)} – ${leaseEnd(c) === '9999-12-31' ? '…' : fmtDate(leaseEnd(c))}</p>
    ${field('lnDate', 'Tarih|Date', old?.date || todayISO(p), 'date')}
    <label class="fld"><span>${old ? L('Not', 'Note') : L('Yeni not', 'New note')}</span><textarea class="inp" id="ml_lnText" rows="3" maxlength="3000">${esc(old?.text || '')}</textarea></label>
    ${old ? '' : leaseNoteList(c).reverse().map(n => `<button type="button" class="note-row lease-note-row" data-lnedit="${esc(n.id)}"><span class="small muted">${fmtDate(n.date)}</span><span data-no-i18n>${esc(n.text)}</span></button>`).join('')}
    <div class="row formfoot">${old ? mb('lnDel', 'Sil|Delete', 'danger') : ''}${mb('exit', 'Vazgeç|Cancel')}${mb('lnOk', 'Kaydet|Save', 'primary')}</div></div>`,
    root => {
      mc('exit', () => (old ? leaseNotes(p, id) : closeModal()));
      $$('[data-lnedit]', root).forEach(b => (b.onclick = () => (blankOrAsk() ? leaseNotes(p, id, b.dataset.lnedit) : 0)));
      const blankOrAsk = () => !mv('lnText').trim() || window.confirm(L('Kaydedilmemiş değişiklikler silinsin mi?', 'Discard unsaved changes?'));
      mc('lnOk', async () => {
        const text = mv('lnText').trim(),
          date = mv('lnDate');
        if (!text) throw Error(L('Notu yaz.', 'Write the note.'));
        if (!isoOK(date)) throw Error(L('Tarihi seç.', 'Pick a date.'));
        await store1(list => (old ? list.map(n => (n.id === old.id ? { ...n, date, text } : n)) : [...list, { id: uid(), date, text }]), L('Not kaydedildi', 'Note saved'));
      });
      old && mc('lnDel', async () => window.confirm(L('Not silinsin mi?', 'Delete note?')) && (await store1(list => list.filter(n => n.id !== old.id), L('Not silindi', 'Note deleted'))));
    },
  );
}
/** Kartta bir kira ayı: "Haziran 2024 · 31.05.2024 yattı" → dokununca durum penceresi */
function rentRowHTML(x, today, p, c) {
  const s = rentStatus(p, c, x, today),
    t = s.txs.find(y => !y.part) || s.txs[0],
    say = s.mark
      ? (s.got > 0.004 ? L(`${fmtMoney(s.got, p.currency)} yattı · `, `${fmtMoney(s.got, p.currency)} received · `) : '') + rentMarkText(p, s.mark)
      : t
        ? `${fmtDate(t.date)} ${L('yattı', 'received')}`
        : `${fmtDate(x.dueDate)} ${s.st === 'late' ? L('yatmadı', 'not received') : L('bekleniyor', 'expected')}`,
    sum = s.txs.length ? Money.sum(s.txs, y => y.amount) : x.amount;
  return `<button type="button" class="rent-row" data-rent="${esc(c.id)}|${x.key}"><span>${monthLabel(x.key)}</span><span class="small ${['late', 'debt'].includes(s.st) ? 'late' : s.st === 'paid' || s.st === 'wait' ? 'muted' : 'half'}">${say}</span><span class="num${s.txs.length ? '' : ' muted'}">${fmtMoney(sum, p.currency)}</span></button>`;
}
const extraRowHTML = (t, p) =>
  `<button type="button" class="rent-row" data-renttx="${esc(t.id)}"><span>${monthLabel(t.recurPeriod)}</span><span class="small half">${fmtDate(t.date)} ${L('yattı · dönem dışı', 'received · outside the lease')}</span><span class="num">${fmtMoney(t.amount, p.currency)}</span></button>`;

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
      paid = occ.filter(x => occTx(x.r, x.key).some(y => !y.pending) || rentStatus(p, c, x, today).st === 'paid').length,
      overdue = occ.filter(x => !x.taken && x.dueDate <= today),
      extra = leaseExtras(p, c),
      marks = occ.map(x => rentMark(p, c, x.key)).filter(Boolean),
      planned = c.ended && c.to ? leasePlanned(p, { ...c, ended: '', reason: '' }) : 0,
      early = planned ? planned - leasePlanned(p, c) : 0,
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
    if (depText && dep.last > 0.004) depText += ` · ${dep.total - dep.last > 0.004 ? L(`${fmtMoney(dep.last, p.currency)} son ay kirası`, `${fmtMoney(dep.last, p.currency)} is last month’s rent`) : L('son ay kirası', 'last month’s rent')}`;
    const depOut = [
      dep.returned ? `${fmtMoney(dep.returned, p.currency)} ${L('iade edildi', 'returned')}` : '',
      dep.retained ? `${fmtMoney(dep.retained, p.currency)} ${L('alıkondu', 'retained')}` : '',
    ].filter(Boolean);
    return `<div class="card lease-card" data-leasecard="${esc(c.id)}"><button class="history-row" data-lease="${esc(c.id)}">
      <div class="spread"><strong>${esc(t?.name || '—')}</strong><span class="tag ${st === 'active' ? 'in' : st === 'terminated' ? 'warn' : ''}">${esc(mt(LEASE_STATES[st]))}</span></div>
      <p class="small muted">${fmtDate(c.from)} – ${leaseEnd(c) === '9999-12-31' ? L('bitiş yok', 'no end date') : fmtDate(leaseEnd(c))}${left !== null && left <= 60 ? ` · ${L(`${left} gün kaldı`, `${left} days left`)}` : ''}</p>
      ${ms('Aylık kira|Monthly rent', fmtMoney(rent, p.currency) + ` <span class="small muted">· ${L(`her ayın ${c.day}'i`, `day ${c.day}`)}${c.prepaid === false ? L(', ay bitince', ', in arrears') : ''}</span>`)}
      ${depText ? ms('Depozito|Deposit', depText) : ''}
      ${depOut.length ? `<p class="small">${dep.total <= 0.004 ? '✓ ' : ''}${L('Depozito', 'Deposit')}: ${depOut.join(' · ')} · ${fmtDate(dep.outDate)}</p>` : ''}
      ${st === 'terminated' ? `<p class="small">${L('Fesih', 'Terminated')}: ${fmtDate(c.ended)}${TERMINATED_BY[c.endedBy] ? ' · ' + esc(mt(TERMINATED_BY[c.endedBy])) : ''}${c.endNote ? ' · ' + esc(c.endNote) : ''}</p>` : c.ended ? `<p class="small late">${L('Fesih tarihi', 'Termination date')}: ${fmtDate(c.ended)}</p>` : ''}
      ${closed && !next && dep.total > 0.004 ? `<p class="small late">⚠️ ${L('Depozito iade edilmedi görünüyor', 'Deposit not returned yet')}</p>` : ''}</button>
      ${occ.length ? `<details class="rent-list"><summary><span>${L('Kira', 'Rent')}</span><strong>${L(`${paid}/${occ.length} yattı`, `${paid}/${occ.length} received`)}${extra.length ? ` +${extra.length}` : ''}</strong></summary>${occ.map(x => rentRowHTML(x, today, p, c)).join('')}${extra.map(t => extraRowHTML(t, p)).join('')}</details>` : ''}
      ${early > 0 ? `<p class="small muted">${L(`${planned} aylık kontrat · ${early} ay erken bitti`, `${planned}-month lease · ended ${early} months early`)}</p>` : ''}
      ${marks.length ? `<p class="small half">${marks.length <= 2 ? marks.map(m => `${monthLabel(m.key)}: ${rentMarkText(p, m)}`).join('<br>') : L(`${marks.length} ayda eksik ya da sebepli ödeme var`, `${marks.length} months paid partly or not paid`)}</p>` : ''}
      ${leaseNotesHTML(c)}
      <div class="lease-actions"><button class="btn small" data-tenant="${esc(c.tenantId)}">${L('Kiracı bilgileri', 'Tenant')}</button><button class="btn small" data-tdocs="${esc(c.tenantId)}">${L('Belgeler', 'Documents')}</button><button class="btn small" data-deposit="${esc(c.tenantId)}">${L('Depozito', 'Deposit')}</button></div>
      ${overdue.length ? `<button class="btn small primary block" data-leasebulk="${esc(c.id)}">${L(`${overdue.length} geçmiş kirayı onayla`, `Confirm ${overdue.length} past rents`)}</button>` : ''}
      <div class="lease-actions"><button class="btn small" data-lnote="${esc(c.id)}">✎ ${L('Not', 'Note')}</button><button class="btn small" data-cal="${esc(c.id)}">📅 ${L('Takvim', 'Calendar')}</button>${c.id === last.id && st !== 'terminated' ? `<button class="btn small" data-renew="${esc(c.id)}">${L('Yenile', 'Renew')}</button>` : ''}${st !== 'renewed' ? `<button class="btn small" data-term="${esc(c.id)}">${c.ended ? L('Feshi düzenle', 'Edit termination') : L('Feshet', 'Terminate')}</button>` : ''}</div></div>`;
  };
  const tl = list.length && store('leaseView') === 'time';
  let year = '';
  $('#view').innerHTML =
    sectionHead(p, L('Sözleşmeler', 'Leases')) +
    `<div class="row nowrap lease-add"><button class="btn primary" id="leaseAdd">+ ${L('Sözleşme', 'Lease')}</button><button class="btn" id="stayAdd">+ ${L('Oturma dönemi', 'Occupancy')}</button></div>` +
    (list.length ? `<div class="seg lease-seg" id="leaseMode"><button data-lm="list" class="${tl ? '' : 'on'}">${L('Liste', 'List')}</button><button data-lm="time" class="${tl ? 'on' : ''}">${L('Zaman çizelgesi', 'Timeline')}</button></div>` : '') +
    (tl
      ? ''
      : list.length
      ? list
          .map(c => {
            const y = c.from.slice(0, 4),
              h = y !== year ? `<div class="section-title">${y}</div>` : '';
            year = y;
            return h + card(c);
          })
          .join('')
      : `<div class="card empty" style="margin-top:12px">${L('Henüz sözleşme yok', 'No leases yet')}</div>`) +
    (tl ? '' : staysHTML(p));
  const by = id => leaseData(propById(p.id)).leases.find(c => c.id === id),
    ten = id => leaseData(propById(p.id)).tenants.find(t => t.id === id),
    on = (sel, key, fn) => $$(`[data-${sel}]`).forEach(b => (b.onclick = () => fn(b.dataset[key || sel])));
  $('#subBack').onclick = subBack;
  $('#leaseAdd').onclick = () => openLeaseForm(p, {});
  bindStays(p);
  $$('[data-lm]').forEach(
    b =>
      (b.onclick = () => {
        store('leaseView', b.dataset.lm);
        render();
      }),
  );
  if (tl) return timelineView(p, $('#view'));
  on('lease', '', id => openLeaseForm(p, { id }));
  on('lnote', '', id => leaseNotes(p, id));
  on('rent', '', v => {
    const [id, k] = v.split('|');
    rentForm(propById(p.id), by(id), k);
  });
  on('renttx', '', id => (t => t && txForm(t))(D.tx.find(t => t.id === id)));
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
function openLeaseForm(p, { id = '', renewOf = '', end = false, from = '', to = '' }) {
  S.propOpen = p.id;
  S.leaseForm = { key: uid(), pid: p.id, id, renewOf, end, from, to };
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
    from0 = old ? old.from : F.from ? F.from : src && leaseEnd(src) !== '9999-12-31' ? addDays(leaseEnd(src), 1) : lastEnd ? addDays(lastEnd, 1) : todayISO(p),
    to0 = old ? old.to || '' : F.to || yearEnd(from0),
    tenant0 = old?.tenantId || src?.tenantId || '',
    rent0 = old?.rents?.[0]?.amount ?? '',
    day0 = old?.day || src?.day || +from0.slice(8, 10),
    signTZ = validTZ(old?.signedTZ) ? old.signedTZ : propTZ(p),
    signAt = old?.signedAt ? new Date(old.signedAt) : null,
    newId = old?.id || uid(),
    // Yalnız bu sözleşmeyle girilmiş tek depozito satırı buradan düzenlenir; birden fazlaysa Depozito ekranından
    DEPS = [
      { k: 'dep', d: 'depDate', type: 'security', label: 'Security depozito|Security deposit', is: x => depType(x) !== 'last' },
      { k: 'last', d: 'lastDate', type: 'last', label: 'Son ay kirası, peşin|Last month’s rent, prepaid', is: x => depType(x) === 'last' },
    ].map(g => {
      const own = old ? leaseDeposit(p, old).rows.filter(x => x.kind === 'received' && g.is(x)) : [];
      return { ...g, row: own.length === 1 ? own[0] : null, many: own.length > 1 };
    });
  let toAuto = !old && !F.to,
    dayAuto = !old && !src;
  $('#view').innerHTML =
    sectionHead(p, old ? L('Sözleşmeyi düzenle', 'Edit lease') : src ? L('Sözleşmeyi yenile', 'Renew lease') : L('Yeni sözleşme', 'New lease')) +
    `<div id="leasePage" class="card mlform lease-page" data-key="${F.key}">
    ${field('tenantId', 'Kiracı|Tenant', tenant0, Object.fromEntries([...d.tenants.map(t => [t.id, t.name]), ['', L('+ Yeni kiracı', '+ New tenant')]]))}
    <div id="tnNew">${field('tenantName', 'Kiracının adı|Tenant name', '', 'text')}<div id="tnExtra"></div><button class="btn small" id="tnAdd" type="button">+ ${L('Kiracı ekle', 'Add tenant')}</button></div>
    <div class="fields2">${field('from', 'Başlangıç|Start', from0, 'date') + field('to', 'Bitiş (son gün dahil)|End (last day included)', to0, 'date')}</div>
    <div class="span-note" id="spanNote"></div>
    <div class="fields2">${field('rent', `Aylık kira (${CURS[p.currency].label})|Monthly rent (${CURS[p.currency].label})`, String(rent0).replace('.', I18N.lang === 'en' ? '.' : ',')) + field('day', 'Ödeme günü (ayın kaçı)|Due day of month', day0, 'int')}</div>
    ${old?.rents?.length > 1 ? `<p class="small muted">${L('Bu sözleşmede sonradan değişen kira var', 'This lease has later rent changes')}: ${old.rents.slice(1).map(r => `${fmtDate(r.date)} → ${fmtMoney(r.amount, p.currency)}`).join(' · ')}</p>` : ''}
    <label class="checks"><label><input type="checkbox" id="ml_prepaid" ${(old || src)?.prepaid === false ? '' : 'checked'}> ${L('Kira peşin yatıyor', 'Rent is paid in advance')}</label></label>
    <p class="small muted" id="prepaidEx"></p>
    <p class="small" id="depCarry" hidden></p>
    ${DEPS.map(g => (g.many ? `<p class="small muted">${mt(g.label)}: ${L('birden fazla hareket var, Depozito ekranından düzenlenir.', 'several movements; edit on the Deposit screen.')}</p>` : `<div class="fields2">${field(g.k, g.label.split('|').map(x => `${x} (${CURS[p.currency].label})`).join('|'), g.row ? String(g.row.amount).replace('.', I18N.lang === 'en' ? '.' : ',') : '') + field(g.d, 'Alındığı tarih|Received on', g.row?.date || '', 'date')}</div>${g.type === 'security' && !g.row ? `<div id="depInst" hidden>${field('depCount', 'Depozito kaç taksit? (ayda bir, boşsa tek seferde)|Deposit instalments (monthly, blank = one payment)', '', 'int')}<div id="depInstRows"></div></div>` : ''}`)).join('')}
    <p class="small muted">${L('Boş bırakırsan kayıt açılmaz. Security gelir sayılmaz; son ay kirası alındığı gün gelire yazılır.', 'Leave blank for no record. Security is not income; last month’s rent is income on the day received.')}</p>
    <div class="fields2">${field('signedDate', 'İmza tarihi · isteğe bağlı|Signed on · optional', signAt ? zoneDate(signTZ, signAt) : '', 'date')}<label class="fld"><span>${L('İmza saati', 'Time')}</span><input id="ml_signedTime" class="inp" type="time" value="${signAt && old.signedTimeKnown !== false ? zoneTime(signTZ, signAt) : ''}"></label></div>
    <label class="fld"><span>${L('Kontrat dosyası · isteğe bağlı', 'Lease file · optional')}</span><input id="leaseDocs" class="inp" type="file" multiple accept="image/*,application/pdf,.heic"></label>
    <label class="fld"><span>${L('Not · isteğe bağlı', 'Note · optional')}</span><textarea class="inp" id="ml_leaseNote" rows="2" maxlength="3000" placeholder="${L('Örn. boya bize ait, 3 ay önceden haber verecek', 'E.g. we pay for painting; 3 months’ notice')}"></textarea></label>
    ${old ? leaseNotesHTML(old) : ''}
    <section class="formgroup" id="endBox"><label class="checks"><label><input type="checkbox" id="ml_tEnd" ${old?.ended || F.end ? 'checked' : ''}> ${L('Erken bitti (fesih)', 'Ended early (terminated)')}</label></label>
      <div id="endFields"><div class="fields2">${field('tDate', 'Son gün|Last day', old?.ended || (F.end && old ? [todayISO(p), leaseEnd(old)].sort()[0] : ''), 'date') + field('tBy', 'Kim feshetti|Terminated by', old?.endedBy || 'tenant', TERMINATED_BY)}</div>
      <div class="fields2">${field('tLast', 'Son ayın kirası|Last month’s rent', old?.lastRent === 0 ? 'none' : old?.lastRent > 0 ? 'part' : 'full', { full: 'Tam|Full', part: 'Kısmi|Partial', none: 'Alınmayacak|None' }) + field('tAmt', `Son ay tutarı (${CURS[p.currency].label})|Last month amount (${CURS[p.currency].label})`, old?.lastRent > 0 ? String(old.lastRent).replace('.', I18N.lang === 'en' ? '.' : ',') : '')}</div>
      <label class="fld"><span>${L('Fesih notu · neden, ne konuşuldu (isteğe bağlı)', 'Termination note · reason, what was agreed (optional)')}</span><textarea class="inp" id="ml_tNote" rows="2" maxlength="3000">${esc(old?.endNote || '')}</textarea></label>
      <div class="mlpreview" id="tInfo"></div></div></section>
    <section class="formgroup" id="pastBox" hidden></section>
    <div class="mlpreview" id="leaseSum"></div>
    <div class="row formfoot">${old ? mb('del', 'Sil|Delete', 'danger') : ''}${mb('ok', 'Kaydet|Save', 'primary')}</div></div>`;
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
      prepaid: ml('prepaid').checked,
      kv: 2,
      ...(ml('tEnd').checked
        ? {
            ended: mv('tDate'),
            reason: 'terminated',
            endedBy: mv('tBy'),
            endNote: mv('tNote').trim(),
            lastRent: mv('tLast') === 'full' ? undefined : mv('tLast') === 'none' ? 0 : parseAmount(mv('tAmt')),
          }
        : { ended: '', reason: '', endedBy: '', endNote: '', lastRent: undefined }),
      rents: [{ ...(old?.rents?.[0] || {}), date: from, amount: rent }, ...(old?.rents || []).slice(1).filter(r => r.date > from)],
    };
  };
  // Depozito taksitleri: elle değiştirilen tarih ve tutar kalır, dokunulmayanlar kendiliğinden hesaplanır
  const INST = [],
    instCount = () => (ml('depCount') && num('dep') > 0 ? Math.max(1, Math.min(36, parseInt(mv('depCount'), 10) || 1)) : 1),
    instTxt = a => String(a).replace('.', I18N.lang === 'en' ? '.' : ','),
    instSum = () => Money.sum(INST, x => (Number.isFinite(x.amount) ? x.amount : 0));
  const drawInst = () => {
    const box = $('#depInst', root);
    if (!box) return;
    const n = instCount(),
      rows = $('#depInstRows', box),
      today = todayISO(p),
      first = mv('depDate');
    box.hidden = !(num('dep') > 0);
    ml('depDate').closest('label').firstElementChild.textContent = n > 1 ? L('İlk taksit tarihi', 'First instalment on') : L('Alındığı tarih', 'Received on');
    if (n < 2) return void ((INST.length = 0), (rows.innerHTML = ''));
    if (INST.length !== n) {
      INST.length = Math.min(INST.length, n);
      while (INST.length < n) INST.push({ date: '', amount: 0 });
      rows.innerHTML =
        INST.map(
          (_, i) =>
            `<div class="fields2"><label class="fld"><span>${L(`${i + 1}. taksit`, `Instalment ${i + 1}`)}<em data-inst-state="${i}"></em></span><input class="inp" type="date" data-inst-date="${i}"></label><label class="fld"><span>${L('Tutar', 'Amount')} (${CURS[p.currency].label})</span><input class="inp" type="text" inputmode="decimal" autocomplete="off" enterkeyhint="done" data-inst-amount="${i}"></label></div>`,
        ).join('') + `<p class="small" id="depInstInfo"></p>`;
    }
    INST.forEach((x, i) => {
      if (!x.ownDate) x.date = i ? (isoOK(first) ? addMonthsISO(first, i) : '') : first;
    });
    const free = INST.filter(x => !x.ownAmount),
      left = Math.max(0, Money.cents(num('dep')) - Money.sum(INST.filter(x => x.ownAmount), x => x.amount || 0) * 100),
      each = free.length ? Math.floor(Math.round(left) / free.length) : 0;
    free.forEach((x, i) => (x.amount = (i === free.length - 1 ? Math.round(left) - each * (free.length - 1) : each) / 100));
    INST.forEach((x, i) => {
      const d = $(`[data-inst-date="${i}"]`, rows),
        a = $(`[data-inst-amount="${i}"]`, rows);
      if (d !== document.activeElement) d.value = x.date;
      if (a !== document.activeElement) a.value = Number.isFinite(x.amount) ? instTxt(x.amount) : a.value;
      $(`[data-inst-state="${i}"]`, rows).textContent = !isoOK(x.date) ? '' : ' · ' + (x.date > today ? L('bekleyen', 'pending') : L('alındı', 'received'));
    });
    const diff = Money.add(num('dep'), -instSum()),
      info = $('#depInstInfo', rows);
    info.className = 'small ' + (Math.abs(diff) > 0.004 ? 'late' : 'muted');
    info.textContent =
      Math.abs(diff) > 0.004
        ? L(`Taksitlerin toplamı ${fmtMoney(instSum(), p.currency)}; depozito ${fmtMoney(num('dep'), p.currency)}. İkisi aynı olmalı.`, `Instalments add up to ${fmtMoney(instSum(), p.currency)}, but the deposit is ${fmtMoney(num('dep'), p.currency)}.`)
        : L('Bekleyen taksit yatınca Kiracı bilgileri › Depozito’da "Alındı" de.', 'When a pending instalment arrives, tap “Received” under Tenant details › Deposit.');
  };
  const valid = c => isoOK(c.from) && (!c.to || (isoOK(c.to) && c.to >= c.from)) && (!ml('tEnd').checked || (isoOK(c.ended) && c.ended >= c.from));
  const drawEnd = c => {
    const on = ml('tEnd').checked;
    $('#endFields', root).hidden = !on;
    ml('tAmt').closest('label').hidden = mv('tLast') !== 'part';
    if (!on) return;
    const box = $('#tInfo', root);
    if (!isoOK(c.from) || !isoOK(c.ended) || c.ended < c.from) return (box.textContent = L('Son günü seç.', 'Pick the last day.'));
    const free = { ...c, ended: '', reason: '' },
      total = c.to ? leasePlanned(p, free) : 0,
      now = leasePlanned(p, c),
      over = list.find(x => x.id !== c.id && x.from > c.from && x.from <= c.ended),
      dep = old ? leaseDeposit(p, old).total : 0;
    box.innerHTML =
      ms('Son kira|Last rent', rentLabel(leaseLastPeriod(c))) +
      (total ? ms('Süre|Length', L(`${total} aylık kontrat · ${total > now ? `${total - now} ay erken bitti` : 'süresinde bitti'}`, `${total}-month lease · ${total > now ? `ended ${total - now} months early` : 'full term'}`)) : '') +
      (c.to && c.ended > c.to ? `<p class="small late">⚠️ ${L(`Kontrat bitişinden ${daysBetween(c.to, c.ended)} gün sonra.`, `${daysBetween(c.to, c.ended)} days after the lease end.`)}</p>` : '') +
      (over ? `<p class="small late">⚠️ ${L(`Sonraki kontrat ${fmtDate(over.from)} tarihinde başlıyor; ${daysBetween(over.from, c.ended) + 1} gün çakışır.`, `The next lease starts on ${fmtDate(over.from)}; ${daysBetween(over.from, c.ended) + 1} days overlap.`)}</p>` : '') +
      (dep > 0.004 ? `<p class="small late">⚠️ ${L(`${fmtMoney(dep, p.currency)} depozito bizde. İade için anımsatıcı eklenecek.`, `Deposit of ${fmtMoney(dep, p.currency)} is held. A reminder will be added.`)}</p>` : '');
  };
  const refresh = () => {
    const c = draft();
    drawEnd(c);
    const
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
    // Geçmiş aylar + özet
    const x0 = ok ? rentPeriod(c, leaseFirstKey(c)) : null,
      ex = x0 ? rentPeriod({ ...c, to: '', ended: '' }, addMonthKey(x0.key, 1)) : null;
    $('#prepaidEx', root).textContent = ex ? L(`Örnek: ${fmtDate(ex.due)} civarı yatan para ${rentLabel(ex.key)} sayılır.`, `Example: money received around ${fmtDate(ex.due)} counts as ${rentLabel(ex.key)}.`) : '';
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
    for (const g of DEPS) if (id === 'ml_' + g.d) g.own = true;
    if (id === 'ml_tenantId') showTenant();
    if (id === 'ml_from' && isoOK(mv('from'))) {
      if (toAuto) ml('to').value = yearEnd(mv('from'));
      if (dayAuto) ml('day').value = +mv('from').slice(8, 10);
    }
    // Depozito yoksa tarihi de boş; tutar yazılınca kontrat başlangıcı gelir
    for (const g of DEPS) if (!g.own && !g.row && ml(g.d)) ml(g.d).value = num(g.k) > 0 && isoOK(mv('from')) ? mv('from') : '';
    const di = e.target.dataset.instDate,
      ai = e.target.dataset.instAmount;
    if (di !== undefined && INST[di]) {
      INST[di].date = e.target.value;
      INST[di].ownDate = true;
      if (di === '0') {
        // İlk taksitin tarihi üstteki kutuyla aynıdır
        INST[0].ownDate = false;
        ml('depDate').value = e.target.value;
        DEPS.find(g => g.k === 'dep').own = true;
      }
    }
    if (ai !== undefined && INST[ai]) {
      INST[ai].ownAmount = !!e.target.value.trim();
      INST[ai].amount = parseAmount(e.target.value);
    }
    drawInst();
    refresh();
  };
  root.addEventListener('input', changed);
  root.addEventListener('change', changed);
  showTenant();
  refresh();
  if (F.end) setTimeout(() => $('#endBox', root)?.scrollIntoView({ block: 'center' }), 60);
  const leave = () => {
    S.leaseDirty = false;
    subBack();
  };
  $('#subBack').onclick = () => leaveLeaseForm() && subBack();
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
    if (ml('tEnd').checked && (!isoOK(c.ended) || c.ended < c.from)) fail('Fesihte son günü seç; başlangıçtan önce olamaz.', 'Pick the last day; it cannot be before the start.');
    if (!valid(c)) fail('Bitiş tarihi başlangıçtan önce olamaz.', 'End date cannot be before the start.');
    if (!(c.rents[0].amount > 0) || !Number.isFinite(c.rents[0].amount)) fail('Aylık kirayı yaz.', 'Enter the monthly rent.');
    const dayRaw = Number(mv('day') || c.from.slice(8, 10));
    if (!Number.isInteger(dayRaw) || dayRaw < 1 || dayRaw > 31) fail('Ödeme günü 1 ile 31 arasında olmalı.', 'Due day must be 1–31.');
    if (c.lastRent !== undefined && !(c.lastRent >= 0 && (mv('tLast') !== 'part' || c.lastRent > 0))) fail('Son ayın tutarını yaz.', 'Enter the last month amount.');
    c.rents = c.rents.filter(r => r.date <= (c.to || '9999-12-31'));
    const sd = mv('signedDate'),
      st = $('#ml_signedTime').value;
    if (sd && !isoOK(sd)) fail('İmza tarihini kontrol et.', 'Check the signing date.');
    Object.assign(c, sd ? { signedAt: zonedToDate(sd, st || '12:00', signTZ).toISOString(), signedTZ: signTZ, signedTimeKnown: !!st } : { signedAt: '', signedTZ: '' });
    const deps = DEPS.filter(g => ml(g.k)).map(g => ({ ...g, amount: num(g.k), date: mv(g.d) }));
    for (const g of deps) {
      if (mv(g.k).trim() && !(g.amount >= 0)) fail('Depozito tutarını kontrol et.', 'Check the deposit.');
      if (g.amount > 0 && !isoOK(g.date)) fail('Depozitonun alındığı tarihi seç.', 'Pick the date the deposit was received.');
      if (g.k === 'dep' && g.amount > 0 && !g.row && instCount() > 1) {
        if (INST.some(x => !isoOK(x.date) || !(x.amount > 0))) fail('Depozito taksitlerinin tarih ve tutarını kontrol et.', 'Check the dates and amounts of the deposit instalments.');
        if (Math.abs(Money.add(g.amount, -instSum())) > 0.004) fail('Depozito taksitlerinin toplamı depozitoyla aynı olmalı.', 'Deposit instalments must add up to the deposit.');
        g.inst = INST.map(x => ({ date: x.date, amount: Money.round(x.amount) }));
      }
    }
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
    if (old && fresh.taxLocks?.some(x => x.start <= leaseEnd(old) && x.end >= old.from) && ['from', 'to', 'day', 'tenantId'].some(k => c[k] !== old[k]) || (old && fresh.taxLocks?.some(x => x.start <= leaseEnd(old) && x.end >= old.from) && (c.prepaid === false) !== (old.prepaid === false)))
      fail('Sözleşme kilitli bir vergi dönemine denk geliyor. Önce kilidi aç.', 'Lease overlaps a locked tax period. Unlock it first.');
    // Çakışan sözleşme: uyarır ama engellemez (kiracılar arasında birkaç gün sarkma olabiliyor)
    const clash = ds.leases.filter(x => x.id !== c.id && x.from && x.from <= leaseEnd(c) && leaseEnd(x) >= c.from);
    let closing = [];
    if (clash.length) {
      const nm = x => ds.tenants.find(t => t.id === x.tenantId)?.name || '—',
        span = x => `${fmtDate(x.from)} – ${leaseEnd(x) === '9999-12-31' ? '…' : fmtDate(leaseEnd(x))}`,
        days = x => daysBetween([x.from, c.from].sort()[1], [leaseEnd(x), leaseEnd(c)].sort()[0]) + 1,
        cut = clash.length === 1 && clash[0].from < c.from ? clash[0] : null,
        v = await choiceBox(
          L('Kontrat tarihleri çakışıyor', 'Lease dates overlap'),
          [
            ['keep', L('Yine de kaydet', 'Save anyway'), 'primary'],
            ...(cut ? [['cut', L(`Öncekinin bitişini ${fmtDate(addDays(c.from, -1))} yap ve kaydet`, `End the previous one on ${fmtDate(addDays(c.from, -1))} and save`)]] : []),
          ],
          clash.map(x => `${nm(x)}: ${span(x)} · ${leaseEnd(x) === '9999-12-31' && leaseEnd(c) === '9999-12-31' ? L('ikisinin de bitişi yok', 'both open-ended') : L(`${days(x)} gün çakışıyor`, `${days(x)} days overlap`)}`).join('\n'),
        );
      if (!v) return;
      if (v === 'cut') closing = [cut.ended ? { ...cut, ended: addDays(c.from, -1) } : { ...cut, to: addDays(c.from, -1) }];
    }
    // Elle açılmış kira tekrarı aynı döneme denk geliyorsa sözleşme onun yerini alır (tek giriş)
    const manual = D.recurring.filter(r => !r.leaseId && r.propertyId === p.id && r.type === 'in' && r.category === 'Kira' && r.active !== false && (!r.end || r.end >= c.from.slice(0, 7)) && (!r.start || r.start <= leaseEnd(c).slice(0, 7)));
    if (manual.length && !window.confirm(L('Tekrarlayan\'da elle açılmış kira var. Bundan sonra kira sözleşmeden gelsin, elle açılan dursun mu? (Eski kayıtlar kalır)', 'A manual rent recurrence exists. Should the lease replace it? (Past entries stay)'))) return;
    // Bağlı kayıtlar
    const changes = [],
      now = Date.now();
    if (old) {
      let z = leaseCascade(fresh, old, c);
      if (z.outside.length) {
        // Yatmış para sorulmadan silinmez. Fesihte silme seçeneği hiç yok: kira ödenmişse son gün o aya uzatılabilir
        const keys = z.outside.map(t => t.recurPeriod).sort(),
          free = c.ended ? rentPeriod({ ...c, ended: '', reason: '', to: '' }, keys.at(-1)) : null,
          until = free ? [addDays(addMonthsISO(free.start, 1), -1), keys.at(-1) + '-' + pad(lastDay(+keys.at(-1).slice(0, 4), +keys.at(-1).slice(5, 7)))].sort().at(leaseKeyOffset(c) ? -1 : 0) : '',
          names = keys.map(rentLabel).join(', '),
          v = await choiceBox(
            c.ended ? L(`${names} yatmış`, `${names} was received`) : L(`${z.outside.length} kira yeni tarihlerin dışında kalıyor`, `${z.outside.length} rents fall outside the new dates`),
            [
              ...(until ? [['extend', L(`Son gün ${fmtDate(until)} olsun`, `Make the last day ${fmtDate(until)}`), 'primary']] : []),
              ['keep', c.ended ? L(`${fmtDate(c.ended)} kalsın, ödeme de kayıtlı dursun`, `Keep ${fmtDate(c.ended)}; the payment stays recorded`) : L('Kayıtlar kalsın', 'Keep the entries')],
              ...(c.ended ? [] : [['del', L(`${z.outside.length} kira kaydını sil`, `Delete ${z.outside.length} rent entries`), 'danger']]),
            ],
            c.ended ? L('Fesih, yatmış bir kirayı silmez.', 'Terminating never deletes a received rent.') : names,
          );
        if (!v) return;
        if (v === 'extend') {
          c.ended = until;
          z = leaseCascade(fresh, old, c);
        }
        if (v === 'del') changes.push(...z.outside.map(t => ({ ...t, deleted: true, updatedAt: now })));
        else changes.push(...z.outside.filter(t => t.recurPeriod !== D.tx.find(y => y.id === t.id)?.recurPeriod).map(t => ({ ...t, updatedAt: now })));
      }
      changes.push(...z.pending);
      if (z.shift && c.marks?.length) c.marks = c.marks.map(m => ({ ...m, key: addMonthKey(m.key, z.shift) }));
      const fix = new Map(z.rekey.map(t => [t.id, t]));
      if (z.amount.length && window.confirm(z.amount.length === 1 ? L(`${rentLabel(z.amount[0][0].recurPeriod)} ${fmtMoney(z.amount[0][0].amount, p.currency)} kayıtlı. ${fmtMoney(z.amount[0][1], p.currency)} olarak düzeltilsin mi?`, `${rentLabel(z.amount[0][0].recurPeriod)} is recorded as ${fmtMoney(z.amount[0][0].amount, p.currency)}. Correct it to ${fmtMoney(z.amount[0][1], p.currency)}?`) : L(`Kayıtlı ${z.amount.length} kiranın tutarı da ${fmtMoney(z.amount[0][0].amount, p.currency)} → ${fmtMoney(z.amount[0][1], p.currency)} düzeltilsin mi?`, `Also correct ${z.amount.length} recorded rents to ${fmtMoney(z.amount[0][1], p.currency)}?`)))
        for (const [t, a] of z.amount) fix.set(t.id, { ...(fix.get(t.id) || t), amount: a });
      if (z.dates.length && window.confirm(L(`Kayıtlı ${z.dates.length} kira eski ödeme gününde yatmış görünüyor. Yattıkları gün yeni ödeme gününe (${c.day}) alınsın mı? Ait oldukları ay değişmez, kurları yenilenir.`, `Also move ${z.dates.length} recorded rents to day ${c.day}? (Rates are refreshed)`)))
        for (const [t, date] of z.dates) fix.set(t.id, { ...(fix.get(t.id) || t), date, rate: null, rateEst: false, rateManual: false, rateSource: '', rateDate: '', fx: undefined });
      for (const t of fix.values()) changes.push({ ...t, editedBy: who(), updatedAt: now });
    }
    for (const x of closing) changes.push(...leaseCascade(fresh, ds.leases.find(y => y.id === x.id), x).pending);
    const noteText = mv('leaseNote').trim();
    if (noteText) c.notes = [...(c.notes || []), newLeaseNote(p, noteText)];
    if (old?.endNote && !c.ended) c.notes = [...(c.notes || []), { id: uid(), date: old.ended, text: L('Kaldırılan fesih', 'Undone termination') + ': ' + old.endNote }];
    // Kiracı + depozito
    const extra = $$('.tn-extra', root).map(x => x.value.trim().replace(/\s+/g, ' ')).filter(Boolean);
    let tenants = ds.tenants;
    if (!c.tenantId) {
      c.tenantId = uid();
      const people = [{ id: c.tenantId, name, fields: [] }, ...extra.map(n => ({ id: uid(), name: n, fields: [] }))];
      tenants = [...tenants, { id: c.tenantId, name: joinTenantNames(people), fields: [], deposits: [], ...(extra.length ? { people } : {}) }];
    }
    if (deps.length) {
      const ids = new Set(deps.map(g => g.row?.id).filter(Boolean));
      tenants = tenants.map(t => {
        if (t.id !== c.tenantId && !t.deposits?.some(x => ids.has(x.id))) return t;
        const rest = (t.deposits || []).filter(x => !ids.has(x.id));
        if (t.id !== c.tenantId) return { ...t, deposits: rest };
        const rows = deps
          .filter(g => g.amount > 0)
          .flatMap(g => (g.inst ? g.inst.map((x, i) => ({ ...g, ...x, note: `${i + 1}/${g.inst.length}` })) : [g]))
          .map(g => {
            const { _l, planned, ...base } = g.row || { id: uid(), kind: 'received', type: g.type, note: g.note || '' };
            return { ...base, date: g.date, amount: Money.round(g.amount), leaseId: c.id, ...((planned && g.date >= todayISO(p)) || g.date > todayISO(p) ? { planned: true } : {}) };
          });
        depositBalances([...rest, ...rows]);
        return { ...t, deposits: [...rest, ...rows] };
      });
      const r = await depositEntries(fresh, ds.tenants, tenants);
      tenants = r.tenants;
      changes.push(...r.changes);
    }
    btn.textContent = L('Kaydediliyor…', 'Saving…');
    try {
      const leases = [...ds.leases.filter(x => x.id !== c.id).map(x => closing.find(y => y.id === x.id) || x), c];
      await propertyCommit({ ...fresh, tenants, leases }, changes);
      // Fesih olduysa depozito iadesi anımsatıcısı; kaldırıldıysa anımsatıcı da gider
      const remId = ('deprem_' + c.id).slice(0, 128),
        held = c.ended ? leaseDeposit(propById(p.id), c).total : 0,
        rem = D.reminders.find(x => x.id === remId);
      if (held > 0.004 && c.ended !== (old?.ended || ''))
        await save('reminders', { id: remId, title: L('Depozito iadesi', 'Return deposit'), propertyId: p.id, date: c.ended < todayISO(p) ? todayISO(p) : c.ended, repeat: 'none', offsets: [0], active: true });
      else if (rem && !(held > 0.004)) await softDelete('reminders', { ...rem });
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
/** Sözleşme değişince bağlı kiralar: bekleyenler kendiliğinden; onaylılar için ne değişmeli listesi.
 *  rekey: ait olduğu ay yeniden hesaplanan kayıtlar (yattığı gün ve tutar aynı kalır) */
function leaseCascade(p, old, next) {
  const pending = [],
    outside = [],
    amount = [],
    dates = [],
    rekey = [],
    now = Date.now(),
    rows = D.tx.filter(t => t.propertyId === p.id && t.recurringId === old.recId && t.recurPeriod),
    late = leaseKeyOffset,
    flip = (old.prepaid === false) !== (next.prepaid === false),
    s = flip || late(old) !== late(next) ? rentShift(next, rows.filter(t => !t.pending), flip) : 0;
  for (const t0 of rows) {
    const k = s ? addMonthKey(t0.recurPeriod, s) : t0.recurPeriod,
      t = s ? { ...t0, recurPeriod: k } : t0,
      x = rentPeriod(next, k),
      b = rentPeriod(old, t0.recurPeriod);
    if (t.pending) {
      if (!x || x.stub || !(x.amount > 0)) pending.push({ ...t, deleted: true, updatedAt: now });
      else if (s || t.amount !== x.amount || t.date !== x.due)
        pending.push({ ...t, amount: x.amount, date: x.due, rate: null, rateSource: '', rateDate: '', updatedAt: now });
      continue;
    }
    if (isPeriodLocked(p.id, t.date)) continue;
    // Peşin kutusu değişti: yalnız ait olduğu ay yeniden hesaplanır, hiçbir kayıt silinmez ya da taşınmaz
    if (flip || (!x && !b)) {
      if (s) rekey.push({ ...t, updatedAt: now });
      continue;
    }
    // Fesihten sonra sarkan birkaç güne denk gelen kira ya da "alınmadı" denen son ay da dışarıda sayılır
    if (!x || (b && !b.stub && x.stub)) {
      outside.push(t);
      continue;
    }
    if (s) rekey.push({ ...t, updatedAt: now });
    // "Son ayın kirası" yalnız beklentidir; yatmış tutarı değiştirmeyi önermez, yalnız kontrat kirası değişince sorulur
    const was = rentPeriod({ ...old, lastRent: undefined }, t0.recurPeriod)?.amount,
      will = rentPeriod({ ...next, lastRent: undefined }, k).amount;
    if (was && t.amount === was && t.amount !== will && !(next.marks || []).some(m => m.key === k)) amount.push([t, will]);
    if (b && t.date === b.due && t.date !== x.due && x.due <= todayISO(p)) dates.push([t, x.due]);
  }
  return { pending, outside, amount, dates, rekey, shift: s };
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

/** Fesih, sözleşme formundaki "Erken bitti" kutusudur */
const leaseTerminate = (p, c) => c && openLeaseForm(p, { id: c.id, end: true });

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
            ${depositStatus(p, t)
              .map(x => `<button type="button" class="dep-stat${x.late ? ' late' : ''}" data-deposit="${esc(t.id)}"><span class="spread"><b>${esc(x.label)}</b><b>${fmtMoney(x.amount, p.currency)}</b></span><small>${x.late ? '⚠️ ' : ''}${esc(x.text)}</small></button>`)
              .join('')}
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
        const linked = D.tx.filter(y => y.depositId && t.deposits?.some(x => x.id === y.depositId || x.txId === y.id));
        if (!(await confirmBox(L(`${t.name} silinsin mi?${n ? ` ${n} belgesi pCloud'dan da silinir.` : ''}${t.deposits?.length ? ` Depozito hareketleri${linked.length ? ` ve onlara bağlı ${linked.length} gelir/gider kaydı` : ''} da silinir.` : ''}`, `Delete ${t.name}?${n ? ` ${n} documents are deleted from pCloud too.` : ''}${linked.length ? ` ${linked.length} linked entries are deleted too.` : ''}`)))) return;
        try {
          await guardEntries(linked);
        } catch (e) {
          return toast(e.message, 5000);
        }
        for (const d of D.docs.filter(d => d.propertyId === p.id && d.tenantId === t.id)) await deleteDoc(d.id);
        const fresh = propById(p.id),
          ld = leaseData(fresh);
        await depositCommit(fresh, ld.tenants, ld.tenants.filter(x => x.id !== t.id));
        render();
      }),
  );
}
