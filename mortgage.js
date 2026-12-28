'use strict';
const Mortgage = (() => {
  // TR sabit tarihli resmi tatiller (dini bayramlar her yıl değiştiği için elle eklenir)
  const TR_FIXED = ['01-01', '04-23', '05-01', '05-19', '07-15', '08-30', '10-29'];
  const day = 86400000,
    time = d => Date.parse(d + 'T00:00:00Z'),
    iso = t => new Date(t).toISOString().slice(0, 10);
  const valid = d =>
    typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(time(d)) && iso(time(d)) === d;
  const shift = (d, n) => iso(time(d) + n * day);
  function month(d, n, anchor = +d.slice(-2)) {
    const [y, m] = d.split('-').map(Number);
    return iso(Date.UTC(y, m - 1 + n, Math.min(anchor, new Date(Date.UTC(y, m + n, 0)).getUTCDate())));
  }
  const round = x => Math.round((x + Number.EPSILON) * 100) / 100;
  const pmt = (b, r, n) => (r ? (b * r) / -Math.expm1(-Math.max(1, n) * Math.log1p(r)) : b / Math.max(1, n));
  const step = { monthly: 1, quarterly: 3, yearly: 12 },
    days = { weekly: 7, fortnight: 14 };
  function due(l, i) {
    if (step[l.freq]) return month(l.first, i * step[l.freq], +l.first.slice(-2));
    if (l.freq === 'twice') {
      const a = +l.first.slice(-2),
        b = l.other;
      return month(l.first, Math.floor((i + (a > b ? 1 : 0)) / 2), i % 2 ? b : a);
    }
    return shift(l.first, i * (days[l.freq] || l.interval));
  }
  function count(l, months) {
    if (
      !valid(l.start) ||
      !valid(l.first) ||
      l.first < l.start ||
      !Number.isInteger(months) ||
      months < 1 ||
      months > 1200
    )
      throw Error('Geçerli başlangıç, ilk taksit ve vade girin / Enter valid dates and term');
    const end = month(l.start, months);
    if (l.first > end) throw Error('İlk taksit vade sonundan sonra / First payment after maturity');
    let n = 0;
    while (n < 4000 && due(l, n) <= end) n++;
    if (n === 4000 && due(l, n) <= end) throw Error('En fazla 4000 taksit / Maximum 4000 payments');
    return n;
  }
  const kinds = ['rate', 'offset', 'extra', 'redraw', 'bank', 'charge', 'balance', 'fee'];
  function fail(field, tr, en) {
    const e = Error(tr + ' / ' + en);
    e.field = field;
    throw e;
  }
  function check(l) {
    if (!l) throw Error('Invalid loan');
    if (typeof l.name !== 'string' || !l.name.trim()) fail('name', 'Kredi adı gerekli', 'Enter loan name');
    if (!valid(l.start)) fail('start', 'Kredi başlangıç tarihi geçersiz', 'Invalid loan start');
    if (!valid(l.first) || l.first < l.start)
      fail('first', 'İlk taksit kredi başlangıcından önce olamaz', 'First payment cannot precede loan start');
    if (!valid(l.track)) fail('track', 'Gider takip tarihi geçersiz', 'Invalid expense tracking date');
    if (!['weekly', 'fortnight', 'monthly', 'twice', 'quarterly', 'yearly', 'custom'].includes(l.freq))
      fail('freq', 'Ödeme sıklığı geçersiz', 'Invalid frequency');
    if (!['daily', 'monthly'].includes(l.method))
      fail('method', 'Faiz yöntemi geçersiz', 'Invalid interest method');
    if (l.method === 'monthly' && l.freq !== 'monthly')
      fail('freq', 'Aylık faiz modeli aylık taksit gerektirir', 'Monthly rate requires monthly payments');
    if (!['compound', 'simple', 'free', 'manual'].includes(l.grace))
      fail('grace', 'Erteleme yöntemi seçin', 'Choose grace method');
    const range = (k, min, max, int = false) => {
      if (!Number.isFinite(l[k]) || l[k] < min || l[k] > max || (int && !Number.isInteger(l[k])))
        fail(
          k,
          k + ' alanını kontrol edin (' + min + '–' + max + ')',
          'Check ' + k + ' (' + min + '–' + max + ')',
        );
    };
    range('balance', 0.01, 1e12);
    range('rate', 0, 100);
    range('n', 1, 4000, true);
    range('skip', 0, 600, true);
    for (const k of ['bank', 'offset', 'extra', 'opening']) range(k, 0, 1e12);
    range('io', 0, l.n - 1, true);
    range('interval', 1, 365, true);
    range('post', 1, 31, true);
    range('other', 1, 31, true);
    range('delay', 0, 365, true);
    range('repeat', 0, 365, true);
    if (l.before !== undefined) range('before', 0, 365, true);
    if (l.freq === 'twice' && (l.other > 28 || +l.first.slice(-2) > 28 || l.other === +l.first.slice(-2)))
      fail('other', 'Ayda iki ödeme için farklı 1–28 günleri girin', 'Use distinct days 1–28');
    if (l.method === 'daily' && l.skip)
      fail('skip', 'Günlük model ilk taksit tarihini kullanır', 'Daily model uses first payment date');
    if (l.grace === 'manual' && !l.opening)
      fail('opening', 'Erteleme sonrası bakiye gerekli', 'Enter post-grace balance');
    if (l.repayMode && !['direct', 'half', 'annualized'].includes(l.repayMode))
      fail('repayMode', 'Taksit yöntemi geçersiz', 'Invalid repayment method');
    if (
      (l.repayMode === 'half' || l.repayMode === 'annualized') &&
      (l.freq !== 'fortnight' || l.method !== 'daily')
    )
      fail('repayMode', 'Bu yöntem 14 günlük ödemeler için', 'Method requires fortnightly payments');
    if (l.monthlyBank != null && (!Number.isFinite(l.monthlyBank) || l.monthlyBank < 0))
      fail('monthlyBank', 'Aylık banka taksiti geçersiz', 'Invalid monthly bank payment');
    if (l.termMonths != null && (!Number.isInteger(l.termMonths) || l.termMonths < 1 || l.termMonths > 1200))
      fail('termMonths', 'Vade ay sayısı geçersiz', 'Invalid term months');
    if (l.maturity && (!valid(l.maturity) || l.maturity <= l.first))
      fail('maturity', 'Kredi bitiş tarihi ilk taksitten sonra olmalı', 'Loan end date must be after the first repayment');
    if (
      l.holidays != null &&
      (!Array.isArray(l.holidays) || l.holidays.length > 3000 || l.holidays.some(d => !valid(d)))
    )
      fail('holidays', 'Tatil tarihlerini kontrol edin', 'Invalid holiday dates');
    if (
      !Array.isArray(l.events) ||
      l.events.length > 4000 ||
      l.events.some(
        e =>
          !valid(e.date) ||
          e.date < l.start ||
          !kinds.includes(e.kind) ||
          !Number.isFinite(e.value) ||
          e.value < 0 ||
          e.value > 1e12 ||
          (e.kind === 'rate' && e.value > 100) ||
          (e.cycle && !/^\d{4}-\d{2}$/.test(e.cycle)),
      )
    )
      fail('events', 'Hareket tarihini veya değerini kontrol edin', 'Invalid event date or value');
    if (time(due(l, l.n - 1)) - time(l.start) > 110 * 366 * day)
      fail('n', 'Vade 110 yılı aşamaz', 'Term exceeds 110 years');
  }
  // SA full-day observed public holidays. One-off holidays and bank exceptions can be entered manually.
  function saHolidays(y) {
    const d = (m, n) => iso(Date.UTC(y, m - 1, n)),
      wd = s => new Date(time(s)).getUTCDay();
    const observed = s => (wd(s) === 6 ? shift(s, 2) : wd(s) === 0 ? shift(s, 1) : s);
    const monday = (m, n) => {
      const a = d(m, 1);
      return shift(a, ((8 - wd(a)) % 7) + 7 * (n - 1));
    };
    const a = y % 19,
      b = Math.floor(y / 100),
      c = y % 100,
      e = b % 4,
      f = Math.floor((b + 8) / 25),
      g = Math.floor((b - f + 1) / 3),
      h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30,
      i = Math.floor(c / 4),
      k = c % 4,
      v = (32 + 2 * e + 2 * i - h - k) % 7,
      u = Math.floor((a + 11 * h + 22 * v) / 451),
      m = Math.floor((h + v - 7 * u + 114) / 31),
      n = ((h + v - 7 * u + 114) % 31) + 1;
    const easter = d(m, n),
      x = d(12, 25),
      box = d(12, 26);
    return [
      observed(d(1, 1)),
      observed(d(1, 26)),
      monday(3, 2),
      shift(easter, -2),
      shift(easter, -1),
      easter,
      shift(easter, 1),
      d(4, 25),
      monday(6, 2),
      monday(10, 1),
      x,
      box,
      ...(wd(x) === 6 || wd(x) === 0 ? [observed(x)] : []),
      ...(wd(box) === 6
        ? [shift(box, 2)]
        : wd(box) === 0
          ? [shift(box, 2)]
          : wd(box) === 1
            ? [shift(box, 1)]
            : []),
    ];
  }
  function calendar(l) {
    const manual = new Set(l.holidays || []),
      years = new Map();
    function isBusiness(d) {
      const w = new Date(time(d)).getUTCDay();
      if (w === 0 || w === 6 || manual.has(d)) return false;
      if (l.business === 'tr' && TR_FIXED.includes(d.slice(5))) return false;
      if (l.business === 'sa') {
        const y = +d.slice(0, 4);
        if (!years.has(y)) years.set(y, new Set(saHolidays(y)));
        if (years.get(y).has(d)) return false;
      }
      return true;
    }
    function next(d) {
      if (!l.business || l.business === 'none') return d;
      let k = 0;
      while (!isBusiness(d) && k++ < 30) d = shift(d, 1);
      return d;
    }
    return { isBusiness, next };
  }
  function suggestion(l, b, r, n) {
    const monthly = l.method === 'monthly';
    const factor = monthly
      ? 1
      : (days[l.freq] ||
          { monthly: 365 / 12, twice: 365 / 24, quarterly: 365 / 4, yearly: 365 }[l.freq] ||
          l.interval) / 365;
    if (l.repayMode === 'half' || l.repayMode === 'annualized') {
      const months = l.termMonths || Math.max(1, Math.round((l.n * 12) / 26));
      const raw = pmt(b, r / 12, (months * Math.max(1, n)) / l.n),
        contract = Math.round(raw),
        factor = l.repayMode === 'half' ? 0.5 : 12 / 26;
      return { value: contract * factor, selected: (l.monthlyBank || contract) * factor, monthly: raw };
    }
    return {
      value: pmt(b, r * factor, n) / (monthly && l.first === l.start ? 1 + r : 1),
      monthly: monthly ? pmt(b, r, n) : pmt(b, r / 12, Math.round(n * factor * 12)),
    };
  }
  function plan(l, paid = [], asOf = null) {
    check(l);
    const monthly = l.method === 'monthly',
      cal = calendar(l),
      business = !!l.business && l.business !== 'none' && !monthly;
    let rate = l.rate,
      bank = l.bank,
      bal = l.balance,
      accrued = 0,
      billed = 0,
      saved = 0,
      interest = 0,
      added = 0,
      variance = 0,
      fees = 0;
    const offset = new Map([['main', l.offset]]),
      off = () => [...offset.values()].reduce((s, x) => s + x, 0);
    // Sabit taksitli (annuity) model: ödemesiz dönemde biriken faiz bakiyeye eklenir (opening); vergi için faiz sayılır ve taksitlere oransal dağıtılır.
    const annuity = l.model === 'annuity' && l.method === 'monthly',
      capFactor = annuity && l.grace === 'manual' && l.opening > 0 ? l.balance / l.opening : 1;
    if (monthly)
      bal =
        l.grace === 'manual'
          ? l.opening
          : bal *
            (l.grace === 'simple'
              ? 1 + (rate / 100) * l.skip
              : l.grace === 'compound'
                ? (1 + rate / 100) ** l.skip
                : 1);
    const initial = bal,
      initialSuggestion = suggestion(l, bal, rate / 100, l.n - l.io);
    let regular = initialSuggestion.selected ?? initialSuggestion.value;
    const rows = [],
      postings = [],
      checks = [],
      events = [...l.events].sort((a, b) => a.date.localeCompare(b.date)),
      paidMap = new Map(paid.filter(t => !t.seq).map(t => [t.due, t])),
      paidSeq = new Map(paid.filter(t => t.seq).map(t => [t.seq, t])),
      maxSeq = Math.max(0, ...paid.map(t => t.seq || 0));
    const chargeByCycle = new Map();
    for (const e of events)
      if (e.kind === 'charge') {
        // Override that billing month, including postings shifted a few days.
        const cycle = e.cycle || e.date.slice(0, 7);
        if (chargeByCycle.has(cycle))
          fail(
            'events',
            'Bir faiz döneminde yalnız bir kesinti girin',
            'One actual posting per billing cycle',
          );
        chargeByCycle.set(cycle, e);
      }
    let cur = l.start,
      j = 0,
      postMonth = l.start.slice(0, 7) + '-01',
      previousBusinessBalance = bal,
      previousBusinessOffset = off(),
      snapshot = null;
    const dateForPost = () => cal.next(month(postMonth, 0, l.post));
    if (dateForPost() <= cur && !chargeByCycle.has(postMonth.slice(0, 7))) postMonth = month(postMonth, 1, 1);
    function postingDate() {
      return chargeByCycle.get(postMonth.slice(0, 7))?.date || dateForPost();
    }
    function takeSnapshot() {
      return {
        date: cur,
        balance: round(bal),
        accrued: round(accrued),
        rate,
        offset: round(off()),
        interest: round(interest + initial - l.balance),
        fees: round(fees),
        saved: round(saved),
      };
    }
    // End-of-day balances. On a non-business day use the previous business day's loan and offset balances.
    function advance(next) {
      if (next < cur)
        throw Error('Ödeme veya faiz kesim tarihleri sırasız / Out-of-order payment or posting dates');
      while (cur < next) {
        if (asOf !== null && asOf === cur && !snapshot) snapshot = takeSnapshot();
        if (!monthly) {
          if (!business || cal.isBusiness(cur)) {
            previousBusinessBalance = bal;
            previousBusinessOffset = off();
          }
          const b = business ? previousBusinessBalance : bal,
            o = business ? previousBusinessOffset : off();
          accrued += (Math.max(0, b - o) * rate) / 36500;
          saved += (Math.min(o, b) * rate) / 36500;
        }
        // Jump over unchanged days when business-day balances are not needed.
        if (!business && (!asOf || snapshot || asOf > next || asOf < cur)) {
          const remaining = (time(next) - time(cur)) / day - 1;
          if (!monthly) {
            accrued += (remaining * Math.max(0, bal - off()) * rate) / 36500;
            saved += (remaining * Math.min(off(), bal) * rate) / 36500;
          }
          cur = next;
        } else cur = shift(cur, 1);
      }
    }
    for (let i = 0; i < l.n; i++) {
      const date = due(l, i),
        scheduled = cal.next(date),
        actual = paidSeq.get(i + 1) ?? paidMap.get(date),
        end = actual?.date || scheduled;
      if (bal <= 0 && accrued <= 0 && !actual && !paid.some(t => (!t.seq && t.due >= date)) && maxSeq <= i) break;
      const before = bal;
      while (true) {
        const next = [end, events[j]?.date, monthly ? null : postingDate()].filter(Boolean).sort()[0];
        advance(next);
        const balances = [];
        while (events[j]?.date === next) {
          const e = events[j++];
          if (e.kind === 'offset') offset.set(e.account || 'main', e.value);
          if (e.kind === 'rate') {
            rate = e.value;
            {
              const v = suggestion(l, bal, rate / 100, l.n - Math.max(i, l.io));
              regular = v.selected ?? v.value;
            }
          }
          if (e.kind === 'bank') bank = e.value;
          if (e.kind === 'extra') {
            added += Math.min(bal, e.value);
            bal = Math.max(0, bal - e.value);
          }
          if (e.kind === 'redraw') bal += e.value;
          if (e.kind === 'fee') {
            bal += e.value;
            fees += e.value;
          }
          if (e.kind === 'balance') balances.push(e);
        }
        if (!monthly && next === postingDate()) {
          const actualCharge = chargeByCycle.get(postMonth.slice(0, 7)),
            est = round(accrued),
            charge = actualCharge?.value ?? est;
          variance += charge - est;
          interest += charge;
          billed += charge;
          bal += charge;
          accrued = 0;
          postings.push({
            date: next,
            cycle: postMonth.slice(0, 7),
            estimate: est,
            amount: charge,
            verified: !!actualCharge,
            balance: round(bal),
          });
          postMonth = month(postMonth, 1, 1);
        }
        if (next === end) {
          if (monthly && !(i === 0 && end === l.start)) {
            const charge = round((Math.max(0, bal - off()) * rate) / 100);
            saved += (Math.min(off(), bal) * rate) / 100;
            interest += charge;
            billed += charge;
            bal += charge;
          }
          // Final daily payoff includes all interest accumulated and not yet charged.
          const requested = (bank || (i < l.io ? billed : round(regular))) + l.extra;
          if (!monthly && accrued > 0 && (actual?.amount ?? requested) >= bal) {
            const charge = round(accrued);
            bal += charge;
            interest += charge;
            billed += charge;
            accrued = 0;
          }
          const expected = round(Math.min(bal, requested)),
            amount = actual?.amount ?? expected;
          const rawInterest = round(Math.min(amount, billed)),
            estInterest = annuity ? round(amount - round((amount - rawInterest) * capFactor)) : rawInterest,
            part = actual?.interest ?? estInterest;
          if (actual && monthly && !annuity) {
            const allocated = actual.interestVerified === false ? estInterest : part;
            bal += allocated - estInterest;
            interest += allocated - estInterest;
            variance += allocated - estInterest;
            billed += allocated - estInterest;
          }
          billed = Math.max(
            0,
            round(
              billed -
                (annuity ? rawInterest : monthly && actual?.interestVerified !== false ? part : estInterest),
            ),
          );
          bal = Math.max(0, round(bal - amount));
          rows.push({
            date,
            scheduled,
            i,
            amount,
            expected,
            interest: part,
            estInterest,
            principal: round(amount - part),
            balance: bal,
            contract: annuity ? round(bal * capFactor) : bal,
            rate,
            off: off(),
            saved: round(saved),
            accrued: round(accrued),
            charged: round(interest),
            variance: round(variance),
            added,
            actual,
            before,
          });
          for (const e of balances)
            checks.push({ date: next, estimate: round(bal), actual: e.value, diff: round(e.value - bal) });
          break;
        }
        for (const e of balances)
          checks.push({ date: next, estimate: round(bal), actual: e.value, diff: round(e.value - bal) });
      }
    }
    if (asOf && !snapshot) {
      snapshot =
        asOf < l.start
          ? { date: asOf, balance: 0, accrued: 0, interest: 0, rate: l.rate, offset: 0, fees: 0, saved: 0 }
          : takeSnapshot();
    }
    return {
      rows,
      postings,
      checks,
      snapshot,
      capFactor,
      initial: round(initial),
      suggested: round(initialSuggestion.value),
      monthlySuggested: round(initialSuggestion.monthly),
      remaining: round(bal + accrued),
      saved: round(saved),
      interest: round(interest + accrued + initial - l.balance),
      fees: round(fees),
    };
  }
  function reminders(l, rows, today, end) {
    const out = [];
    if (!l.notify || l.closed) return out;
    for (const t of rows) {
      if (t.actual || !t.amount || t.date < l.track) continue;
      const dueDate = t.scheduled || t.date;
      if (l.before > 0) {
        const early = shift(dueDate, -l.before);
        if (early >= today && early <= end)
          out.push({ id: 'loan:' + l.id + ':' + t.date + ':before', tarih: early, row: t });
      }
      let d = shift(dueDate, l.delay);
      if (l.repeat && d < today) d = shift(d, Math.ceil((time(today) - time(d)) / day / l.repeat) * l.repeat);
      while (d >= today && d <= end) {
        out.push({ id: 'loan:' + l.id + ':' + t.date + ':' + d, tarih: d, row: t });
        if (!l.repeat) break;
        d = shift(d, l.repeat);
      }
    }
    return out;
  }
  return { plan, check, valid, month, shift, round, reminders, due, count, calendar, pmt };
})();
if (typeof module !== 'undefined') module.exports = Mortgage;
