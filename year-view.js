/* Yıl özeti, doluluk, birleşik "Belgeler ve Notlar" ve gruplu bekleyenler (v0.4.0) */
'use strict';

/* ---------- Doluluk (boş gün) ---------- */
/** Seçili dönemde evin boş kaldığı günler. Alıştan itibaren, bugüne kadar sayılır.
 *  {days, vacant, pct, ranges:[{a,b,days,loss,open}], none} | null (bu dönem hesaba girmiyor) */
function vacancyOf(p, period = S.period) {
  if (!isRental(p) || p.archived) return null;
  const ms = periodMonths(period),
    today = todayISO(p),
    pStart = `${ms[0].y}-${pad(ms[0].m)}-01`,
    z = ms.at(-1),
    pEnd = `${z.y}-${pad(z.m)}-${pad(lastDay(z.y, z.m))}`,
    leases = leasesOf(p),
    bought = acqOf(p).date;
  if (!leases.length) return pStart > today || (bought && bought > pEnd) ? null : { none: true, days: 0, vacant: 0, pct: null, ranges: [] };
  const start = [pStart, bought || leases[0].from].sort().at(-1),
    end = [pEnd, today].sort()[0];
  if (start > end) return null;
  const ranges = [];
  let cur = start;
  const push = (a, b, open) => {
    if (a > b) return;
    const st = staysOf(p).find(x => x.from <= b && (x.to || '9999-12-31') >= a);
    if (st) {
      push(a, addDays(st.from, -1), open);
      if (st.to) push(addDays(st.to, 1), b, open);
      return;
    }
    const days = daysBetween(a, b) + 1,
      prev = leases.filter(c => c.from <= a).at(-1),
      next = leases.find(c => c.from > a),
      rent = (prev || next)?.rents?.at(-1)?.amount || 0;
    ranges.push({ a, b, days, loss: Math.round((rent * 12 * days) / 365), open });
  };
  for (const c of leases) {
    if (leaseEnd(c) < cur) continue;
    if (c.from > end) break;
    push(cur, addDays(c.from, -1), false);
    if (addDays(leaseEnd(c) === '9999-12-31' ? end : leaseEnd(c), 1) > cur) cur = addDays(leaseEnd(c) === '9999-12-31' ? end : leaseEnd(c), 1);
    if (cur > end) break;
  }
  // Son sözleşmeden sonrası: gerçekten boş mu, kontrat mı girilmedi bilinemez (fesih varsa bilinir)
  const lastC = leases.filter(c => c.from <= end).at(-1);
  if (cur <= end) push(cur, end, !leases.some(c => c.from > end) && !(lastC?.reason === 'terminated' && lastC.ended));
  const days = daysBetween(start, end) + 1,
    vacant = ranges.reduce((s, r) => s + r.days, 0);
  return { days, vacant, pct: Math.floor((100 * (days - vacant)) / days + 0.5), ranges, none: false };
}
const vacancyRangesHTML = (p, v) =>
  v.ranges
    .map(
      r =>
        `<div class="spread small"><span>${fmtDate(r.a)} – ${fmtDate(r.b)}${r.open ? ` <span class="muted">· ${L('kontrat girilmemiş olabilir', 'lease may not be entered')}</span>` : ''}</span><span class="nowrap-num">${r.days} ${L('gün', 'days')}${r.loss ? ` · ≈ ${fmtMoney(r.loss, p.currency).replace(/[,.]00(?=\D*$)/, '')}` : ''}</span></div>`,
    )
    .join('');
/** Ana Özet'teki derli toplu kart */
function occupancyCardHTML(scope) {
  const rows = scope.map(p => ({ p, v: vacancyOf(p) })).filter(x => x.v);
  if (!rows.length) return '';
  // Hiç kontrat yoksa ya da dönem son kontrattan sonraysa "boş" demek yanıltır: tek satırda ayrıca yazılır
  const unknown = x => x.v.none || (x.v.vacant === x.v.days && x.v.ranges.every(r => r.open)),
    known = rows.filter(x => !unknown(x)),
    missing = rows.filter(unknown),
    vac = known.reduce((s, x) => s + x.v.vacant, 0),
    days = known.reduce((s, x) => s + x.v.days, 0),
    full = periodMonths(S.period).at(-1),
    over = `${full.y}-${pad(full.m)}-${pad(lastDay(full.y, full.m))}` <= todayISO(),
    note = missing.length ? `<p class="small muted occ-miss">${L('Bu dönem için kontrat girilmemiş', 'No lease entered for this period')}: ${missing.map(x => esc(x.p.name)).join(', ')}</p>` : '';
  if (!known.length) return `<div class="card occ-card"><b>${L('Doluluk', 'Occupancy')}</b>${note}</div>`;
  if (!vac)
    return `<div class="card occ-card"><div class="spread"><b>${L('Doluluk', 'Occupancy')}</b><span class="pos small">${missing.length ? L(`${known.length} ev dolu ✓`, `${known.length} occupied ✓`) : over ? L('Bütün evler tüm yıl dolu ✓', 'All homes occupied all year ✓') : L('Bütün evler dolu ✓', 'All homes occupied ✓')}</span></div>${note}</div>`;
  known.sort((a, b) => b.v.vacant - a.v.vacant);
  return `<div class="card occ-card"><div class="spread"><b>${L('Doluluk', 'Occupancy')}</b><span class="small">%${Math.floor((100 * (days - vac)) / days + 0.5)} · ${L(`toplam ${vac} gün boş`, `${vac} vacant days`)}</span></div>${known
    .map(
      ({ p, v }) =>
        `<details><summary class="occ-row"><span class="n">${esc(p.name)}</span><span class="occ-bar"><i style="width:${v.pct}%"></i></span><span class="small d">${v.vacant ? `${v.vacant} ${L('gün boş', 'days vacant')}` : L('dolu', 'full')}</span></summary>${v.vacant ? `<div class="occ-body">${vacancyRangesHTML(p, v)}<p class="small muted">${L(`Doluluk %${v.pct}. Yaklaşık kira kaybı bilgi içindir, toplamlara girmez.`, `Occupancy ${v.pct}%. Estimated lost rent is informational only.`)}</p></div>` : `<div class="occ-body small muted">${L('Bu dönemde boş gün yok.', 'No vacant days in this period.')}</div>`}</details>`,
    )
    .join('')}${note}</div>`;
}

/* ---------- Mülk sayfası: yılın özeti ---------- */
function yearSummaryHTML(p) {
  const months = periodMonths(S.period),
    today = todayISO(p),
    keys = months.map(m => ymKey(m.y, m.m)),
    list = D.tx.filter(t => t.propertyId === p.id && !t.pending && t.amount != null && keys.includes(t.date.slice(0, 7))),
    acq = list.filter(t => Categories.isAcq(t)),
    rows = list.filter(t => !Categories.isAcq(t)),
    s = sums(rows),
    net = Money.add(s.in, -s.out),
    rental = isRental(p),
    pc = p.currency,
    short = v => fmtMoney(v, pc).replace(/[,.]00(?=\D*$)/, '');
  const unpaid = k => rental && k <= today.slice(0, 7) && plannedForMonth(k, p.id).some(x => x.r.leaseId && addDays(x.dueDate, 3) < today);
  const body = months
    .map((m, i) => {
      const k = keys[i],
        x = sums(rows.filter(t => t.date.startsWith(k))),
        miss = unpaid(k),
        future = k > today.slice(0, 7),
        n = Money.add(x.in, -x.out);
      return `<tr class="clickable${future ? ' muted' : ''}" data-m="${i}"><td>${m.name.slice(0, 3)} ${String(m.y).slice(2)}${miss ? ` <span class="late" title="${L('kira yatmadı', 'rent unpaid')}">⚠️</span>` : ''}</td>${rental || s.in ? `<td class="num">${x.in ? short(x.in) : miss ? `<span class="late">${L('yok', 'none')}</span>` : '–'}</td>` : ''}<td class="num">${x.out ? short(x.out) : '–'}</td><td class="num ${n < 0 ? 'neg' : n > 0 ? 'pos' : ''}">${x.in || x.out ? short(n) : '–'}</td></tr>`;
    })
    .join('');
  const cats = new Map();
  for (const t of rows.filter(t => t.type === 'out')) cats.set(t.category || 'Diğer', Money.add(cats.get(t.category || 'Diğer') || 0, t.amount));
  const top = [...cats].sort((a, b) => b[1] - a[1]),
    nUnpaid = keys.filter(unpaid).length,
    v = vacancyOf(p);
  const box = (lbl, val, aud, cls) => `<div class="card stat"><div class="lbl">${lbl}</div><div class="val ${cls}">${short(val)}</div><div class="small muted">${fmtMoney(aud, 'AUD').replace(/[,.]00(?=\D*$)/, '')}</div></div>`;
  return `<div class="stats year-stats${rental || s.in ? '' : ' two'}">${rental || s.in ? box(L('Gelir', 'Income'), s.in, s.inA, 'pos') : ''}${box(L('Gider', 'Expenses'), s.out, s.outA, 'neg')}${box(L('Net', 'Net'), net, s.inA - s.outA, net < 0 ? 'neg' : 'pos')}</div>
    ${s.missingRate ? `<p class="small late">${L(`${s.missingRate} kaydın kuru eksik; A$ toplamına girmedi.`, `${s.missingRate} entries have no rate; left out of A$ totals.`)}</p>` : ''}
    ${nUnpaid ? `<p class="small late">⚠️ ${L(`${nUnpaid} ayın kirası yatmadı görünüyor`, `${nUnpaid} months of rent unpaid`)}</p>` : ''}
    <div class="card"><table class="year-table"><thead><tr><th>${L('Ay', 'Month')}</th>${rental || s.in ? `<th class="num">${L('Gelir', 'Income')}</th>` : ''}<th class="num">${L('Gider', 'Expense')}</th><th class="num">Net</th></tr></thead><tbody>${body}</tbody></table></div>
    ${
      top.length
        ? `<div class="card"><h3>${L('Gider dağılımı', 'Expense breakdown')}</h3>${top
            .map(([c, a]) => `<div class="cat-row"><span>${esc(Categories.label(c, I18N.lang, 'out') || c)}</span><span class="occ-bar"><i style="width:${Math.max(2, (100 * a) / top[0][1])}%"></i></span><span class="num">${short(a)}</span></div>`)
            .join('')}</div>`
        : ''
    }
    ${acq.length ? `<div class="card sec-acq"><div class="spread"><span><b>${L('Alış', 'Purchase')}</b> <span class="small muted">· ${L('yıllık gidere dahil değil', 'not in yearly expenses')}</span></span><b>${short(Money.sum(acq, t => t.amount))}</b></div></div>` : ''}
    ${
      v
        ? `<div class="card"><h3>${L('Doluluk', 'Occupancy')}</h3>${v.none ? `<p class="small muted">${L('Kontrat girilmemiş.', 'No lease entered.')}</p>` : v.vacant ? `<p class="small">${L(`${esc(periodLabel(S.period))}: ${v.vacant} gün boş kaldı · doluluk %${v.pct}`, `${esc(periodLabel(S.period))}: ${v.vacant} vacant days · occupancy ${v.pct}%`)}</p>${vacancyRangesHTML(p, v)}<p class="small muted">${L('Tutar yaklaşık kira kaybıdır; toplamlara girmez.', 'Amounts are estimated lost rent; not in totals.')}</p>` : `<p class="small pos">${L('Boş gün yok ✓', 'No vacant days ✓')}</p>`}</div>`
        : ''
    }`;
}

/* ---------- Belgeler ve Notlar (tek liste) ---------- */
function docsNotesView() {
  const p = propById(S.propOpen || S.propId);
  if (!p) return subBack();
  const f = S.dnFilter || 'all',
    today = todayISO(),
    next = c => occurrences(c, today, addDays(today, 800))[0] || null,
    rems = D.reminders.filter(r => r.propertyId === p.id && !r.noteId && r.active !== false && next(r)).sort((a, b) => next(a).localeCompare(next(b))),
    notes = sortNoteItems(noteItems([p]), today),
    top = notes.filter(x => x.n.pinned || noteActive(x.n, today)),
    rest = notes.filter(x => !top.includes(x)),
    docs = D.docs.filter(d => d.propertyId === p.id && !d.noteId),
    ld = leaseData(p);
  const docRow = d => {
    const ten = d.tenantId && ld.tenants.find(t => t.id === d.tenantId),
      tag = d.docType ? tenantDocLabel(d.docType) : d.kind === 'income' ? L('Gelir', 'Income') : d.txId ? L('Gider', 'Expense') : '';
    return `<div class="note-row"><div class="note-main clickable" data-dnopen="${esc(d.id)}"><div class="t document-name" data-no-i18n>📄 ${esc(d.filename)}</div><div class="s">${d.date ? fmtDate(d.date) : ''}${ten ? ' · ' + esc(ten.name) : ''}${d.status === 'cloud' || d.status === 'done' ? '' : ` · <span class="late">${L('yükleme bekliyor', 'upload pending')}</span>`}</div>${tag ? `<div class="note-tags"><span class="tag">${esc(tag)}</span></div>` : ''}</div><button class="btn small" data-dnmenu="${esc(d.id)}" aria-label="${L('Belge işlemleri', 'Document actions')}">⋯</button></div>`;
  };
  const items = [
    ...(f === 'docs' ? [] : rest.map(x => [x.n.date, noteRow(x, false)])),
    ...(f === 'notes' ? [] : docs.map(d => [d.date || '', docRow(d)])),
  ].sort((a, b) => b[0].localeCompare(a[0]));
  const chip = (k, l, n) => `<button class="chip ${f === k ? 'active' : ''}" data-dn="${k}">${l}${n ? ` · ${n}` : ''}</button>`;
  $('#view').innerHTML =
    sectionHead(p, L('Belgeler ve Notlar', 'Documents & Notes')) +
    `<div class="lease-actions dn-add"><button class="btn primary" id="noteNew">+ ${L('Not', 'Note')}</button><button class="btn primary" id="dnAdd">+ ${L('Belge', 'Document')}</button><button class="btn" id="remNewProp">+ ${L('Hatırlatma', 'Reminder')}</button></div>
    <div class="chips" id="dnFilter">${chip('all', L('Hepsi', 'All'), docs.length + notes.length)}${chip('docs', L('Belgeler', 'Documents'), docs.length)}${chip('notes', L('Notlar', 'Notes'), notes.length)}</div>
    ${f !== 'docs' && top.length ? `<div class="card note-card">${top.map(x => noteRow(x, false)).join('')}</div>` : ''}
    ${f !== 'docs' && rems.length ? `<div class="card">${rems.map(c => `<div class="due clickable" data-rem="${esc(c.id)}"><div><div class="t" data-no-i18n>⏰ ${esc(c.title)}</div><div class="s">${fmtDate(next(c))}${next(c) === today ? ' · ' + L('bugün', 'today') : ''}</div></div><span class="muted">›</span></div>`).join('')}</div>` : ''}
    ${items.length ? `<div class="card note-card">${items.map(x => x[1]).join('')}</div>` : top.length && f !== 'docs' ? '' : `<div class="card empty">${f === 'docs' ? L('Henüz belge yok', 'No documents yet') : f === 'notes' ? L('Henüz not yok', 'No notes yet') : L('Henüz belge ya da not yok', 'Nothing here yet')}</div>`}`;
  $('#subBack').onclick = subBack;
  bindNoteRows($('#view'));
  $('#noteNew').onclick = () => noteForm(p);
  $('#dnAdd').onclick = () => propertyDocumentForm(todayISO(p), p.id);
  $('#remNewProp').onclick = () => reminderForm({ propertyId: p.id });
  $$('[data-dn]').forEach(b => (b.onclick = () => ((S.dnFilter = b.dataset.dn), render())));
  $$('[data-rem]').forEach(x => (x.onclick = () => openReminder(x.dataset.rem)));
  $$('[data-dnmenu]').forEach(b => (b.onclick = () => docMenu(D.docs.find(d => d.id === b.dataset.dnmenu))));
  $$('[data-dnopen]').forEach(
    b =>
      (b.onclick = async () => {
        try {
          const d = await DB.get('docs', b.dataset.dnopen);
          await deliver(d.blob || new Blob([await downloadCloudDocument(d, d.size)], { type: d.mime }), d.filename);
        } catch (e) {
          toast(e.message, 5000);
        }
      }),
  );
}

/* ---------- İşlem bekleyenler ---------- */
/** Vadesi geçmiş bütün kalemler (12 ay sınırı yok) */
function actionNotices(asOf) {
  const out = [];
  const local = new Map(D.props.map(p=>[p.id,asOf || todayISO(p)]));
  const push = (p, date, id, label, group, extra) => {
    if (p && !p.archived && date <= local.get(p.id)) out.push({ p, date, id, label, group: p.id + '|' + group, ...extra });
  };
  for (const t of D.tx) {
    if (!t.pending || t.possibleDuplicate || t.date > local.get(t.propertyId)) continue;
    const l = t.loanId ? loanBy(t.loanId) : null;
    if (t.loanId && (!l?.notify || l.closed)) continue;
    push(propById(t.propertyId), l ? addDays(t.date, l.delay || 0) : t.type === 'in' ? addDays(t.date, 3) : t.date, t.id, l ? l.name : t.desc, t.loanId || t.recurringId || t.desc, { t, loan: l, due: t.date });
  }
  for (const r of D.recurring) {
    const today = local.get(r.propertyId);
    if (!today) continue;
    const first = addMonthKey(today.slice(0,7),-11);
    if (r.active === false) continue;
    const p = propById(r.propertyId);
    if (!p || p.archived || (r.type === 'in' && !isRental(p))) continue;
    for (const k of monthKeys(r.start || first, [r.end || '9999-12', r.leaseId ? addMonthKey(today.slice(0, 7), 1) : today.slice(0, 7)].sort()[0])) {
      const o = recurrenceAt(r, k);
      if (!o || occTaken(r, k)) continue;
      push(p, r.type === 'in' ? addDays(o.date, 3) : o.date, r.id + ':' + k, r.desc, r.leaseId ? 'rent' : r.id, { x: { r: o.r, p, key: k, dueDate: o.date }, due: o.date });
    }
  }
  for (const d of rentDebts()) push(d.p, d.due, 'debt:' + d.c.id + ':' + d.k, L(`${rentLabel(d.k)} · kalan borç`, `${rentLabel(d.k)} · still owed`), 'debt:' + d.c.id + d.k, { debt: d, due: d.due });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
/** Aynı kalemin ayları tek satırda: "Ev · HOA · 12 ay gecikmiş" */
function noticeGroupsHTML(list) {
  const groups = new Map();
  for (const n of list) groups.has(n.group) ? groups.get(n.group).push(n) : groups.set(n.group, [n]);
  return [...groups.values()]
    .map((g, i) => {
      const a = g[0],
        income = !!a.debt || (a.x?.r.type || a.t?.type) === 'in',
        amount = n => n.debt?.amount ?? n.x?.r.amount ?? n.t?.amount ?? 0;
      return `<details class="act-group" data-gi="${i}"><summary><span><b>${esc(a.p.name)}</b> · ${esc(a.label)}</span><span class="small late">${g.length > 1 ? L(`${g.length} ay gecikmiş`, `${g.length} months overdue`) : fmtDate(a.due)}</span></summary>
      <div class="act-list">${g
        .map((n, j) => `<label><input type="checkbox" checked data-act="${i}|${j}" ${n.loan ? 'disabled' : ''}><span>${fmtDate(n.due)}</span><span class="num">${fmtMoney(amount(n), a.p.currency)}</span></label>`)
        .join('')}</div>
      <div class="lease-actions"><button class="btn small" data-acthome="${esc(a.p.id)}">${L('Eve git', 'Open home')}</button>${a.x?.r.leaseId || a.debt ? `<button class="btn small" data-actrent="${i}">${L('Kısmen / yatmadı', 'Partly / not paid')}</button>` : ''}${a.loan ? `<button class="btn small primary" data-actloan="${esc(a.loan.id)}">${L('Taksitleri onayla', 'Confirm instalments')}</button>` : `<button class="btn small primary" data-actok="${i}">${income ? L('İşaretliler yattı', 'Mark received') : L('İşaretliler ödendi', 'Mark paid')}</button>`}</div></details>`;
    })
    .join('');
}
function bindNoticeGroups(list) {
  const groups = new Map();
  for (const n of list) groups.has(n.group) ? groups.get(n.group).push(n) : groups.set(n.group, [n]);
  const arr = [...groups.values()];
  $$('[data-acthome]').forEach(b => (b.onclick = () => openProperty(b.dataset.acthome)));
  $$('[data-actloan]').forEach(b => (b.onclick = () => ((l => l && loanBulk(propById(l.propertyId), l))(loanBy(b.dataset.actloan)))));
  $$('[data-actrent]').forEach(
    b =>
      (b.onclick = () => {
        const g = arr[+b.dataset.actrent],
          n = g.find((_, j) => $(`[data-act="${b.dataset.actrent}|${j}"]`)?.checked) || g[0];
        n.debt ? rentForm(n.p, n.debt.c, n.debt.k) : rentForm(n.p, n.x.r.lease, n.x.key);
      }),
  );
  $$('[data-actok]').forEach(
    b =>
      (b.onclick = async () => {
        const g = arr[+b.dataset.actok].filter((_, j) => $(`[data-act="${b.dataset.actok}|${j}"]`)?.checked);
        if (!g.length) return toast(L('İşaretli satır yok.', 'Nothing ticked.'));
        b.disabled = true;
        b.textContent = L('Kaydediliyor…', 'Saving…');
        try {
          for (const n of g) if (n.t) await confirmTx(n.t, { silent: true });
          for (const n of g) if (n.debt) await rentPayDebt(n.p, n.debt.c, n.debt.k, n.debt.amount, todayISO(n.p));
          const z = await saveOccurrences(g.filter(n => n.x).map(n => n.x));
          toast(L(`${g.length} kayıt onaylandı`, `${g.length} entries confirmed`) + (z.noRate ? L(` · ${z.noRate} kur arka planda tamamlanacak`, ` · ${z.noRate} rates pending`) : ''), 4000);
        } catch (e) {
          toast(e.message, 5000);
        }
        render();
      }),
  );
}

/* ---------- Dosya seçme kutuları: Türkçe ve hizalı ---------- */
function dressFileInputs(root) {
  $$('input[type="file"].inp:not([data-dressed])', root).forEach(i => {
    i.dataset.dressed = '1';
    const box = document.createElement('span');
    box.className = 'filebox';
    i.replaceWith(box);
    const btn = document.createElement('span'),
      name = document.createElement('span');
    btn.className = 'fb-btn';
    btn.textContent = L('Dosya seç', 'Choose file');
    name.className = 'fb-name';
    name.dataset.noI18n = '';
    const show = () => {
      const f = [...i.files];
      name.textContent = !f.length ? L('seçilmedi', 'none') : f.length === 1 ? f[0].name : L(`${f.length} dosya`, `${f.length} files`);
      box.classList.toggle('has', !!f.length);
    };
    i.addEventListener('change', show);
    box.append(btn, name, i);
    show();
  });
}
/** init()'ten çağrılır: sonradan açılan form ve pencerelerdeki kutular da giydirilir */
const watchFileInputs = () => new MutationObserver(() => dressFileInputs(document)).observe(document.body, { childList: true, subtree: true });
