'use strict';
async function localCheckpoint() {
  if (await DB.get('meta', 'before0112')) return;
  const snapshot = await Sync.snapshot();
  if (snapshot.props.length || snapshot.tx.length)
    await DB.put('meta', { id: 'before0112', snapshot, at: Date.now() });
}
function validateBackup(data) {
  // Hata hangi kayıtta, adıyla söylenir ("Ev · sözleşme 01.09.2022")
  let where = '';
  const names = new Map((Array.isArray(data?.props) ? data.props : []).filter(Boolean).map(p => [p.id, p.name]));
  const STORES = {
    props: L('mülk', 'property'),
    recurring: L('tekrarlayan', 'recurring'),
    loans: L('kredi', 'loan'),
    docs: L('belge', 'document'),
    tx: L('kayıt', 'entry'),
    reminders: L('hatırlatma', 'reminder'),
  };
  const bad = detail => {
    const at = [where, detail].filter(Boolean).join(' · ');
    throw Error(
      at
        ? L(`Veride hatalı kayıt var: ${at}`, `Invalid record: ${at}`)
        : L('Geçersiz yedek. İçerik, tarih veya tutar hatalı.', 'Invalid backup. Check structure, dates and amounts.'),
    );
  };
  if (!data || data.app !== 'kira-defteri' || !Array.isArray(data.props) || !Array.isArray(data.tx)) bad();
  for (const s of ['props', 'recurring', 'loans', 'docs', 'tx', 'reminders']) {
    const set = new Set(),
      list = data[s] === undefined ? [] : data[s];
    if (!Array.isArray(list)) bad();
    for (const x of list) {
      where = !x
        ? STORES[s]
        : s === 'props'
          ? String(x.name || x.id).slice(0, 60)
          : [names.get(x.propertyId), STORES[s], x.desc || x.title || x.name || x.filename, Mortgage.valid(x.date) ? fmtDate(x.date) : '']
              .filter(Boolean)
              .join(' · ')
              .slice(0, 140);
      if (
        !x ||
        typeof x.id !== 'string' ||
        !/^[\w-]{1,128}$/.test(x.id) ||
        set.has(x.id) ||
        (x.updatedAt != null && !Number.isFinite(x.updatedAt))
      )
        bad();
      set.add(x.id);
      if (x.deleted) continue;
      if (
        s === 'props' &&
        (typeof x.name !== 'string' || !x.name.trim() || !['TRY', 'USD', 'AUD'].includes(x.currency))
      )
        bad();
      if (s === 'props') validatePropertyHistory(x, bad);
      if (s === 'loans') {
        Mortgage.check(x);
        if (!Mortgage.valid(x.track)) bad();
      }
      if (['tx', 'reminders'].includes(s) && !Mortgage.valid(x.date)) bad();
      if (
        s === 'recurring' &&
        ([x.start, x.end].some(v => v && !Mortgage.valid(v + '-01')) ||
          (x.start && x.end && x.start > x.end) ||
          (x.freq != null && !['month', 'year'].includes(x.freq)) ||
          (x.steps != null &&
            (!Array.isArray(x.steps) ||
              x.steps.some(y => !y || !Mortgage.valid(y.from + '-01') || !Number.isFinite(y.amount) || y.amount < 0))))
      )
        bad();
      if (
        ['recurring', 'tx'].includes(s) &&
        ((x.amount !== null && (!Number.isFinite(x.amount) || x.amount < 0)) ||
          !['in', 'out', 'foreign-tax'].includes(x.type))
      )
        bad();
      if (
        s === 'tx' &&
        x.loanId &&
        (!Mortgage.valid(x.due) ||
          ![x.interest, x.principal, x.closing].every(Number.isFinite) ||
          Math.abs(x.interest + x.principal - x.amount) > 0.005)
      )
        bad();
      if (s === 'docs' && x.blob) bad();
    }
  }
}
function financeSummary(v) {
  const values = {},
    errors = [];
  for (const p of D.props) {
    const g = (values[p.currency] ??= { assets: 0, debt: 0, count: 0 });
    const valuation = valueRows(p).at(-1)?.amount ?? p.valuation;
    if (valuation > 0) {
      g.assets = Money.add(g.assets, valuation);
      g.count++;
    }
    for (const l of D.loans.filter(l => l.propertyId === p.id && !l.closed)) {
      const a = paid(l).sort((x, y) => x.due.localeCompare(y.due)),
        z = plans.get(l.id);
      g.debt = Money.add(g.debt, loanDebt(l));
      if (z?.error) {
        errors.push(p.name + ' · ' + z.error);
        continue;
      }
      if (z.remaining > 1)
        errors.push(
          `${p.name} · ${l.name} · ${mt('Plan sonunda borç kalıyor|Balance at maturity')} ${fmtMoney(z.remaining, p.currency)}`,
        );
      if (
        D.recurring.some(
          r =>
            r.active !== false &&
            r.propertyId === p.id &&
            r.category?.startsWith('Kredi') &&
            (!r.end || r.end >= l.track.slice(0, 7)),
        )
      )
        errors.push(
          `${p.name} · ${mt('Kredi tekrarı var, çift kaydı kontrol edin|Check duplicate loan recurrence')}`,
        );
      if (z.checks?.some(c => Math.abs(c.diff) > 0.02))
        errors.push(p.name + ' · ' + mt('Banka bakiyesi farklı|Bank balance differs'));
      if (a.some(t => Math.abs(t.amount - t.expected) > 0.01))
        errors.push(`${p.name} · ${mt('Taksit farkı var|Payment differs from plan')}`);
    }
  }
  const rows = Object.entries(values).filter(([, g]) => g.count || g.debt);
  if (!rows.length) return;
  const box = document.createElement('section');
  box.className = 'card mlcard';
  box.innerHTML =
    `<h3>${mt('Gayrimenkul portföyü|Property portfolio')}</h3>` +
    rows
      .map(
        ([c, g]) =>
          ms('Değer|Value', fmtMoney(g.assets, c)) +
          ms('Güncel tahmini borç|Estimated current debt', fmtMoney(g.debt, c)) +
          ms(
            'Net|Equity',
            g.count === D.props.filter(p => p.currency === c).length
              ? fmtMoney(g.assets - g.debt, c)
              : mt('Değer eksik|Missing valuation'),
          ),
      )
      .join('') +
    errors.map(x => `<p class="small late">${esc(x)}</p>`).join('');
  v.append(box);
}
async function syncBaseline(data, compare = false) {
  const c = PCloud.conf,
    key = 'baseline-' + c.uid + '-' + c.folderId;
  const hash = x => strHash(JSON.stringify(x)),
    index = {};
  const stores = ['props', 'recurring', 'tx', 'loans', 'reminders'];
  for (const s of stores) for (const r of data[s] || []) index[s + '/' + r.id] = hash(r);
  if (!compare) return DB.put('meta', { id: key, index });
  const prev = await DB.get('meta', key);
  if (!prev) return;
  const conflicts = [];
  for (const s of stores)
    for (const r of await DB.all(s)) {
      const k = s + '/' + r.id,
        h = hash(r);
      if (index[k] !== undefined && index[k] !== h && prev.index[k] !== h && prev.index[k] !== index[k])
        conflicts.push({ s, id: r.id, local: r, remote: data[s].find(x => x.id === r.id) });
    }
  if (!conflicts.length) return;
  const id = 'conflicts-' + Date.now();
  await DB.put('meta', { id, conflicts });
  await DB.put('meta', { id: 'conflictsLast', key: id });
  toast(
    mt('Eşitleme farkları kaydedildi. Ayarlar’dan indirin.|Sync differences saved. Download in Settings.'),
    7000,
  );
}
async function exportLocalCopy(id) {
  let data = await DB.get('meta', id);
  if (id === 'conflictsLast' && data) data = await DB.get('meta', data.key);
  if (!data) return toast(mt('Kayıt yok|No records'));
  return deliver(
    new Blob([JSON.stringify(data.snapshot || data, null, 2)], { type: 'application/json' }),
    id + '.json',
  );
}

function periodRange(kind, year) {
  return kind === 'fy'
    ? { start: year - 1 + '-07-01', end: year + '-06-30' }
    : { start: year + '-01-01', end: year + '-12-31' };
}
function isPeriodLocked(propertyId, date) {
  if (!date) return false;
  const p = D.props.find(p => p.id === propertyId);
  return !!p?.taxLocks?.some(lock => date >= lock.start && date <= lock.end);
}
async function guardEntries(records, restore = false) {
  for (const r of records) {
    const old = await DB.get('tx', r.id);
    if (
      (!restore || old) &&
      (isPeriodLocked(r.propertyId, r.date) || (old && isPeriodLocked(old.propertyId, old.date)))
    ) {
      // Identical data from sync can safely be skipped by the merge.
      if (old && JSON.stringify({ ...old, updatedAt: 0 }) === JSON.stringify({ ...r, updatedAt: 0 }))
        continue;
      throw Error(
        mt(
          'Vergi dönemi kilitli. Önce Vergi ekranından kilidi açın.|Tax period is locked. Unlock it in Tax first.',
        ),
      );
    }
  }
}
async function financeCommit(loan, records) {
  await guardEntries(records);
  await new Promise((resolve, reject) => {
    const tx = DB.db.transaction(['loans', 'tx'], 'readwrite');
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || Error('Transaction failed'));
    tx.objectStore('loans').put(loan);
    for (const r of records) tx.objectStore('tx').put(normalizeMoney('tx', r));
  });
  if (loan.deleted || records.some(r => r.deleted)) await purgeOrphanDocs();
  FX.schedule();
  await loadAll();
  Sync.schedule();
  GoogleRem.schedule();
}
function taxLockControls(properties, kind, year) {
  const { start, end } = periodRange(kind, year),
    locked = properties.filter(p => p.taxLocks?.some(x => x.start === start && x.end === end));
  return `<div class="row"><button id="taxLock" class="btn" ${properties.length && end < todayISO() ? '' : 'disabled'}>${mt('Dönemi kilitle|Lock period')}</button><button id="taxUnlock" class="btn" ${locked.length ? '' : 'disabled'}>${mt('Kilidi aç|Unlock')}</button><span class="muted small">${locked.length}/${properties.length} ${mt('mülk kilitli|properties locked')}</span></div><p class="small muted">${mt('Kilit, seçilen mülklerin gerçekleşen kayıtları ve kurlarını korur. Yalnız bitmiş dönemler kilitlenebilir.|Lock protects recorded transactions and rates for selected homes; completed periods only.')}</p>`;
}
function bindTaxLock(properties, kind, year) {
  const { start, end } = periodRange(kind, year);
  async function change(lock) {
    if (!properties.length || (lock && end >= todayISO())) return;
    if (
      !confirm(
        lock
          ? mt(
              'Seçilen evlerin dönem kayıtları düzenlemeye kapatılsın mı?|Lock selected properties for this period?',
            )
          : mt('Seçilen dönem yeniden düzenlenebilir olacak. Devam?|Allow editing this period again?'),
      )
    )
      return;
    const records = properties.map(p => ({
      ...p,
      taxLocks: [
        ...(p.taxLocks || []).filter(x => x.start !== start || x.end !== end),
        ...(lock ? [{ start, end }] : []),
      ],
      updatedAt: Date.now(),
    }));
    await DB.insertAll('props', records, { replace: true });
    await loadAll();
    Sync.schedule();
    render();
  }
  $('#taxLock').onclick = () => change(true).catch(e => toast(e.message, 5000));
  $('#taxUnlock').onclick = () => change(false).catch(e => toast(e.message, 5000));
}
