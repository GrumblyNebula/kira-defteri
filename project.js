/* Projeksiyonlar (v0.43): Mortgage ve Amortisman sayfalarının altındaki deneme alanları.
   Hiçbiri kayıt değiştirmez; kaydırıcıların yeri yalnız uygulama açıkken hatırlanır. */
'use strict';
const PJ = { loan: new Map(), am: new Map(), pick: {} };
const PJ_C = { base: 'var(--muted)', now: 'var(--flow)', ok: 'var(--in)', value: '#9174d4', bad: 'var(--cost)' };
const pjNum = (v, d = 2) => inTxt(Math.round(v * 10 ** d) / 10 ** d);
/** Para kutusu: "3.500" ve "3,500" üç bin beş yüzdür (parseAmount bunları 3,5 okur), "3,500.50" da kabul */
const pjAmt = t => {
  const s = String(t ?? '').replace(/\s/g, '');
  if (/^[1-9]\d{0,2}(\.\d{3})+$|^[1-9]\d{0,2}(,\d{3})+$/.test(s)) return +s.replace(/[.,]/g, '');
  return parseAmount(/^\d{1,3}(,\d{3})+\.\d*$/.test(s) ? s.replace(/,/g, '') : s);
};
const pjMoney = (v, cur) => fmtMoney(Math.round(v), cur).replace(/[,.]00(?=\D*$)/, '');
const pjShort = (v, cur) => {
  const a = Math.abs(v),
    f = (x, s) => `${(x).toLocaleString(I18N.lang === 'en' ? 'en-AU' : 'tr-TR', { maximumFractionDigits: x < 10 ? 1 : 0 })}${s}`;
  return (a >= 1e9 ? f(v / 1e9, L(' mr', 'bn')) : a >= 1e6 ? f(v / 1e6, L(' mn', 'm')) : a >= 1e3 ? f(v / 1e3, L(' b', 'k')) : f(v, '')) + (CURS[cur]?.sym ? ' ' + CURS[cur].sym : cur === 'XAU' ? ' gr' : '');
};
const pjSpan = m => {
  m = Math.max(0, Math.round(m));
  const y = Math.floor(m / 12),
    r = m % 12;
  return [y ? L(`${y} yıl`, `${y} yr`) : '', r || !y ? L(`${r} ay`, `${r} mo`) : ''].filter(Boolean).join(' ');
};
const pjMonths = (a, b) => mIdx(b) - mIdx(a);
/** Kaydırıcı + elle giriş satırı */
function pjSlider(k, label, { min = 0, max, step, value, txt, extra = '', type = 'text', off = false }) {
  return `<div class="pj-row${off ? ' off' : ''}" data-pjrow="${k}"><div class="spread"><span class="pj-lab">${label}</span><span class="pj-in">${extra}<input class="inp" id="pj_${k}" type="${type}" ${type === 'text' ? 'inputmode="decimal" autocomplete="off" enterkeyhint="done"' : ''} value="${esc(txt)}" aria-label="${esc(label.replace(/<[^>]+>/g, ''))}" ${off ? 'disabled' : ''}></span></div><input type="range" id="pjs_${k}" min="${min}" max="${max}" step="${step}" value="${value}" aria-label="${esc(label.replace(/<[^>]+>/g, ''))}" ${off ? 'disabled' : ''}></div>`;
}
const pjStep = v => {
  const e = 10 ** Math.floor(Math.log10(Math.max(1, v) / 100));
  return Math.max(1, v / 100 / e >= 5 ? 5 * e : v / 100 / e >= 2 ? 2 * e : e);
};
/** Yazarken imleç kaybolmasın: yalnız odakta olmayan kutuları tazele */
function pjPut(root, k, txt, range, max) {
  const i = $('#pj_' + k, root),
    r = $('#pjs_' + k, root);
  if (i && document.activeElement !== i) i.value = txt;
  if (r) {
    if (max !== undefined) r.max = max;
    const base = +(r.dataset.max ||= r.max);
    if (+r.max < range) r.max = Math.ceil(range * 1.25);
    // Yanlışlıkla yazılan dev tutardan sonra kaydırıcı eski aralığına dönsün
    else if (r.dataset.hold !== '1' && +r.max > base && +r.max > range * 4) r.max = Math.max(base, Math.ceil(range * 1.25));
    if (r.dataset.hold !== '1') r.value = range;
  }
}
function pjBind(root, k, onRange, onText) {
  const r = $('#pjs_' + k, root),
    i = $('#pj_' + k, root);
  if (r) {
    r.oninput = () => {
      r.dataset.hold = '1';
      document.activeElement?.blur?.();
      onRange(+r.value);
    };
    r.onchange = r.onpointerup = () => (r.dataset.hold = '');
  }
  if (i) {
    i.oninput = () => onText(i.value, false);
    i.onchange = () => onText(i.value, true);
    // Süslü parantez şart: false dönen onkeydown her tuşu iptal eder (0.44.1'de elle yazılamıyordu)
    i.onkeydown = e => {
      if (e.key === 'Enter') i.blur();
    };
  }
}
/** Kutuya dokununca içindeki sayı seçilir, yazılan onun yerine geçer; çıkınca kutu hesaptaki değeri gösterir */
function pjTyping(root, redraw) {
  const box = e => e.target.matches('input.inp:not([type=month])');
  root.addEventListener('focusin', e => box(e) && setTimeout(() => document.activeElement === e.target && e.target.setSelectionRange(0, e.target.value.length), 30));
  root.addEventListener('focusout', e => e.target.matches('.pj-in .inp') && redraw());
}
/** Yatık tam ekran (sözleşme geçmişindeki çerçeveyle aynı). paint(kutu, W, H, turn) çizer */
function pjFull(title, paint) {
  closeTimelineFull();
  const el = document.createElement('div');
  el.id = 'tlFullView';
  el.className = 'pj-full';
  el.setAttribute('role', 'dialog');
  document.body.append(el);
  document.body.classList.add('tl-open');
  const draw = () => {
    const turn = innerHeight > innerWidth,
      W = turn ? innerHeight : innerWidth,
      H = turn ? innerWidth : innerHeight;
    el.innerHTML = `<div class="tl-stage${turn ? ' turn' : ''}" style="width:${W}px;height:${H}px"><div class="tl-fhead"><button type="button" class="back-btn" id="tlBack">‹ ${L('Geri', 'Back')}</button><b>${esc(title)}</b><span></span></div><div class="pj-fbody"></div></div>`;
    $('#tlBack', el).onclick = closeTimelineFull;
    const b = $('.pj-fbody', el);
    paint(b, b.clientWidth, b.clientHeight, turn);
  };
  TL.full = true;
  TL.onsize = draw;
  addEventListener('resize', draw);
  draw();
}
/** Dokunulan noktanın kutu içindeki yatay yeri (0–1); çevrilmiş ekranda da doğru */
const pjFrac = (el, e) => {
  const r = el.getBoundingClientRect(),
    turned = !!el.closest('.tl-stage.turn');
  return turned ? (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width;
};
/** Yıl çizgileri */
function pjYears(from, months, X, H, pb) {
  const y0 = +from.slice(0, 4),
    n = months / 12,
    every = [1, 2, 5, 10, 20].find(s => n / s <= 7) || 25;
  let g = '';
  for (let y = y0 + 1; ; y++) {
    const m = mIdx(y + '-01') - mIdx(from);
    if (m > months) break;
    if (y % every) continue;
    g += `<line x1="${X(m)}" x2="${X(m)}" y1="8" y2="${H - pb}" stroke="currentColor" opacity=".08"/><text x="${Math.min(X(months)-4, Math.max(16, X(m)))}" y="${H - 5}" font-size="11" text-anchor="middle" fill="currentColor" opacity=".65">${y}</text>`;
  }
  return g;
}

/* ================= Mortgage ================= */
/** Kuruş farkından doğan son küçük satır ayrı taksit sayılmaz */
const pjTrim = (rows, pay) => {
  const a = [...rows];
  while (a.length > 1 && a.at(-1).amount < pay * 0.02) a.pop();
  return a;
};
/** Projeksiyonun dayandığı kredi: gerçek kredi ya da kredisi olmayan evde deneme */
function pjLoanBase(p, l, st) {
  const today = todayISO(p);
  if (!l) {
    const amount = st?.amount || 0,
      n = Math.max(1, Math.round((st?.years || 30) * 12)),
      rate = st?.rate0 ?? { AUD: 6, USD: 6.5, TRY: 35 }[p.currency] ?? 6;
    return { trial: true, today, l: { id: 'trial', name: L('Deneme', 'Trial'), model: 'variable', method: 'daily', kind: 'Variable', freq: 'monthly', start: today, first: M.month(today, 1), track: today, balance: amount || 1, rate, bank: M.round(M.pmt(amount || 1, rate / 1200, n)), n: n + 12, skip: 0, io: 0, extra: 0, offset: 0, opening: 0, grace: 'free', interval: 14, other: 15, post: 31, delay: 0, repeat: 0, events: [], business: 'none', repayMode: 'direct' }, paid: [], amount };
  }
  return { trial: false, today, l: { ...l, business: 'none' }, paid: paid(l) };
}
const pjPlan = (b, l) => M.plan(l, b.paid, b.today);
function pjLoanInit(p, l, st) {
  const b = pjLoanBase(p, l, st),
    z = pjPlan(b, b.l),
    annuity = !b.trial && loanModel(l) === 'annuity',
    raw = z.rows.filter(r => r.date > b.today && !r.actual),
    next = pjTrim(raw, raw[0]?.amount || 0),
    done = z.rows.filter(r => r.date <= b.today),
    debt = b.trial ? b.amount : annuity ? (done.at(-1)?.contract ?? b.l.balance) : (z.snapshot?.balance ?? b.l.balance),
    bankEv = b.l.events.filter(e => e.kind === 'bank' && e.date <= b.today).sort((x, y) => x.date.localeCompare(y.date)).at(-1),
    pay = bankEv?.value || (next.length > 1 ? next[0].amount : b.l.bank || next[0]?.amount || 0),
    rate = annuity ? b.l.rate : (z.snapshot?.rate ?? b.l.rate),
    off = annuity ? 0 : (z.snapshot?.offset ?? b.l.offset ?? 0);
  const from = b.today.slice(0, 7);
  return { ...b, z, annuity, next, debt, pay, rate, off, from, cap: z.capFactor || 1, end: next.length ? next.at(-1).date : '', interest: Money.sum(next, r => r.interest), residual: z.remaining };
}
/** Bir senaryo: {pay, rate, off, extra} → satırlar, bitiş, faiz. ok:false ise bu ödemeyle bitmiyor */
function pjLoanRun(b, s) {
  const date = b.today < b.l.start ? b.l.start : b.today,
    ev = [],
    add = (kind, value) => ev.push({ date, kind, value });
  if (Math.abs(s.pay - b.pay) > 0.004) add('bank', s.pay);
  if (Math.abs(s.rate - b.rate) > 1e-9) add('rate', s.rate);
  if (Math.abs(s.off - b.off) > 0.004) {
    for (const a of new Set(b.l.events.filter(e => e.kind === 'offset').map(e => e.account || 'main'))) if (a !== 'main') ev.push({ date, kind: 'offset', account: a, value: 0 });
    add('offset', s.off);
  }
  if (s.extra > 0) add('extra', b.annuity ? s.extra / b.cap : s.extra);
  // Kredinin ileri tarihli kayıtları (faiz, taksit) denemede değiştirilen kalem için geçersizdir
  const kinds = new Set(ev.map(e => e.kind)),
    per = { weekly: 52, fortnight: 26, twice: 24, quarterly: 4, yearly: 1 }[b.l.freq] || 12,
    left = b.annuity ? b.debt / b.cap - s.extra / b.cap : b.debt - s.extra - s.off,
    r = b.annuity ? s.rate / 100 : s.rate / 100 / per,
    // Offset kadar borç faizsizdir ama yine ödenir
    free = b.annuity ? 0 : Math.min(s.off, Math.max(0, b.debt - s.extra)) / Math.max(1, s.pay),
    need = free + (left <= 0 ? 1 : s.pay <= left * r * 1.0005 ? Infinity : r ? -Math.log(1 - (left * r) / s.pay) / Math.log1p(r) : left / s.pay);
  if (!Number.isFinite(need) || need / per > 100) return { ok: false, rows: [], interest: NaN, end: '' };
  const done = b.z.rows.filter(x => x.date <= b.today || x.actual).length,
    l = { ...b.l, bank: b.l.bank || b.pay, n: Math.min(4000, Math.ceil(done + need * 1.03) + per + 2), events: [...b.l.events.filter(e => e.date <= date || !kinds.has(e.kind)), ...ev] },
    z = pjPlan(b, l),
    rows = pjTrim(z.rows.filter(x => x.date > b.today && !x.actual), s.pay),
    ok = z.remaining < 1;
  return { ok, rows, end: ok ? rows.at(-1)?.date || b.today : '', interest: Money.sum(rows, x => x.interest), residual: z.remaining };
}
/** İstenen bitiş ayına yetecek en düşük ödeme */
function pjSolvePay(b, s, endKey) {
  const per = { weekly: 52, fortnight: 26, twice: 24, quarterly: 4, yearly: 1 }[b.l.freq] || 12,
    n = Math.max(1, (pjMonths(b.from, endKey) * per) / 12),
    left = Math.max(0, b.annuity ? (b.debt - s.extra) / b.cap : b.debt - s.extra),
    r = b.annuity ? s.rate / 100 : s.rate / 100 / per,
    base = Math.max(0, left - s.off),
    // Offsetli kısım faizsiz ödenir: iki uç arasında ara
    est = M.pmt(left, r, n);
  let lo = Math.max(0.01, M.pmt(base, r, n) * 0.6),
    hi = est * 1.15 + 1;
  const late = pay => {
    const z = pjLoanRun(b, { ...s, pay });
    return !z.ok || z.end.slice(0, 7) > endKey;
  };
  for (let i = 0; i < 6 && late(hi); i++) hi *= 1.5;
  for (let i = 0; i < 16 && hi - lo > Math.max(0.5, hi * 0.0004); i++) {
    const m = (lo + hi) / 2;
    late(m) ? (lo = m) : (hi = m);
  }
  return Math.ceil(hi);
}
function pjLoanSVG(p, b, s, z, W, H, xmax) {
  const pl = 6,
    pr = 14,
    pt = 24,
    pb = 22,
    X = m => pl + ((W - pl - pr) * Math.min(m, xmax)) / xmax,
    top = Math.max(1,b.debt,...[...b.next,...(z.ok ? z.rows : [])].map(r => (b.annuity ? r.contract : r.balance) || 0)),
    Y = v => pt + (H - pt - pb) * (1 - v / top),
    pts = (rows, first) => {
      const step = Math.max(1, Math.floor(rows.length / 140)),
        out = [[0, first]];
      rows.forEach((r, i) => (i % step === 0 || i === rows.length - 1) && out.push([pjMonths(b.from, r.date) + +r.date.slice(8, 10) / 31, b.annuity ? r.contract : r.balance]));
      return out.map(([m, v]) => `${X(m).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
    },
    ex = X(z.ok ? pjMonths(b.from, z.end) + 0.5 : xmax);
  return `<svg class="pj-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${L('Borç eğrisi', 'Debt curve')}">${pjYears(b.from, xmax, X, H, pb)}
    <line x1="${pl}" x2="${W - pr}" y1="${H - pb}" y2="${H - pb}" stroke="currentColor" opacity=".25"/><text x="${pl}" y="${pt - 10}" font-size="11" fill="currentColor" opacity=".7">${esc(pjShort(top, p.currency))}</text>
    <polyline points="${pts(b.next, b.debt)}" fill="none" stroke="${PJ_C.base}" stroke-width="2" stroke-dasharray="5 4"/>
    ${z.ok ? `<polyline points="${pts(z.rows, Math.max(0, b.debt - s.extra))}" fill="none" stroke="${PJ_C.now}" stroke-width="3" stroke-linejoin="round"/><g class="pj-end"><circle cx="${ex}" cy="${Y(0)}" r="24" fill="transparent"/><circle cx="${ex}" cy="${Y(0)}" r="8" fill="${PJ_C.now}" stroke="var(--card)" stroke-width="3"/></g>` : ''}</svg>`;
}
/** Mortgage sayfasının altındaki kart */
function pjLoanCard(p, box) {
  const open = D.loans.filter(l => l.propertyId === p.id && !l.closed && plans.get(l.id) && !plans.get(l.id).error);
  let l = open.find(x => x.id === PJ.pick[p.id]) || open[0] || null,
    key = l ? l.id : 'trial:' + p.id,
    st = PJ.loan.get(key) || {},
    b,
    z,
    err = '';
  const money = v => fmtMoney(v, p.currency),
    start = () => {
      try {
        b = pjLoanInit(p, l, st);
        err = '';
      } catch (e) {
        err = e.message.split(' / ')[I18N.lang === 'en' ? 1 : 0] || e.message;
        return;
      }
      // Kredi değiştiyse (yeni ödeme, faiz) eski deneme anlamsızdır
      const sig = [b.debt, b.pay, b.rate, b.off, b.end].join('|');
      if (st.sig !== sig) st = { amount: st.amount, years: st.years, rate0: st.rate0, sig, pay: b.pay, rate: b.rate, off: b.off, extra: 0, lock: 'pay', mode: 'short', fee: 0, end: b.end.slice(0, 7) };
      PJ.loan.set(key, st);
    };
  start();
  if (err) return void (box.innerHTML = `<section class="card pj"><h3>${L('Projeksiyon', 'Projection')}</h3><p class="late small">${esc(err)}</p></section>`);
  const unitRate = v => (l && rateUnit(l) === 'm') === b.annuity ? v : b.annuity ? v * 12 : v / 12,
    fromUnit = v => (l && rateUnit(l) === 'm') === b.annuity ? v : b.annuity ? v / 12 : v * 12,
    rateWord = l && rateUnit(l) === 'm' ? L('aylık', 'monthly') : L('yıllık', 'annual'),
    freq = { weekly: L('haftada bir', 'weekly'), fortnight: L('14 günde bir', 'fortnightly'), monthly: L('ayda bir', 'monthly') }[b.l.freq] || '',
    xm = () => Math.max(12, b.end ? pjMonths(b.from, b.end) + 1 : 12);
  let xmax = xm();
  const calc = () => {
    if (!(b.debt > 0.5)) return (z = { ok: false, rows: [], end: '', interest: 0 });
    if (b.annuity && st.extra > 0 && st.mode === 'low' && st.lock !== 'end') st.pay = pjSolvePay(b, st, b.end.slice(0, 7));
    else if (st.lock === 'end' && st.end) st.pay = pjSolvePay(b, st, st.end);
    z = pjLoanRun(b, st);
    if (st.lock !== 'end' && z.ok) st.end = z.end.slice(0, 7);
  };
  const touched = () => Math.abs(st.pay - b.pay) > 0.004 || Math.abs(st.rate - b.rate) > 1e-9 || Math.abs(st.off - b.off) > 0.004 || st.extra > 0;
  const resultHTML = () => {
    if (!(b.debt > 0.5)) return `<div class="pj-res"><b>${b.trial ? L('Borç 0, kredi yok', 'Debt 0, no loan') : L('Borç bitmiş', 'Loan is paid off')}</b><span>${b.trial ? L('Denemek için aşağıya bir borç yaz.', 'Enter a debt below to try it.') : ''}</span></div>`;
    if (!z.ok) return `<div class="pj-res late"><b>${L('Bu ödemeyle bitmez', 'This payment never pays it off')}</b><span>${L('Ödeme, işleyen faizi karşılamıyor ya da 100 yılı aşıyor.', 'It does not cover the interest, or takes over 100 years.')}</span></div>`;
    const m = pjMonths(b.from, z.end),
      dm = b.end ? pjMonths(z.end, b.end) : 0,
      fee = b.annuity ? (st.extra * st.fee) / 100 : 0,
      di = b.interest - z.interest - fee,
      parts = !touched() || (b.residual ?? 0) > 1 ? [] : [dm ? L(`${pjSpan(Math.abs(dm))} ${dm > 0 ? 'erken' : 'geç'}`, `${pjSpan(Math.abs(dm))} ${dm > 0 ? 'earlier' : 'later'}`) : '', Math.abs(di) >= 1 ? L(`${pjMoney(Math.abs(di), p.currency)} ${di > 0 ? 'daha az' : 'daha çok'} faiz`, `${pjMoney(Math.abs(di), p.currency)} ${di > 0 ? 'less' : 'more'} interest`) : ''].filter(Boolean);
    return `<div class="pj-res"><b>${L('Biter', 'Ends')}: ${esc(monthLabel(z.end.slice(0, 7)))} · ${pjSpan(m)}</b><span>${L('Kalan faiz', 'Interest left')} ${pjMoney(z.interest, p.currency)}${fee ? ` + ${L('erken kapama', 'early fee')} ${pjMoney(fee, p.currency)}` : ''}</span>${parts.length ? `<span class="${di >= 0 ? 'pos' : 'neg'}">${L('Şimdiki plana göre ', 'Against the current plan: ')}${parts.join(', ')}</span>` : `<span class="muted">${L('Şimdiki plan', 'Current plan')}</span>`}</div>`;
  };
  const warnHTML = () => {
    const w = [];
    if (z.ok && l && st.pay < b.pay - 0.5 && !(b.annuity && st.mode === 'low' && st.extra > 0)) w.push(L(`Bankanın istediği ${money(b.pay)} altında; banka onaylamadan düşürülemez.`, `Below the bank’s ${money(b.pay)}; needs the bank’s approval.`));
    if (!b.annuity && Math.abs(st.rate - b.rate) > 1e-9 && l) w.push(L('Banka faiz değişince taksiti de değiştirir. Yeni taksiti öğrenince ödemeye yaz.', 'The bank also changes the repayment when rates move. Enter the new amount when you know it.'));
    if (st.off > b.debt) w.push(L('Offset borçtan fazla; fazlası faize etki etmez.', 'Offset exceeds the debt; the excess has no effect.'));
    return w.map(x => `<p class="small late">⚠️ ${esc(x)}</p>`).join('');
  };
  const maxPay = Math.ceil((b.pay || 1000) * 4),
    lockBtn = k => `<button type="button" class="pj-lock" data-pjlock="${k}" aria-label="${L('Sabit tut', 'Keep fixed')}">${st.lock === k ? '🔒' : '🔓'}</button>`;
  box.innerHTML = `<section class="card pj" id="pjLoan"><div class="spread"><h3>${L('Projeksiyon', 'Projection')}</h3><button type="button" class="btn small" id="pjFull">⤢ ${L('Yatık tam ekran', 'Full screen')}</button></div>
    ${open.length > 1 ? `<label class="fld"><span>${L('Kredi', 'Loan')}</span><select class="sel" id="pjPick">${open.map(x => `<option value="${esc(x.id)}" ${x.id === l.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>` : ''}
    ${b.trial ? `<div class="fields2 pj-trial"><label class="fld"><span>${L('Borç (deneme)', 'Debt (trial)')}</span><input class="inp" id="pjAmount" inputmode="decimal" value="${st.amount ? pjNum(st.amount) : ''}" placeholder="0"></label><label class="fld"><span>${L('Vade (yıl)', 'Term (years)')}</span><input class="inp" id="pjYears" inputmode="numeric" value="${st.years || 30}"></label></div>` : ''}
    <div class="pj-chart"></div><div class="pj-legend small muted"><span><i class="dash"></i>${L('şimdiki plan', 'current plan')}</span><span><i></i>${L('deneme', 'trial')}</span><span>${L('Çizginin ucundaki noktayı sürükleyebilirsin', 'Drag the dot at the end of the line')}</span></div>
    <div id="pjOut" aria-live="polite"></div>
    <div id="pjCtl" ${b.debt > 0.5 ? '' : 'hidden'}>
    ${pjSlider('pay', `${lockBtn('pay')} ${L('Ödeme', 'Payment')} <small>${freq}</small>`, { max: Math.max(maxPay, Math.ceil(st.pay * 1.25)), step: pjStep(maxPay), value: st.pay, txt: pjNum(st.pay) })}
    ${pjSlider('end', `${lockBtn('end')} ${L('Bitiş', 'End')}`, { min: 1, max: Math.max(24, Math.ceil(xmax * 1.5)), step: 1, value: st.end ? pjMonths(b.from, st.end) : 1, txt: st.end || '', type: 'month' })}
    ${
      b.annuity
        ? `<p class="small muted">${L('Faiz sabit: oran değişmez.', 'Fixed rate: it does not change.')} (${rateLabel(l, b.rate)})</p>`
        : `<div class="pj-row"><div class="spread"><span class="pj-lab">${L('Faiz', 'Rate')} <small>% ${rateWord}</small></span><span class="pj-in"><button type="button" class="btn small" data-pjr="-0.25">−0,25</button><input class="inp" id="pj_rate" inputmode="decimal" autocomplete="off" value="${pjNum(unitRate(st.rate), 4)}" aria-label="${L('Faiz', 'Rate')}"><button type="button" class="btn small" data-pjr="0.25">+0,25</button></span></div><button type="button" class="link" id="pjRate0">${L(`Bu faizle devam et (${fmtRate(unitRate(b.rate))})`, `Keep this rate (${fmtRate(unitRate(b.rate))})`)}</button></div>
    ${pjSlider('off', 'Offset', { max: Math.ceil(b.debt), step: pjStep(b.debt), value: st.off, txt: pjNum(st.off) })}`
    }
    ${pjSlider('extra', L('Tek seferlik ek ödeme', 'One-off extra payment'), { max: Math.ceil(b.debt), step: pjStep(b.debt), value: st.extra, txt: pjNum(st.extra) })}
    ${b.annuity ? `<div class="pj-row" id="pjMode"><div class="seg small-seg"><button type="button" data-pjm="short">${L('Süre kısalsın', 'Shorter term')}</button><button type="button" data-pjm="low">${L('Taksit düşsün', 'Lower instalment')}</button></div><label class="fld"><span>${L('Erken ödeme ücreti (%)', 'Early payment fee (%)')}</span><input class="inp" id="pjFee" inputmode="decimal" value="${pjNum(st.fee)}"></label></div>` : ''}
    <div id="pjWarn"></div>
    <div class="row"><button type="button" class="btn small" id="pjReset">${L('Şimdiki plana dön', 'Back to the current plan')}</button>${l && !b.annuity ? `<button type="button" class="btn small" id="pjEvent">${L('Faiz değişti, krediye işle', 'Rate changed, record it')}</button>` : ''}</div></div>
    <p class="small muted">${L('Yalnız deneme: kayıtlar değişmez. Evin gelirinden bağımsızdır; ödemeyi maaşından da yapıyor olabilirsin. Kesin rakam bankadadır.', 'A trial only; no records change. Independent of the property’s income. Exact figures are with your bank.')}</p></section>`;
  const root = $('#pjLoan', box),
    paint = (el, W, H) => {
      el.innerHTML = b.debt > 0.5 ? pjLoanSVG(p, b, st, z, W, H, xmax) : `<div class="pj-empty" style="height:${Math.min(H, 90)}px">0 ${CURS[p.currency]?.sym || p.currency}</div>`;
    };
  let full = null;
  const drawAll = () => {
    const c = $('.pj-chart', root);
    if (c) paint(c, Math.max(260, c.clientWidth || 320), 190);
    $('#pjOut', root).innerHTML = resultHTML();
    $('#pjWarn', root).innerHTML = b.debt > 0.5 ? warnHTML() : '';
    pjPut(root, 'pay', pjNum(st.pay), st.pay);
    pjPut(root, 'end', st.end || '', st.end ? pjMonths(b.from, st.end) : 1);
    pjPut(root, 'off', pjNum(st.off), st.off);
    pjPut(root, 'extra', pjNum(st.extra), st.extra);
    if (!b.annuity) pjPut(root, 'rate', pjNum(unitRate(st.rate), 4));
    $$('[data-pjlock]', root).forEach(x => (x.textContent = st.lock === x.dataset.pjlock ? '🔒' : '🔓'));
    if (b.annuity) {
      $('#pjMode', root).hidden = !(st.extra > 0);
      $$('[data-pjm]', root).forEach(x => x.classList.toggle('on', x.dataset.pjm === st.mode));
    }
    full?.();
  };
  let raf = 0;
  const go = (keepX = false) => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      if (!root.isConnected && !full) return;
      calc();
      if (!keepX) xmax = Math.max(xm(), z.ok ? pjMonths(b.from, z.end) + 1 : 0);
      drawAll();
    });
  };
  const setPay = v => {
      st.pay = v;
      st.lock = 'pay';
      if (b.annuity) st.mode = 'short';
      go();
    },
    setEnd = (m, keepX) => {
      st.end = mKey(mIdx(b.from) + Math.max(1, Math.round(m)));
      st.lock = 'end';
      go(keepX);
    },
    num = (t, fn, read = pjAmt) => {
      const v = read(t);
      if (Number.isFinite(v) && v >= 0) fn(v);
    };
  pjTyping(root, go);
  pjBind(root, 'pay', setPay, t => num(t, v => v > 0 && setPay(v)));
  pjBind(root, 'end', v => setEnd(v), t => /^\d{4}-\d{2}$/.test(t) && t > b.from && +t.slice(0, 4) < +b.from.slice(0, 4) + 100 && setEnd(pjMonths(b.from, t)));
  pjBind(root, 'off', v => ((st.off = v), go()), t => num(t, v => ((st.off = v), go())));
  pjBind(root, 'extra', v => ((st.extra = Math.min(v, b.debt)), go()), t => num(t, v => ((st.extra = Math.min(v, b.debt)), go())));
  if (!b.annuity) {
    $('#pj_rate', root).oninput = e => num(e.target.value, v => fromUnit(v) <= 100 && ((st.rate = fromUnit(v)), go()), parseAmount);
    $$('[data-pjr]', root).forEach(x => (x.onclick = () => ((st.rate = Math.max(0, Math.round((st.rate + +x.dataset.pjr) * 1e4) / 1e4)), go())));
    $('#pjRate0', root).onclick = () => ((st.rate = b.rate), go());
  } else {
    $$('[data-pjm]', root).forEach(
      x =>
        (x.onclick = () => {
          st.mode = x.dataset.pjm;
          st.lock = 'pay';
          if (st.mode === 'short') st.pay = b.pay;
          go();
        }),
    );
    $('#pjFee', root).oninput = e => num(e.target.value, v => ((st.fee = Math.min(v, 20)), go()), parseAmount);
  }
  $$('[data-pjlock]', root).forEach(x => (x.onclick = () => ((st.lock = x.dataset.pjlock), go())));
  $('#pjReset', root).onclick = () => {
    Object.assign(st, { pay: b.pay, rate: b.rate, off: b.off, extra: 0, lock: 'pay', mode: 'short', fee: 0, end: b.end.slice(0, 7) });
    go();
  };
  if ($('#pjEvent', root)) $('#pjEvent', root).onclick = () => loanEvents(p, l);
  if ($('#pjPick', root))
    $('#pjPick', root).onchange = e => {
      PJ.pick[p.id] = e.target.value;
      pjLoanCard(p, box);
    };
  if (b.trial) {
    const again = () => {
      st.amount = pjAmt($('#pjAmount', root).value) || 0;
      st.years = Math.min(50, Math.max(1, parseAmount($('#pjYears', root).value) || 30));
      st.sig = '';
      PJ.loan.set(key, st);
      pjLoanCard(p, box);
    };
    $('#pjAmount', root).onchange = $('#pjYears', root).onchange = again;
  }
  /** Bitiş noktasını sürükleme (dik ve yatık ekranda) */
  const drag = host => {
    let on = false;
    host.onpointerdown = e => {
      if (!e.target.closest('.pj-end')) return;
      on = true;
      host.setPointerCapture(e.pointerId);
      e.preventDefault();
    };
    host.onpointermove = e => {
      if (!on) return;
      e.preventDefault();
      setEnd(Math.min(xmax * 1.02, pjFrac(host, e) * xmax), true);
    };
    host.onpointerup = host.onpointercancel = () => {
      if (!on) return;
      on = false;
      go();
    };
  };
  drag($('.pj-chart', root));
  $('#pjFull', root).onclick = () => {
    pjFull(`${p.name} · Mortgage`, (el, W, H) => {
      el.innerHTML = `<div class="pj-chart"></div><div class="pj-fout"></div>${b.debt > 0.5 ? `<input type="range" class="pj-frange" min="0" max="${$('#pjs_pay', root).max}" step="${pjStep(maxPay)}" value="${st.pay}" aria-label="${L('Ödeme', 'Payment')}">` : ''}`;
      const c = $('.pj-chart', el),
        r = $('.pj-frange', el);
      full = () => {
        if (!el.isConnected) return (full = null);
        paint(c, W, Math.max(120, H - 96));
        $('.pj-fout', el).innerHTML = resultHTML() + (b.debt > 0.5 ? `<div class="pj-res"><b>${L('Ödeme', 'Payment')} ${money(st.pay)}</b><span>${freq}</span></div>` : '');
        if (r && r.dataset.hold !== '1') r.value = st.pay;
      };
      if (r) {
        r.oninput = () => ((r.dataset.hold = '1'), setPay(+r.value));
        r.onchange = () => (r.dataset.hold = '');
      }
      drag(c);
      full();
    });
  };
  calc();
  xmax = Math.max(xm(), z.ok ? pjMonths(b.from, z.end) + 1 : 0);
  drawAll();
}

/* ================= Amortisman ================= */
/** Son 3 yılın (ya da alıştan beri) yıllık ortalama gideri ve son 12 ayın kira dışı geliri, evin para biriminde */
function pjAmDefaults(p) {
  const today = todayISO(p),
    leases = leasesOf(p),
    live = leases.filter(c => leaseState(p, c) === 'active').at(-1) || leases.at(-1),
    rent = live?.rents?.at(-1)?.amount || 0,
    txs = D.tx.filter(t => t.propertyId === p.id && !t.pending && t.amount > 0 && t.date <= today),
    a3 = addMonthsISO(today, -36),
    begin = [acqOf(p).date, txs.map(t => t.date).sort()[0]].filter(Boolean).sort()[0] || today,
    from = begin > a3 ? begin : a3,
    yrs = Math.max(1, daysBetween(from, today) / 365.25),
    cost = txs.filter(t => t.type === 'out' && t.date > from && !t.loanId && !t.depositId && !Categories.isAcq(t) && t.category !== 'Alış Ödemesi' && Categories.group(t.category, 'out') !== 'loan'),
    other = txs.filter(t => t.type === 'in' && t.date > addMonthsISO(today, -12) && !['Kira', 'Diğer kira geliri'].includes(t.category)),
    val = t => FX.of(t, p.currency) || 0;
  // Boş geçen günler: ilk kontrattan (en çok 5 yıl geriye) bugüne
  let vac = 0;
  if (leases.length) {
    const s = [leases[0].from, addMonthsISO(today, -60)].sort()[1],
      span = daysBetween(s, today) || 1;
    let cur = s,
      busy = 0;
    // Kendimizin ya da akrabanın oturduğu dönem boş sayılmaz
    for (const c of [...leases, ...staysOf(p)].sort((x, y) => x.from.localeCompare(y.from))) {
      const a = [c.from, cur].sort()[1],
        e = [c.kind ? c.to || today : leaseEnd(c), today].sort()[0];
      if (e >= a) {
        busy += daysBetween(a, e) + 1;
        cur = addDays(e, 1);
      }
    }
    if (span > 180) vac = Math.max(0, Math.round(((span - Math.min(busy, span)) / span) * 365));
  }
  return { rent, vac: Math.min(365, vac), other: Money.sum(other, val), cost: cost.reduce((s, t) => s + val(t), 0) / yrs };
}
/** Boş gün, seçili senaryodan gelir; geçmişteki ortalama yalnız bilgi olarak yazılır */
const pjVac = p => Scen.of(Countries.normalize(p.country), 'vac', Scen.sel());
const pjAmStart = (p, def, sig = '') => ({ sig, ...def, past: def.vac, vac: pjVac(p), rAuto: true, raise: 3, vb: 'infl', vg: 0, basis: 'next', fx: 'calm', jump: 22, jumpY: 2 });
/** Bugüne kadar geleni kira ve diğer diye ayır (seçili birimde) */
function pjAmGot(p, z, st, o) {
  st.gotRent = D.tx.filter(t => t.propertyId === p.id && t.type === 'in' && !t.pending && t.amount > 0 && t.date <= todayISO(p) && ['Kira', 'Diğer kira geliri'].includes(t.category)).reduce((s, t) => s + (invVal(t, o.unit, o.infl) || 0), 0);
  st.gotOther = Math.max(0, z.got - st.gotRent);
}
/** Denemelerden bağımsız başa baş tarihi: sayfanın geri kalanı projeksiyonla aynı şeyi söylesin */
function pjAmPayback(p, z, o, R) {
  if (!z.outTotal || (!R && p.currency !== o.unit)) return z.payback;
  const st = pjAmStart(p, pjAmDefaults(p));
  pjAmGot(p, z, st, o);
  const full = pjAmRun(p, z, st, o, pjAmModel(p, z, st, o, R)).full;
  return full === 0 ? 'done' : full === null ? null : addMonthsISO(todayISO(p), full);
}
const PJ_VB = { infl: 'Enflasyon kadar|With inflation', y5: 'Son 5 yıl|Last 5 years', y1: 'Son 1 yıl|Last year', me: 'Elle|Manual' };
/** Yıllık yollar: evin ülkesinde enflasyon, kira zammı, ev fiyatı; dolar/TL */
function pjAmModel(p, z, st, o, R) {
  const C = p.currency,
    U = o.unit,
    co = CUR_COUNTRY[C],
    /** Resmi enflasyon yolu: kur ve kira zammı buna bağlı yürür */
    off = (c, y) => (st.basis === 'next' ? Infl.nextInfl(c, y) : (Infl.mean(c, st.basis === 'y5' ? 5 : 1, c === 'TRY' ? ['tuik'] : undefined) ?? Infl.nextInfl(c, y))),
    /** "Enflasyonu dikkate al" için: geçmişe dayanan yolda seçili kaynaklar */
    real = (c, y) => (st.basis === 'next' ? Infl.nextInfl(c, y) : (Infl.mean(c, st.basis === 'y5' ? 5 : 1) ?? Infl.nextInfl(c, y))),
    spot = R ? R.USD / R.TRY : null,
    a2 = Countries.normalize(p.country),
    f1 = 1 + Infl.fxFirst(spot, off, st.fx === 'market' ? ['fwd'] : undefined) / 100;
  const grow = pct => {
    // Birikimli yol: y yıl sonraki kat
    const a = [1];
    return t => {
      const i = Math.floor(t);
      while (a.length <= i + 1) a.push(a.at(-1) * (1 + pct(a.length) / 100));
      return a[i] * Math.pow(a[i + 1] / a[i], t - i);
    };
  };
  const cache = {},
    path = (k, fn) => (cache[k] = cache[k] || grow(fn));
  /** Doların o para karşısındaki değeri, bugünkünün kaç katı: kendi tahminin > (TL'de ilk yıl) kur kutuları > enflasyon farkı */
  const usdIn = (c, t) => (c === 'USD' ? 1 : path('fx' + c, y => Scen.own(c) ?? (c === 'TRY' && y === 1 ? (f1 - 1) * 100 : ((1 + off(c, y) / 100) / (1 + off('USD', y) / 100) - 1) * 100))(t)),
    fxTRY = t => (st.fx === 'jump' && t >= st.jumpY ? usdIn('TRY', t) * (1 + st.jump / 100) : usdIn('TRY', t)),
    dollar = (c, t) => (c === 'TRY' ? fxTRY(t) : usdIn(c, t)),
    unit0 = invToday(1e6, C, U, R),
    conv = (t, i) => {
      if (C === U) return 1;
      let f = ((unit0 || 0) / 1e6 / dollar(C, t)) * Math.pow(1 + Scen.fall(C, i) / 100, -t);
      if (U !== 'XAU') f *= dollar(U, t);
      else f /= path('usd', y => off('USD', y))(t); // altının dolar fiyatı ABD enflasyonu kadar artar varsayılır
      return f;
    },
    defl = t => (o.infl && U !== 'XAU' ? path('re' + U, y => real(U, y))(t) : 1),
    infl = t => path('in' + C, y => off(C, y))(t),
    valReal = st.vb === 'me' ? st.vg : st.vb === 'infl' ? 0 : (h => (h == null ? 0 : ((1 + h / 100) / (1 + (Infl.mean(C, st.vb === 'y5' ? 5 : 1, C === 'TRY' ? ['tuik'] : undefined) || 0) / 100) - 1) * 100))(Infl.hpiMean(co, st.vb === 'y5' ? 5 : 1));
  return { C, U, co, a2, off, conv, defl, infl, fxTRY, usdIn, spot, valReal, f1 };
}
/** Ay ay yürüt. i: senaryo (0 kötü, 1 ortalama, 2 iyi). Elle değiştirilen kutular seçili senaryonun yerine geçer, ötekiler aradaki fark kadar ayrılır */
function pjAmRun(p, z, st, o, mdl, i = Scen.sel(), rent = st.rent, maxM = 480) {
  const s = Scen.sel(),
    of = (f, k = i) => Scen.of(mdl.a2, f, k),
    vac = Math.min(365, Math.max(0, st.vac + of('vac') - of('vac', s))),
    vg = mdl.valReal + of('val') - (st.vb === 'me' ? of('val', s) : 0),
    costUp = t => Math.pow(1 + of('cost') / 100, t),
    today = todayISO(p),
    k0 = today.slice(0, 7),
    pay = new Map();
  // Kalan taksitler ve borç, planına göre
  const debts = z.loans.map(l => {
    const rows = (plans.get(l.id)?.rows || []).filter(r => (r.scheduled || r.date) > today);
    for (const r of rows) {
      const m = Math.max(1, pjMonths(k0, r.scheduled || r.date));
      pay.set(m, (pay.get(m) || 0) + r.amount);
    }
    return { now: loanDebt(l) || 0, at: rows.map(r => [Math.max(1, pjMonths(k0, r.scheduled || r.date)), r.contract ?? r.balance]) };
  });
  const debtAt = m => debts.reduce((s, d) => {
    let v = d.now;
    for (const [k, b] of d.at) {
      if (k > m) break;
      v = b;
    }
    return s + v;
  }, 0);
  const val0 = z.latest?.amount || 0,
    useVal = o.value && val0 > 0;
  let out = z.out,
    gR = st.gotRent,
    gO = st.gotOther,
    raise = 1;
  const pts = [],
    pt = m => {
      const t = m / 12,
        cv = mdl.conv(t, i) / mdl.defl(t),
        v = useVal ? val0 * mdl.infl(t) * Math.pow(1 + vg / 100, t) * cv : 0,
        debt = debtAt(m) * cv,
        tot = out + debt;
      return { m, ratio: tot > 0 ? (gR + gO + v) / tot : 0, rent: gR, other: gO, value: v, out: tot };
    };
  pts.push(pt(0));
  let ages = null;
  for (let m = 1; m <= maxM; m++) {
    const t = m / 12,
      cv = mdl.conv(t, i) / mdl.defl(t);
    if (m % 12 === 0) {
      const y = m / 12,
        full = mdl.off(mdl.C, y),
        g = st.rAuto ? (full * of('raise')) / 100 : st.raise + (full * (of('raise') - of('raise', s))) / 100;
      raise *= 1 + g / 100;
    }
    gR += rent * raise * (1 - vac / 365) * cv;
    gO += (st.other / 12) * mdl.infl(t) * cv;
    out += ((st.cost / 12) * mdl.infl(t) * costUp(t) + (pay.get(m) || 0)) * cv;
    const x = pt(m);
    pts.push(x);
    if (ages === null && x.ratio >= 1) ages = m;
    if (ages !== null && m >= ages + 24 && m >= 60) break;
  }
  const hit = r => pts.find(x => x.ratio >= r)?.m ?? null;
  return { pts, hit, full: hit(1) };
}
function pjAmSolve(p, z, st, o, mdl, m) {
  const ok = r => (pjAmRun(p, z, st, o, mdl, undefined, r, m).pts[m]?.ratio ?? (pjAmRun(p, z, st, o, mdl, undefined, r, m).full !== null ? 1 : 0)) >= 1;
  if (ok(0)) return 0;
  let lo = 0,
    hi = Math.max(1000, st.rent || 1000);
  for (let i = 0; i < 40 && !ok(hi); i++) hi *= 2;
  if (!ok(hi)) return null;
  for (let i = 0; i < 30 && hi - lo > Math.max(0.5, hi * 0.0005); i++) {
    const c = (lo + hi) / 2;
    ok(c) ? (hi = c) : (lo = c);
  }
  return Math.ceil(hi);
}
function pjAmSVG(p, z, main, bad, good, W, H) {
  const pl = 40,
    pr = 12,
    pt = 12,
    pb = 22,
    today = todayISO(p).slice(0, 7),
    hist = z.series,
    first = hist[0]?.[0] || today,
    back = Math.min(pjMonths(first, today), 240),
    last = Math.max(12, main.full !== null ? main.full + 24 : main.pts.at(-1).m),
    from = mKey(mIdx(today) - back),
    n = back + last,
    top = Math.max(1.1, Math.min(2, Math.max(...main.pts.filter(x => x.m <= last).map(x => x.ratio)) * 1.05)),
    X = m => pl + ((W - pl - pr) * m) / n,
    Y = v => pt + (H - pt - pb) * (1 - Math.min(v, top) / top),
    line = (pts, step = Math.max(1, Math.floor(last / 120))) => pts.filter((x, i) => x.m <= last && (i % step === 0 || x.m === last)).map(x => [X(back + x.m).toFixed(1), Y(x.ratio).toFixed(1)]),
    a = line(bad.pts),
    c = line(good.pts),
    // Geçmiş: gelen / bugünkü toplam. Bugünkü noktaya kesintisiz bağlanır
    tot = main.pts[0].out || 1,
    past = hist.filter(x => x[0] >= from).map(x => `${X(pjMonths(from, x[0])).toFixed(1)},${Y(x[2] / tot).toFixed(1)}`),
    now = main.pts[0].ratio;
  return `<svg class="pj-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${L('Amortisman yolu', 'Payback path')}">${pjYears(from, n, X, H, pb)}
    ${[0.5, 0.75, 1].map(v => `<line x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}" stroke="${v === 1 ? PJ_C.ok : 'currentColor'}" opacity="${v === 1 ? 0.9 : 0.18}" ${v === 1 ? '' : 'stroke-dasharray="3 4"'}/><text x="${pl - 4}" y="${Y(v) + 4}" font-size="11" text-anchor="end" fill="currentColor" opacity=".7">%${v * 100}</text>`).join('')}
    <polygon points="${a.concat([...c].reverse()).map(q => q.join(',')).join(' ')}" fill="${PJ_C.now}" opacity=".13"/>
    ${past.length ? `<polyline points="${past.join(' ')} ${X(back).toFixed(1)},${Y(now - (main.pts[0].value / tot || 0)).toFixed(1)}" fill="none" stroke="${PJ_C.base}" stroke-width="2.5"/>` : ''}
    <polyline points="${line(main.pts).map(q => q.join(',')).join(' ')}" fill="none" stroke="${PJ_C.now}" stroke-width="3" stroke-linejoin="round"/>
    <line x1="${X(back)}" x2="${X(back)}" y1="${pt}" y2="${H - pb}" stroke="currentColor" opacity=".35" stroke-dasharray="2 3"/><text x="${X(back) + 3}" y="${pt + 8}" font-size="10" fill="currentColor" opacity=".7">${L('bugün', 'today')}</text>
    ${main.full ? `<circle cx="${X(back + main.full)}" cy="${Y(1)}" r="6" fill="${PJ_C.ok}" stroke="var(--card)" stroke-width="2"/>` : ''}</svg>`;
}
/** Amortisman sayfasının altındaki kart */
function pjAmCard(p, box, z, o, R) {
  if (!R && p.currency !== o.unit) return void (box.innerHTML = `<section class="card pj"><h3>${L('Projeksiyon', 'Projection')}</h3><p class="small muted">${L('Bugünün kuru alınamadı; internet gelince açılır.', 'Today’s rate is missing; available when online.')}</p></section>`);
  const def = pjAmDefaults(p),
    a2 = Countries.normalize(p.country),
    sig = JSON.stringify(def) + Scen.sig(a2);
  let st = PJ.am.get(p.id);
  if (!st || st.sig !== sig) st = pjAmStart(p, def, sig);
  PJ.am.set(p.id, st);
  pjAmGot(p, z, st, o);
  const tl = p.currency === 'TRY' || o.unit === 'TRY',
    fxOn = tl && p.currency !== o.unit,
    k0 = todayISO(p).slice(0, 7),
    m = v => pjMoney(v, p.currency),
    legal = (() => {
      const now = mKey(mIdx(Infl.lastKey('tuik')) + 1),
        avg = (a, b) => {
          let s = 0;
          for (let i = a; i <= b; i++) s += Infl.level('TRY', mKey(mIdx(now) + i) + '-01', ['tuik']) || 0;
          return s;
        };
      return p.currency === 'TRY' ? (avg(-11, 0) / avg(-23, -12) - 1) * 100 : null;
    })();
  let mdl, main, bad, good;
  const calc = () => {
    mdl = pjAmModel(p, z, st, o, R);
    main = pjAmRun(p, z, st, o, mdl);
    bad = pjAmRun(p, z, st, o, mdl, 0);
    good = pjAmRun(p, z, st, o, mdl, 2);
  };
  const when = q => (q === null ? L('40 yılda olmuyor', 'not within 40 years') : q === 0 ? L('geçti', 'reached') : mKey(mIdx(k0) + q).slice(0, 4));
  const resultHTML = () => {
    const now = main.pts[0],
      at = main.full !== null ? main.pts[main.full] : main.pts.at(-1),
      pc = v => '%' + Math.round((100 * v) / Math.max(at.out, at.rent + at.other + at.value, 1));
    if (!z.outTotal) return `<div class="pj-res"><b>${L('Alış bilgisi yok', 'No purchase details')}</b><span>${L('Alış ödemesi girilince hesaplanır.', 'Calculated once the purchase is entered.')}</span></div>`;
    return `<div class="pj-res"><b>${main.full === null ? L('40 yılda kendini ödemiyor', 'Does not pay back within 40 years') : main.full === 0 ? L('Kendini ödemiş', 'Already paid back') : L(`Kendini öder: ${monthLabel(mKey(mIdx(k0) + main.full))} · ${pjSpan(main.full)}`, `Pays back: ${monthLabel(mKey(mIdx(k0) + main.full))} · ${pjSpan(main.full)}`)}</b>
      <span>${L('Bugün', 'Today')} %${Math.round(now.ratio * 100)}${z.got ? '' : ` · ${L('gelir yok', 'no income')}`}</span>
      <span>%50: ${when(main.hit(0.5))} · %75: ${when(main.hit(0.75))} · %100: ${when(main.full)}</span>
      <span class="muted">${L('İyi senaryoda', 'Good scenario')} ${when(good.full)} · ${L('kötü senaryoda', 'bad scenario')} ${when(bad.full)}</span>
      <span class="pj-parts"><i style="background:${PJ_C.now}"></i>${L('Kira', 'Rent')} ${pc(at.rent)} <i style="background:${PJ_C.ok}"></i>${L('Diğer gelir', 'Other income')} ${pc(at.other)}${o.value ? ` <i style="background:${PJ_C.value}"></i>${L('Ev değeri', 'Home value')} ${z.latest ? pc(at.value) : L('girilmemiş', 'not entered')}` : ''}</span></div>`;
  };
  const noteHTML = () => {
    const w = [],
      y1 = mdl.off(p.currency, 1);
    if (!st.rAuto && st.raise > y1 + 5) w.push(L(`Zam, beklenen enflasyonun (${pctTxt(y1, 1)}) ${pjNum(st.raise - y1, 1)} puan üstünde. Yıllarca sürmesi zor; kur ve ev fiyatı bu artışı izlemiyor.`, `The raise is ${pjNum(st.raise - y1, 1)} points above expected inflation (${pctTxt(y1, 1)}). Hard to sustain; the rate and home value do not follow it.`));
    if (!st.rAuto && p.currency === 'TRY' && st.raise < y1 - 10) w.push(L(`Zam enflasyonun çok altında; kur ise enflasyonla yürüyor, dolar karşılığı hızla düşer.`, 'The raise is far below inflation while the rate follows inflation, so the dollar value falls fast.'));
    if (st.vb === 'me' && st.vg > 5) w.push(L('Ev fiyatının uzun yıllar enflasyonun %5’ten fazla üstünde artması çok iyimser.', 'Home prices beating inflation by over 5% for decades is very optimistic.'));
    return w.map(x => `<p class="small late">⚠️ ${esc(x)}</p>`).join('');
  };
  const srcHTML = () => {
    const c = p.currency,
      s = [
        st.basis === 'next' ? L(`Enflasyon: ${Infl.names(c, 'infl')} tahmini, ilk yıl ${pctTxt(mdl.off(c, 1), 1)}`, `Inflation: ${Infl.names(c, 'infl')} forecast, first year ${pctTxt(mdl.off(c, 1), 1)}`) : L(`Enflasyon: ${c === 'TRY' ? 'TÜİK' : Infl.names(c, 'past')} geçmiş ortalaması ${pctTxt(mdl.off(c, 1), 1)}`, `Inflation: ${c === 'TRY' ? 'TurkStat' : Infl.names(c, 'past')} past average ${pctTxt(mdl.off(c, 1), 1)}`),
        fxOn && mdl.spot ? L(`Dolar/TL: bugün ${pjNum(mdl.spot)}, 1 yıl sonra ${pjNum(mdl.spot * mdl.fxTRY(1))}, 5 yıl sonra ${pjNum(mdl.spot * mdl.fxTRY(5), 0)} (${st.fx === 'market' ? L('vadeli kur', 'forward') : Infl.names('TRY', 'fx') || L('enflasyon farkı', 'inflation gap')})`, `USD/TRY: today ${pjNum(mdl.spot)}, in 1 year ${pjNum(mdl.spot * mdl.fxTRY(1))}, in 5 years ${pjNum(mdl.spot * mdl.fxTRY(5), 0)}`) : '',
        p.currency !== o.unit && !tl ? L(`AUD/USD: yılda ${pctTxt((Scen.worth('AUD', 'USD', 1) - 1) * 100, 1)} (enflasyon farkı ve senaryo)`, `AUD/USD: ${pctTxt((Scen.worth('AUD', 'USD', 1) - 1) * 100, 1)} a year (inflation gap and scenario)`) : '',
        o.value ? L(`Ev fiyatı: enflasyonun yılda ${pctTxt(mdl.valReal + (st.vb === 'me' ? 0 : Scen.of(a2, 'val', Scen.sel())), 1)} üstünde${['y5', 'y1'].includes(st.vb) ? ` (BIS, ülke geneli)` : ''}`, `Home value: ${pctTxt(mdl.valReal + (st.vb === 'me' ? 0 : Scen.of(a2, 'val', Scen.sel())), 1)} a year above inflation${['y5', 'y1'].includes(st.vb) ? ' (BIS, nationwide)' : ''}`) : '',
        o.unit === 'XAU' ? L('Altının dolar fiyatı ABD enflasyonu kadar artar varsayıldı', 'Gold is assumed to rise with US inflation') : '',
      ].filter(Boolean);
    return `<p class="small muted">${s.map(esc).join('<br>')}<br><button type="button" class="link" id="pjSrc">${L('Kaynaklar ve ayarlar', 'Sources and settings')} ›</button></p>`;
  };
  const rmax = Math.max(100, Math.ceil((st.rent || { TRY: 30000, USD: 2000, AUD: 2500 }[p.currency] || 2000) * 4)),
    seg = (id, opts, val) => `<div class="seg small-seg n${Object.keys(opts).length}" id="${id}">${Object.entries(opts).map(([k, v]) => `<button type="button" data-v="${k}" class="${k === val ? 'on' : ''}">${mt(v)}</button>`).join('')}</div>`;
  box.innerHTML = `<section class="card pj" id="pjAm"><div class="spread"><h3>${L('Projeksiyon', 'Projection')}</h3><button type="button" class="btn small" id="pjFull">⤢ ${L('Yatık tam ekran', 'Full screen')}</button></div>
    <div class="scen-bar">${Scen.seg('pjScen')}<button type="button" class="btn small" data-scset="${a2 || 'all'}" aria-label="${L('Projeksiyon ayarları', 'Projection settings')}">⚙</button></div><p class="small muted scen-say">${Scen.says(a2)}</p>
    <div class="pj-chart"></div><div class="pj-legend small muted"><span><i class="past"></i>${L('gerçekleşen', 'actual')}</span><span><i></i>${L('seçili senaryo', 'chosen scenario')}</span><span><i class="band"></i>${L('iyi – kötü arası', 'good to bad')}</span>${o.value && z.latest ? `<span>${L('Ev değeri bugünden itibaren dahil', 'Home value included from today')}</span>` : ''}</div>
    <div id="pjOut" aria-live="polite"></div>
    ${pjSlider('rent', `${L('Aylık kira', 'Monthly rent')}${def.rent ? '' : ` <small>${L('şu an yok, deneme', 'none now, trial')}</small>`}`, { max: Math.max(rmax, Math.ceil(st.rent * 1.25)), step: pjStep(rmax), value: st.rent, txt: pjNum(st.rent) })}
    <div class="pj-row"><div class="spread"><span class="pj-lab">${L('Kendini ödesin istediğim ay', 'I want it paid back by')}</span><span class="pj-in"><input class="inp" type="month" id="pjTarget" value=""></span></div><p class="small" id="pjNeed" hidden></p></div>
    ${pjSlider('raise', `${L('Yıllık zam', 'Yearly raise')} <small>%</small>`, { max: p.currency === 'TRY' ? 80 : 15, step: 0.5, value: st.raise, txt: pjNum(st.raise, 1) })}<label class="pj-auto"><input type="checkbox" id="pjAuto" ${st.rAuto ? 'checked' : ''}> ${(r => (r === 100 ? L('Enflasyon kadar zam (her yıl beklenen enflasyon)', 'Raise with inflation (each year’s forecast)') : r ? L(`Enflasyonun %${pctN(r)} oranında zam (senaryodan)`, `Raise at ${pctN(r)}% of inflation (from the scenario)`) : L('Zam yok (senaryodan)', 'No raise (from the scenario)')))(Scen.of(a2, 'raise', Scen.sel()))}</label>
    ${legal ? `<p class="small muted">${L(`Konutta yasal tavan: TÜİK 12 aylık ortalaması ${pctTxt(legal)} (${monthLabel(Infl.lastKey('tuik'))}).`, `Legal cap for homes: TurkStat 12-month average ${pctTxt(legal)} (${monthLabel(Infl.lastKey('tuik'))}).`)}</p>` : ''}
    ${pjSlider('vac', `${L('Yılda boş kalan gün', 'Vacant days a year')}${def.rent ? ` <small>${L(`geçmişte ortalama ${def.vac}`, `past average ${def.vac}`)}</small>` : ''}`, { max: 180, step: 1, value: st.vac, txt: pjNum(st.vac, 0) })}
    <details class="more" id="pjMore" ${st.open ? 'open' : ''}><summary>${L('Varsayımlar', 'Assumptions')}</summary>
    <div class="fields2"><label class="fld"><span>${L('Yıllık gider (son 3 yıl ortalaması)', 'Yearly costs (3-year average)')}</span><input class="inp" id="pjCost" inputmode="decimal" value="${pjNum(st.cost, 0)}"></label><label class="fld"><span>${L('Yıllık diğer gelir', 'Yearly other income')}</span><input class="inp" id="pjOther" inputmode="decimal" value="${pjNum(st.other, 0)}"></label></div>
    <div class="pj-row"><span class="pj-lab">${L('Enflasyon', 'Inflation')}</span>${seg('pjBasis', { next: 'Tahmin|Forecast', y5: 'Son 5 yıl|Last 5 years', y1: 'Son 1 yıl|Last year' }, st.basis)}</div>
    <div class="pj-row"><span class="pj-lab">${L('Ev fiyatı artışı', 'Home price growth')}</span>${seg('pjVb', PJ_VB, st.vb)}<label class="fld" id="pjVgBox"><span>${L('Enflasyonun üstünde, yılda (%)', 'Above inflation, a year (%)')}</span><input class="inp" id="pjVg" inputmode="text" value="${pjNum(st.vg, 1)}"></label>${o.value ? (z.latest ? '' : `<p class="small late">${L('Bu eve değer girilmemiş; Değer sayfasından ekle.', 'No valuation entered; add one on the Value page.')}</p>`) : `<p class="small muted">${L('Hesaba girmesi için yukarıda "Bugünkü değeri kat"ı aç.', 'Turn on "Include current value" above to use it.')}</p>`}</div>
    ${fxOn ? `<div class="pj-row"><span class="pj-lab">${L('Dolar/TL', 'USD/TRY')}</span>${seg('pjFx', { calm: 'Sakin|Calm', market: 'Piyasa|Market', jump: 'Patlama|Jump' }, st.fx)}<div id="pjJump">${pjSlider('jumpY', L('Kaç yıl sonra', 'In how many years'), { min: 0.5, max: 10, step: 0.5, value: st.jumpY, txt: pjNum(st.jumpY, 1) })}${pjSlider('jump', `${L('Sıçrama', 'Jump')} <small>%</small>`, { max: 150, step: 1, value: st.jump, txt: pjNum(st.jump, 0) })}<div class="row"><button type="button" class="btn small" data-pjj="22">+%22 ${L('biriken fark', 'built-up gap')}</button><button type="button" class="btn small" data-pjj="60">+%60 ${L('2021 benzeri', 'like 2021')}</button></div></div></div>` : ''}
    </details>
    <div id="pjWarn"></div><div id="pjSrcBox"></div>
    <div class="row"><button type="button" class="btn small" id="pjReset">${L('Başa dön', 'Reset')}</button></div>
    <p class="small muted">${L('Yalnız deneme: kayıtlar değişmez. Kötü, ortalama ve iyi senaryoda boş gün, zam, gider, ev fiyatı ve kur Ayarlar › Projeksiyon ayarları’ndan gelir. Tahmindir, yatırım tavsiyesi değildir.', 'A trial only; no records change. Vacant days, raises, costs, home prices and rates in the three scenarios come from Settings › Projection settings. An estimate, not investment advice.')}</p></section>`;
  const root = $('#pjAm', box);
  let full = null,
    raf = 0,
    target = 0;
  const paint = (el, W, H) => (el.innerHTML = z.outTotal ? pjAmSVG(p, z, main, bad, good, W, H) : `<div class="pj-empty" style="height:90px">%0</div>`);
  const drawAll = () => {
    const c = $('.pj-chart', root);
    paint(c, Math.max(260, c.clientWidth || 320), 200);
    $('#pjOut', root).innerHTML = resultHTML();
    $('#pjWarn', root).innerHTML = noteHTML();
    $('#pjSrcBox', root).innerHTML = srcHTML();
    $('#pjSrc', root).onclick = () => {
      openInflation(p.currency);
    };
    pjPut(root, 'rent', pjNum(st.rent), st.rent);
    const r = st.rAuto ? (mdl.off(p.currency, 1) * Scen.of(a2, 'raise', Scen.sel())) / 100 : st.raise;
    pjPut(root, 'raise', pjNum(r, 1), r);
    pjPut(root, 'vac', pjNum(st.vac, 0), st.vac);
    $('#pjAuto', root).checked = st.rAuto;
    $('#pjVgBox', root).hidden = st.vb !== 'me';
    if (fxOn) {
      $('#pjJump', root).hidden = st.fx !== 'jump';
      pjPut(root, 'jump', pjNum(st.jump, 0), st.jump);
      pjPut(root, 'jumpY', pjNum(st.jumpY, 1), st.jumpY);
    }
    for (const [id, v] of [['pjBasis', st.basis], ['pjVb', st.vb], ['pjFx', st.fx]]) $$(`#${id} [data-v]`, root).forEach(b => b.classList.toggle('on', b.dataset.v === v));
    full?.();
  };
  const go = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      if (!root.isConnected && !full) return;
      calc();
      drawAll();
    });
  };
  const num = (t, fn, neg, read = parseAmount) => {
      const v = read(t);
      if (Number.isFinite(v) && (neg || v >= 0)) fn(v);
    },
    set = (k, v) => {
      st[k] = v;
      if (target && k !== 'rent') solve();
      go();
    },
    solve = () => {
      const need = $('#pjNeed', root),
        r = pjAmSolve(p, z, st, o, pjAmModel(p, z, st, o, R), target);
      need.hidden = false;
      if (r === null) return (need.textContent = L('Bu tarihe hiçbir kira yetmiyor.', 'No rent can reach this date.'));
      st.rent = r;
      need.textContent = r === 0 ? L('Kira olmadan da o tarihte kendini ödemiş oluyor.', 'It is paid back by then even without rent.') : L(`Gereken kira: ${m(r)}${def.rent ? ` (şimdiki ${m(def.rent)})` : ''}`, `Rent needed: ${m(r)}${def.rent ? ` (now ${m(def.rent)})` : ''}`);
    },
    setRent = v => {
      target = 0;
      $('#pjTarget', root).value = '';
      $('#pjNeed', root).hidden = true;
      set('rent', v);
    };
  pjTyping(root, go);
  pjBind(root, 'rent', setRent, t => num(t, setRent, false, pjAmt));
  pjBind(root, 'raise', v => ((st.rAuto = false), set('raise', v)), t => num(t, v => v <= 200 && ((st.rAuto = false), set('raise', v))));
  pjBind(root, 'vac', v => set('vac', v), t => num(t, v => set('vac', Math.min(365, v))));
  $('#pjAuto', root).onchange = e => {
    if (!e.target.checked) st.raise = Math.round((mdl.off(p.currency, 1) * Scen.of(a2, 'raise', Scen.sel())) / 10) / 10;
    set('rAuto', e.target.checked);
  };
  $('#pjTarget', root).onchange = e => {
    const v = e.target.value,
      q = /^\d{4}-\d{2}$/.test(v) ? pjMonths(k0, v) : 0;
    if (q < 1 || q > 480) return toast(L('Önümüzdeki 40 yıl içinden bir ay seç.', 'Pick a month within the next 40 years.'));
    target = q;
    solve();
    go();
  };
  $('#pjCost', root).oninput = e => num(e.target.value, v => set('cost', v), false, pjAmt);
  $('#pjOther', root).oninput = e => num(e.target.value, v => set('other', v), false, pjAmt);
  $('#pjVg', root).oninput = e => num(e.target.value, v => Math.abs(v) <= 50 && set('vg', v), true);
  $('#pjMore', root).ontoggle = e => (st.open = e.target.open);
  for (const [id, k] of [['pjBasis', 'basis'], ['pjVb', 'vb'], ['pjFx', 'fx']]) $$(`#${id} [data-v]`, root).forEach(b => (b.onclick = () => set(k, b.dataset.v)));
  if (fxOn) {
    pjBind(root, 'jump', v => set('jump', v), t => num(t, v => v <= 1000 && set('jump', v)));
    pjBind(root, 'jumpY', v => set('jumpY', v), t => num(t, v => v <= 40 && set('jumpY', v)));
    $$('[data-pjj]', root).forEach(b => (b.onclick = () => set('jump', +b.dataset.pjj)));
  }
  // Senaryo değişince denenen kira ve tutarlar kalır; boş gün yeni senaryodan gelir, sayfadaki başa baş tarihi de yenilenir
  bindScenSeg(() => {
    Object.assign(st, { vac: pjVac(p), sig: JSON.stringify(def) + Scen.sig(a2) });
    render();
  });
  $('#pjReset', root).onclick = () => {
    PJ.am.delete(p.id);
    pjAmCard(p, box, z, o, R);
  };
  $('#pjFull', root).onclick = () =>
    pjFull(`${p.name} · ${L('Amortisman', 'Payback')}`, (el, W, H) => {
      el.innerHTML = `<div class="pj-chart"></div><div class="pj-fout"></div><input type="range" class="pj-frange" min="0" max="${$('#pjs_rent', root).max}" step="${pjStep(rmax)}" value="${st.rent}" aria-label="${L('Aylık kira', 'Monthly rent')}">`;
      const c = $('.pj-chart', el),
        r = $('.pj-frange', el);
      full = () => {
        if (!el.isConnected) return (full = null);
        paint(c, W, Math.max(120, H - 126));
        $('.pj-fout', el).innerHTML = resultHTML() + `<div class="pj-res"><b>${L('Kira', 'Rent')} ${m(st.rent)}</b><span>${L('ayda', 'a month')}</span></div>`;
        if (r.dataset.hold !== '1') r.value = st.rent;
      };
      r.oninput = () => ((r.dataset.hold = '1'), setRent(+r.value));
      r.onchange = () => (r.dataset.hold = '');
      full();
    });
  calc();
  drawAll();
}
