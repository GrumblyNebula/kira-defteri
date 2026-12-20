'use strict';
/*
 * Kredi ödemelerini taksit numarasına (seq) bağlama.
 *
 * Her onaylı kredi ödemesi `seq` alanında kaçıncı taksit olduğunu taşır (1'den başlar).
 * Plan motoru (mortgage.js) ödemeyi önce seq ile eşleştirir; seq'i olmayan eski kayıtlar
 * için vade tarihine (`due`) bakar. Böylece kredinin ödeme günü, ilk taksit tarihi ya da
 * takvimi değişse de ödemeler taksitlerinden kopmaz.
 */

const LOAN_MATCH_DAYS = 15; // eski kayıtları en yakın vadeye bağlarken izin verilen gün farkı
const LEGACY_MATCH_DAYS = 10; // bağlanmamış gider kaydını açık taksite önerirken gün farkı
const LEGACY_MATCH_RATIO = 0.03; // tutar farkı toleransı (%3)

const dayDiff = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;

/** Plandaki satırı ödemeye göre bul: önce taksit numarası, yoksa vade tarihi. */
function loanRowFor(rows, t) {
  if (t.seq) return rows.find(x => x.i === t.seq - 1);
  return rows.find(x => x.date === t.due);
}

/** Taksit açıklaması: "Kredi adı · 12/120" */
const loanDesc = (l, seq) => `${l.name} · ${seq}/${l.n}`;

/** Sadece takvimden üretilen vade tarihleri (ödemelerden bağımsız). */
function loanScheduleDates(l) {
  return Mortgage.plan(l, []).rows;
}

/**
 * Eski kayıtlara taksit numarası ver (bir kerelik geçiş).
 * Önce vade tarihi birebir tutanlar, sonra en yakın vadeye (±15 gün) bağlananlar.
 * Hiçbir vadeye yakın olmayan kayıt numarasız kalır; "Taksitler ve tarihler"de uyarı olarak çıkar.
 */
function loanAssignSeqChanges() {
  const changes = [];
  for (const l of D.loans) {
    const list = paid(l);
    if (!list.some(t => !t.seq)) continue;
    let rows;
    try {
      rows = loanScheduleDates(l);
    } catch {
      continue;
    }
    const taken = new Set(list.filter(t => t.seq).map(t => t.seq));
    const open = list.filter(t => !t.seq).sort((a, b) => (a.due || a.date).localeCompare(b.due || b.date));
    // 1) birebir vade eşleşmesi
    const rest = [];
    for (const t of open) {
      const x = rows.find(r => r.date === t.due && !taken.has(r.i + 1));
      if (x) {
        taken.add(x.i + 1);
        changes.push({ ...t, seq: x.i + 1, desc: loanDesc(l, x.i + 1), updatedAt: Date.now() });
      } else rest.push(t);
    }
    // 2) en yakın boş vade
    for (const t of rest) {
      const ref = t.due || t.date;
      let best = null;
      for (const x of rows) {
        if (taken.has(x.i + 1)) continue;
        const d = Math.min(dayDiff(x.date, ref), dayDiff(x.scheduled || x.date, t.date));
        if (d <= LOAN_MATCH_DAYS && (!best || d < best.d)) best = { x, d };
      }
      if (!best) continue;
      taken.add(best.x.i + 1);
      changes.push({
        ...t,
        seq: best.x.i + 1,
        due: best.x.date,
        desc: loanDesc(l, best.x.i + 1),
        updatedAt: Date.now(),
      });
    }
  }
  return changes;
}

/**
 * Kredi ayarı değişince ödenmiş taksitleri yeni plana taşı.
 * - Vade tarihi yeni plandaki aynı numaralı taksitin tarihine geçer.
 * - Ödeme tarihi eski planın otomatik tarihiyle aynıysa yeni otomatik tarihe geçer
 *   (elle girilmiş gerçek ödeme tarihlerine dokunulmaz).
 * - Taksit tutarı değiştiyse, eski tutarla kaydedilmiş ve bankayla doğrulanmamış
 *   ödemelerin tutarı yeni tutara düzeltilir (onayla).
 */
function loanRelinkChanges(oldLoan, newLoan) {
  const list = paid(oldLoan).filter(t => t.seq);
  if (!list.length) return { moved: [], amount: [] };
  const oldRows = plans.get(oldLoan.id)?.rows || loanScheduleDates(oldLoan);
  const newRows = loanScheduleDates(newLoan);
  const today = todayISO();
  const amountChanged = Math.abs((oldLoan.bank || 0) - (newLoan.bank || 0)) > 0.004;
  const moved = [],
    amount = [];
  for (const t of list) {
    const nx = newRows.find(x => x.i === t.seq - 1);
    if (!nx) continue;
    const ox = oldRows.find(x => x.i === t.seq - 1);
    const rec = { ...t };
    let touched = false;
    if (rec.due !== nx.date) {
      rec.due = nx.date;
      touched = true;
    }
    const autoDate = ox && (rec.date === (ox.scheduled || ox.date) || rec.date === ox.date);
    const newDate = nx.scheduled || nx.date;
    if (autoDate && rec.date !== newDate && newDate <= today) {
      rec.date = newDate;
      if (!rec.rateManual) Object.assign(rec, { rate: null, rateDate: '', rateSource: '', rateEst: false });
      touched = true;
    }
    if (rec.desc !== loanDesc(newLoan, t.seq)) {
      rec.desc = loanDesc(newLoan, t.seq);
      touched = true;
    }
    if (
      amountChanged &&
      rec.interestVerified !== true &&
      Math.abs(rec.amount - (oldLoan.bank || 0)) < 0.005
    ) {
      rec.amount = newLoan.bank;
      amount.push(rec.id);
      touched = true;
    }
    if (touched) moved.push({ ...rec, updatedAt: Date.now() });
  }
  return { moved, amount };
}

/** Taksitler ve tarihler bölümü için tutarsızlıkları bul. */
function loanReconcile(p, l) {
  const rows = plans.get(l.id)?.rows || [];
  const list = paid(l);
  const today = todayISO();
  const bySeq = new Map();
  for (const t of list) if (t.seq) bySeq.set(t.seq, [...(bySeq.get(t.seq) || []), t]);
  const dupes = [...bySeq.entries()]
    .filter(([, a]) => a.length > 1)
    .map(([seq, items]) => ({ seq, items: items.sort((a, b) => a.date.localeCompare(b.date)) }));
  const orphans = list.filter(t => !loanRowFor(rows, t));
  const used = new Set();
  const unpaid = rows.filter(x => !x.actual && x.amount > 0 && (x.scheduled || x.date) <= today);
  const legacy = D.tx
    .filter(
      t =>
        !t.loanId &&
        !t.pending &&
        !t.sharedId &&
        t.type === 'out' &&
        t.propertyId === p.id &&
        historicalLoanCategories.has(t.category),
    )
    .sort((a, b) => a.date.localeCompare(b.date));
  const candidates = [];
  for (const t of legacy) {
    let best = null;
    for (const x of unpaid) {
      if (used.has(x.i)) continue;
      const d = dayDiff(x.scheduled || x.date, t.date);
      const ok = Math.abs(t.amount - x.amount) <= Math.max(0.02, x.amount * LEGACY_MATCH_RATIO);
      if (ok && d <= LEGACY_MATCH_DAYS && (!best || d < best.d)) best = { x, d };
    }
    if (best) {
      used.add(best.x.i);
      candidates.push({ t, x: best.x });
    }
  }
  const paired = new Set(candidates.map(c => c.t.id));
  // Bağlanmamış ve hiçbir açık taksite denk gelmeyen eski kredi kayıtları (ör. yanlış tarihli fazla kayıt)
  const strays = legacy.filter(t => !paired.has(t.id) && !t.loanAdjustment);
  return { dupes, orphans, candidates, strays, unpaid: unpaid.filter(x => !used.has(x.i)) };
}

/** Bağlanmamış eski gider kayıtlarını taksitlere bağla (tutar planın tutarına düzeltilir). */
async function loanLinkCandidates(p, l, pairs) {
  const records = pairs.map(({ t, x }) => {
    const rec = paymentRecord(p, l, x, t, {
      date: t.date,
      amount: x.amount,
      interest: x.estInterest,
      verified: false,
      legacy: t,
    });
    if (Math.abs(t.amount - x.amount) > 0.004) rec.previousAmount = t.amount;
    return rec;
  });
  const result = Mortgage.plan(l, [...paid(l), ...records]);
  for (const rec of records) {
    const x = loanRowFor(result.rows, rec);
    if (!x) continue;
    rec.interest = x.estInterest;
    rec.principal = Mortgage.round(rec.amount - rec.interest);
    rec.closing = x.balance;
    rec.estimate = x.estInterest;
  }
  await DB.insertAll('tx', records, { replace: true });
  await loadAll();
  Sync.schedule();
}

/** "Taksitler ve tarihler" üst bölümü: eşleştirme gereken kayıtlar. */
function loanReconcileHTML(p, l, r) {
  const money = n => fmtMoney(n, p.currency);
  const parts = [];
  if (r.candidates.length) {
    const diff = r.candidates.filter(c => Math.abs(c.t.amount - c.x.amount) > 0.004).length;
    parts.push(`<div class="rec-block"><h4>${mt('Bağlanmamış eski ödemeler|Unlinked earlier payments')} · ${r.candidates.length}</h4>
      <p class="small muted">${mt('Bu gider kayıtları açık taksitlere denk geliyor.|These expense entries match open instalments.')}${diff ? ' ' + L(`${diff} kaydın tutarı plandan biraz farklı; bağlanınca plandaki tutara düzeltilir.`, `${diff} differ slightly in amount; they will be corrected to the planned amount.`) : ''}</p>
      <div class="rec-list">${r.candidates
        .slice(0, 6)
        .map(
          c =>
            `<div class="rec-row"><span>${fmtDate(c.t.date)} · ${money(c.t.amount)}</span><span class="muted">→ ${c.x.i + 1}. ${mt('taksit|instalment')} · ${money(c.x.amount)}</span></div>`,
        )
        .join('')}${r.candidates.length > 6 ? `<div class="small muted">+${r.candidates.length - 6}</div>` : ''}</div>
      ${mb('recLinkAll', 'Hepsini bağla|Link all', 'primary')}</div>`);
  }
  if (r.dupes.length)
    parts.push(`<div class="rec-block"><h4>${mt('Aynı taksite iki ödeme|Two payments for one instalment')} · ${r.dupes.length}</h4>
      <p class="small muted">${mt('Fazla olanı silin.|Delete the extra one.')}</p>
      ${r.dupes
        .map(
          d =>
            `<div class="rec-sub">${d.seq}. ${mt('taksit|instalment')}</div>${d.items
              .map(
                t =>
                  `<div class="rec-row"><span>${fmtDate(t.date)} · ${money(t.amount)}</span><button class="btn small" data-recdel="${esc(t.id)}">${mt('Sil|Delete')}</button></div>`,
              )
              .join('')}`,
        )
        .join('')}</div>`);
  if (r.orphans.length) {
    const opts = r.unpaid
      .map(x => `<option value="${x.i + 1}">${x.i + 1}. · ${fmtDate(x.scheduled || x.date)}</option>`)
      .join('');
    parts.push(`<div class="rec-block"><h4>${mt('Hiçbir taksite denk gelmeyen ödemeler|Payments matching no instalment')} · ${r.orphans.length}</h4>
      <p class="small muted">${mt('Yanlış girilmiş olabilir. Bir taksite bağlayın ya da silin.|Possibly entered by mistake. Link to an instalment or delete.')}</p>
      ${r.orphans
        .map(
          t =>
            `<div class="rec-row"><span>${fmtDate(t.date)} · ${money(t.amount)}</span><span class="rec-act">${opts ? `<select class="inp small" data-recseq="${esc(t.id)}"><option value="">${mt('Taksit seç|Pick')}</option>${opts}</select>` : ''}<button class="btn small" data-recdel="${esc(t.id)}">${mt('Sil|Delete')}</button></span></div>`,
        )
        .join('')}</div>`);
  }
  if (r.strays.length)
    parts.push(`<div class="rec-block"><h4>${mt('Hiçbir taksite denk gelmeyen eski kayıtlar|Earlier entries matching no instalment')} · ${r.strays.length}</h4>
      <p class="small muted">${mt('Krediye bağlı değil ve açık bir taksitle eşleşmiyor. Fazlaysa silin; gerçek bir ödemeyse olduğu gibi bırakın.|Not linked and matching no open instalment. Delete if extra; leave if it is a real payment.')}</p>
      ${r.strays
        .map(
          t =>
            `<div class="rec-row"><span>${fmtDate(t.date)} · ${money(t.amount)}<span class="small muted" style="display:block">${esc(t.desc || '')}</span></span><button class="btn small" data-recdel="${esc(t.id)}">${mt('Sil|Delete')}</button></div>`,
        )
        .join('')}</div>`);
  if (!parts.length) return '';
  return `<section class="rec-panel" id="ml_reconcile"><h3>${mt('Eşleştirme gerekiyor|Needs matching')}</h3>${parts.join('')}</section>`;
}

/** Eşleştirme bölümündeki düğmeleri bağla. */
function loanReconcileBind(root, p, l, r, reopen) {
  const btn = $('#ml_recLinkAll', root);
  if (btn)
    btn.onclick = async () => {
      if (
        !confirm(
          L(
            `${r.candidates.length} eski ödeme taksitlere bağlansın mı?`,
            `Link ${r.candidates.length} earlier payments to instalments?`,
          ),
        )
      )
        return;
      await loanLinkCandidates(p, l, r.candidates);
      reopen();
    };
  $$('[data-recdel]', root).forEach(
    b =>
      (b.onclick = async () => {
        const t = D.tx.find(x => x.id === b.dataset.recdel);
        if (!t || !confirm(L(`${fmtDate(t.date)} tarihli ödeme silinsin mi?`, `Delete the payment of ${fmtDate(t.date)}?`)))
          return;
        await softDelete('tx', t);
        await loadAll();
        Sync.schedule();
        reopen();
      }),
  );
  $$('[data-recseq]', root).forEach(
    s =>
      (s.onchange = async () => {
        const t = D.tx.find(x => x.id === s.dataset.recseq),
          seq = +s.value;
        if (!t || !seq) return;
        const x = (plans.get(l.id)?.rows || []).find(y => y.i === seq - 1);
        if (!x) return;
        await save('tx', { ...t, seq, due: x.date, desc: loanDesc(l, seq), updatedAt: Date.now() });
        reopen();
      }),
  );
}

/* ---------------- Faiz birimi (aylık / yıllık) ----------------
 * İç hesap: sabit taksitli kredide aylık %, değişken kredide yıllık %.
 * Kullanıcı her kredi için giriş/gösterim birimini seçer: 'm' (aylık) ya da 'y' (yıllık nominal = aylık × 12).
 */
function rateUnit(l) {
  if (l.rateUnit === 'm' || l.rateUnit === 'y') return l.rateUnit;
  return loanModel(l) === 'annuity' ? 'm' : 'y';
}
/** İç değeri (annuity: aylık, variable: yıllık) yıllık ve aylık olarak döndür. */
function rateBoth(l, internal) {
  const v = +internal || 0;
  return loanModel(l) === 'annuity' ? { m: v, y: v * 12 } : { m: v / 12, y: v };
}
const fmtRate = v => '%' + (+v).toLocaleString(I18N.locale(), { maximumFractionDigits: 4 });
/** "%1,29 aylık · %15,48 yıllık" — seçili birim önce */
function rateLabel(l, internal) {
  const b = rateBoth(l, internal),
    u = rateUnit(l),
    m = fmtRate(b.m) + mt(' aylık| monthly'),
    y = fmtRate(b.y) + mt(' yıllık| annual');
  return u === 'm' ? `${m} · <span class="muted">${y}</span>` : `${y} · <span class="muted">${m}</span>`;
}
/** Kullanıcının girdiği oranı (seçili birimde) iç değere çevir */
function rateFromUnit(model, unit, value) {
  if (value === null || value === undefined || isNaN(value)) return value;
  if (model === 'annuity') return unit === 'y' ? value / 12 : value;
  return unit === 'm' ? value * 12 : value;
}
function rateToUnit(model, unit, internal) {
  if (internal === '' || internal === null || internal === undefined) return '';
  const v = +internal;
  if (model === 'annuity') return unit === 'y' ? +(v * 12).toFixed(6) : v;
  return unit === 'm' ? +(v / 12).toFixed(6) : v;
}
const RATE_UNITS = { m: 'Aylık|Monthly', y: 'Yıllık|Annual' };
