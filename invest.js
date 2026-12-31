/* Yatırım ve amortisman (v0.3.1)
   Elimizden çıkan: alış ödemeleri, alış masrafları, giderler, ödenen kredi taksitleri (her biri kendi gününün kuruyla)
                   + bugün kapatırsak kalan anapara (bugünün kuruyla).
   Elimize geçen:  gelirler (kendi gününün kuruyla) + isteğe bağlı bugünkü değer.
   Birimler: TRY / USD / AUD / XAU (gram altın). Enflasyon: para biriminin kendi ülkesinin TÜFE'si (altında yok).
   Veri: enflasyon gömülü tablo + Dünya Bankası (yıllık ortalama TÜFE değişimi), altın freegoldapi (aylık, 2013–) + xaus (son 5 yıl günlük).
   Elle girilen düzeltmeler pCloud'da _veri/ekveri.json dosyasında eşitlenir. */
'use strict';

const INV_UNITS = ['TRY', 'USD', 'AUD', 'XAU'];
const GRAM_PER_OZ = 31.1034768;
const CUR_COUNTRY = { TRY: 'TR', USD: 'US', AUD: 'AU' };
const IMF_CODE = { TR: 'TUR', US: 'USA', AU: 'AUS' };
const INV_FIRST_YEAR = 2013;
/* Uygulamayla gelen tablo (yıllık ortalama TÜFE, %): 2012–2025 Dünya Bankası, diğerleri ve ABD 2025 IMF; 2026+ IMF tahmini.
   İnternetten veri gelmese de hesap yapılır; yeni yılın kesin rakamı gelince üstüne yazılır. */
const CPI_BASE = {
  TR: { 2000: 55.0, 2001: 54.2, 2002: 45.1, 2003: 25.3, 2004: 8.6, 2005: 8.1, 2006: 9.6, 2007: 8.8, 2008: 10.4, 2009: 6.2, 2010: 8.6, 2011: 6.5, 2012: 8.89, 2013: 7.49, 2014: 8.85, 2015: 7.67, 2016: 7.78, 2017: 11.14, 2018: 16.33, 2019: 15.18, 2020: 12.28, 2021: 19.6, 2022: 72.31, 2023: 53.86, 2024: 58.51, 2025: 34.88, 2026: 31.2, 2027: 26.5, 2028: 20.6 },
  US: { 2000: 3.4, 2001: 2.8, 2002: 1.6, 2003: 2.3, 2004: 2.7, 2005: 3.4, 2006: 3.2, 2007: 2.9, 2008: 3.8, 2009: -0.3, 2010: 1.6, 2011: 3.1, 2012: 2.07, 2013: 1.46, 2014: 1.62, 2015: 0.12, 2016: 1.26, 2017: 2.13, 2018: 2.44, 2019: 1.81, 2020: 1.23, 2021: 4.7, 2022: 8.0, 2023: 4.12, 2024: 2.95, 2025: 2.7, 2026: 3.6, 2027: 2.8, 2028: 2.1 },
  AU: { 2000: 4.5, 2001: 4.4, 2002: 3.0, 2003: 2.7, 2004: 2.3, 2005: 2.7, 2006: 3.6, 2007: 2.4, 2008: 4.3, 2009: 1.8, 2010: 2.9, 2011: 3.4, 2012: 1.76, 2013: 2.45, 2014: 2.49, 2015: 1.51, 2016: 1.28, 2017: 1.95, 2018: 1.91, 2019: 1.61, 2020: 0.85, 2021: 2.86, 2022: 6.59, 2023: 5.6, 2024: 3.17, 2025: 2.87, 2026: 3.9, 2027: 3.1, 2028: 2.5 },
};
const CPI_BASE_EST = 2026;

/* ---------- Ek veri: enflasyon ve altın ---------- */
const ExtraData = {
  cpi: null, // {fetched, imf:{TR:{y:pct}}, est:{TR:[years]}, error}
  gold: null, // {fetched, pts:[[date, usdPerOz]], src:{...}, error}
  manual: null, // {updatedAt, cpi:{TR:{y:pct}}, gold:{'YYYY-MM': usd}}
  async load() {
    await Infl.load();
    await Market.load();
    if (this.manual) return;
    const c = (await DB.get('meta', 'cpi')) || {};
    this.cpi = this.withBase(c.wb ? c : { id: 'cpi' });
    this.gold = (await DB.get('meta', 'gold')) || { id: 'gold', pts: [] };
    this.manual = (await DB.get('meta', 'extraData')) || { id: 'extraData', updatedAt: 0, cpi: {}, gold: {} };
  },
  /** Gömülü tablo + internetten gelen kesin rakamlar */
  withBase(c) {
    const imf = {},
      est = {};
    for (const co of Object.keys(CPI_BASE)) {
      const got = c.wb?.[co] || {};
      imf[co] = { ...CPI_BASE[co], ...got };
      est[co] = Object.keys(imf[co]).map(Number).filter(y => y >= CPI_BASE_EST && !(y in got));
    }
    return { ...c, id: 'cpi', imf, est };
  },
  async saveManual() {
    this.manual.updatedAt = Date.now();
    await DB.put('meta', this.manual);
    Sync.schedule();
  },
  /** Günde bir kez yenile (ya da zorla) */
  async refresh(force = false) {
    await this.load();
    // Oturumda günde bir deneme (hata olsa bile tekrar tekrar istek atmaz)
    if (!force && this._tried === todayISO()) return;
    this._tried = todayISO();
    const today = todayISO(),
      jobs = [Infl.refresh(force), Market.refresh(force)];
    if (D.props.some(saWanted)) jobs.push(Market.refreshSA(force));
    if (D.props.some(usWanted)) jobs.push(Market.refreshUS(force));
    if (force || this.cpi.fetched !== today) jobs.push(this.fetchCPI());
    if (force || this.gold.fetched !== today) jobs.push(this.fetchGold());
    await Promise.all(jobs);
  },
  /** Kesin yıllık rakamlar: Dünya Bankası (yılda bir güncellenir). Alınamazsa gömülü tablo geçerlidir. */
  async fetchCPI() {
    const today = todayISO();
    try {
      const r = await fetch(
        `https://api.worldbank.org/v2/country/TUR;USA;AUS/indicator/FP.CPI.TOTL.ZG?format=json&per_page=200&date=2020:${today.slice(0, 4)}`,
        { referrerPolicy: 'no-referrer', cache: 'no-store', signal: rateTimeout() },
      );
      if (!r.ok) throw Error('HTTP ' + r.status);
      const j = await r.json(),
        wb = {};
      for (const x of (Array.isArray(j) && j[1]) || []) {
        const c = Object.keys(IMF_CODE).find(k => IMF_CODE[k] === x?.countryiso3code);
        if (c && x.value != null && Number.isFinite(+x.value)) (wb[c] = wb[c] || {})[x.date] = Math.round(+x.value * 100) / 100;
      }
      if (!Object.keys(wb.TR || {}).length) throw Error(L('yanıt boş', 'empty response'));
      this.cpi = this.withBase({ wb, fetched: today, error: '' });
      await DB.put('meta', { id: 'cpi', wb, fetched: today, error: '' });
    } catch (e) {
      this.cpi = { ...this.withBase(this.cpi || {}), error: L('Yeni veri alınamadı; uygulamadaki tablo kullanılıyor', 'No new data; the built-in table is used') };
    }
  },
  async fetchGold() {
    const pts = new Map((this.gold.pts || []).map(([d, p, s]) => [d, { p, s: s || 'f' }])),
      src = { ...(this.gold.src || {}) },
      errs = [];
    // 2013–2024 aylık + 2025 sonrası günlük (son kayıt eski olabilir)
    if (!src.freegold || this.gold.fetched !== todayISO()) {
      try {
        const r = await fetch('https://freegoldapi.com/data/latest.csv', { referrerPolicy: 'no-referrer', cache: 'no-store' });
        if (!r.ok) throw Error('HTTP ' + r.status);
        let n = 0,
          last = '';
        for (const line of (await r.text()).split(/\r?\n/)) {
          const [d, p] = line.split(',');
          if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d < INV_FIRST_YEAR - 1 + '-01-01') continue;
          const v = +p;
          if (!(v > 0)) continue;
          if (!pts.has(d) || pts.get(d).s !== 'x') pts.set(d, { p: v, s: d.endsWith('-01') && d < '2025-01-01' ? 'm' : 'f' });
          n++;
          last = d > last ? d : last;
        }
        src.freegold = { n, last };
      } catch (e) {
        errs.push('freegoldapi: ' + e.message);
      }
    }
    // Son 5 yıl günlük
    try {
      const r = await fetch('https://xaus.com/api/v1/history?days=2000&compact=1', { referrerPolicy: 'no-referrer', cache: 'no-store' });
      if (!r.ok) throw Error('HTTP ' + r.status);
      const j = await r.json();
      let n = 0,
        first = '',
        last = '';
      for (const x of j.points || []) {
        const d = String(x.d || '').slice(0, 10),
          v = +x.c;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !(v > 0)) continue;
        pts.set(d, { p: v, s: 'x' });
        n++;
        first = !first || d < first ? d : first;
        last = d > last ? d : last;
      }
      src.xaus = { n, first, last };
    } catch (e) {
      errs.push('xaus: ' + e.message);
    }
    const arr = [...pts.entries()]
      .map(([d, x]) => [d, typeof x === 'object' ? x.p : x, typeof x === 'object' ? x.s : 'f'])
      .sort((a, b) => a[0].localeCompare(b[0]));
    this.gold = { id: 'gold', fetched: errs.length === 2 ? this.gold.fetched || '' : todayISO(), pts: arr, src, error: errs.join(' · ') };
    await DB.put('meta', this.gold);
  },
  /** Yıllık enflasyon (%): elle girilen > tablo; yoksa en yakın bilinen yıl */
  cpiPct(country, year) {
    const m = this.manual?.cpi?.[country]?.[year];
    if (Number.isFinite(m)) return m;
    const t = this.cpi?.imf?.[country] || {};
    if (Number.isFinite(t[year])) return t[year];
    const ys = Object.keys(t).map(Number).sort((a, b) => a - b);
    if (!ys.length) return null;
    return t[year < ys[0] ? ys[0] : ys.at(-1)];
  },
  /** Fiyat düzeyi (2000-01-01 = 1); yıl içinde eşit dağıtılır */
  cpiLevel(country, date) {
    if (Infl.st) return Infl.level(Object.keys(CUR_COUNTRY).find(c => CUR_COUNTRY[c] === country), date);
    const y = +date.slice(0, 4),
      start = Date.UTC(y, 0, 1),
      frac = (Date.parse(date + 'T00:00:00Z') - start) / (Date.UTC(y + 1, 0, 1) - start);
    let L1 = 1;
    for (let k = 2000; k < y; k++) {
      const p = this.cpiPct(country, k);
      if (p == null) return null;
      L1 *= 1 + p / 100;
    }
    const p = this.cpiPct(country, y);
    return p == null ? null : L1 * Math.pow(1 + p / 100, frac);
  },
  /** Bir tarihteki parayı bugünün parasına taşıma katsayısı */
  cpiFactor(country, date, today = todayISO()) {
    const a = this.cpiLevel(country, date),
      b = this.cpiLevel(country, today);
    return a && b ? b / a : null;
  },
  /** O günün altın fiyatı (USD/ons): elle girilen ay > günlük (7 gün geriye) > o ayın aylık değeri */
  goldUSD(date) {
    const m = this.manual?.gold?.[date.slice(0, 7)];
    if (m > 0) return m;
    const a = this.gold?.pts || [];
    let lo = 0,
      hi = a.length - 1,
      k = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (a[mid][0] <= date) {
        k = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (k < 0) return null;
    const [d, p, s] = a[k],
      gap = (Date.parse(date) - Date.parse(d)) / 86400000;
    if (s === 'm' ? d.slice(0, 7) === date.slice(0, 7) || gap <= 31 : gap <= 7) return p;
    return gap <= 40 ? p : null;
  },
  goldLast() {
    const a = this.gold?.pts || [];
    return a.length ? a.at(-1) : null;
  },
  /** pCloud _veri/ekveri.json: elle girilenler (yeni olan kazanır) */
  async sync(vid) {
    await this.load();
    const name = 'ekveri.json',
      f = await PCloud.findFile(vid, name);
    let remote = null;
    if (f) {
      try {
        remote = JSON.parse(await PCloud.readText(f.fileid));
      } catch {}
    }
    if (remote && remote.app === 'kira-defteri-ek' && (remote.updatedAt || 0) > (this.manual.updatedAt || 0)) {
      const clean = o => (o && typeof o === 'object' ? o : {});
      this.manual = { id: 'extraData', updatedAt: remote.updatedAt, cpi: clean(remote.cpi), gold: clean(remote.gold) };
      await DB.put('meta', this.manual);
      return 1;
    }
    if (!remote || (this.manual.updatedAt || 0) > (remote.updatedAt || 0)) {
      if (!this.manual.updatedAt) return 0;
      await PCloud.upload(
        vid,
        name,
        new Blob([JSON.stringify({ app: 'kira-defteri-ek', updatedAt: this.manual.updatedAt, cpi: this.manual.cpi, gold: this.manual.gold })], {
          type: 'application/json',
        }),
      );
    }
    return 0;
  },
};

/* ---------- Hesap ---------- */
/** Enflasyon kutusu birim başına hatırlanır; TL'de kendiliğinden açıktır (enflasyonsuz TL oranı yanıltır) */
const invPrefs = () => {
  const o = { unit: 'USD', value: true, inflBy: {}, ...(store('invPrefs') || {}) };
  return { ...o, infl: o.unit !== 'XAU' && (o.inflBy[o.unit] ?? o.unit === 'TRY') };
};
const setInvPrefs = ({ infl, ...o }) => {
  const cur = invPrefs(),
    next = { ...cur, ...o };
  if (infl !== undefined) next.inflBy = { ...cur.inflBy, [next.unit]: infl };
  delete next.infl;
  store('invPrefs', next);
};
function fmtUnit(v, unit) {
  if (v == null || !Number.isFinite(v)) return '—';
  if (unit === 'XAU') return fmtNum(Math.round(v * 10) / 10) + ' gr';
  return fmtMoney(Math.round(v), unit).replace(/[,.]00(?=\D*$)/, '');
}
/** Bir kaydın seçilen birimdeki değeri (kendi gününün kuruyla), enflasyon isteğe bağlı */
function invVal(t, unit, infl) {
  let v;
  if (unit === 'XAU') {
    const usd = FX.of(t, 'USD'),
      g = ExtraData.goldUSD(t.date);
    v = usd != null && g ? (usd / g) * GRAM_PER_OZ : null;
  } else v = FX.of(t, unit);
  if (v == null) return null;
  if (infl && unit !== 'XAU') {
    const f = ExtraData.cpiFactor(CUR_COUNTRY[unit], t.date);
    if (f == null) return null;
    v *= f;
  }
  return v;
}
/** Bugünkü tutarı birime çevir (bugünün kuru; altın en son fiyat) */
function invToday(amount, cur, unit, R) {
  if (!R && cur !== unit) return null;
  if (unit === 'XAU') {
    const usd = FX.conv(amount, cur, 'USD', R),
      g = ExtraData.goldLast()?.[1];
    return usd != null && g ? (usd / g) * GRAM_PER_OZ : null;
  }
  return FX.conv(amount, cur, unit, R);
}
/** Planına göre vadesi geçmiş ama onaylanmamış kredi taksitleri: ödenmiş sayılır (kalan borç da buna göre hesaplanıyor) */
const invRateMap = new Map();
function loanAssumed(p) {
  const today = todayISO(p),
    out = [];
  for (const l of D.loans.filter(x => x.propertyId === p.id && !x.closed)) {
    const z = plans.get(l.id);
    if (!z || z.error || !z.rows) continue;
    for (const r of z.rows) {
      const d = r.scheduled || r.date;
      if (!d || d > today) continue;
      if (r.actual || !(r.amount > 0) || legacyPayments(p, l, r).length) continue;
      const fx = invRateMap.get(d);
      out.push({ id: `plan-${l.id}-${r.i}`, type: 'out', propertyId: p.id, currency: p.currency, date: d, amount: r.amount, interest: r.interest, loanId: l.id, category: 'Kredi', assumed: true, ...(fx ? { fx } : {}) });
    }
  }
  return out;
}
function invCalc(p, unit, opts, R) {
  const today = todayISO(p),
    assumed = loanAssumed(p),
    txs = D.tx.filter(t => t.propertyId === p.id && !t.pending && Number.isFinite(t.amount) && t.amount > 0 && t.date <= today).concat(assumed),
    br = { payment: 0, acq_gov: 0, acq_agent: 0, acq_loan: 0, acq_other: 0, interest: 0, principal: 0, loan: 0, opex: 0, tax: 0 },
    items = {},
    add = (g, label, v) => {
      br[g] += v;
      items[g] = items[g] || Object.create(null);
      items[g][label] = (items[g][label] || 0) + v;
    },
    years = {},
    months = new Map();
  let out = 0,
    got = 0,
    missing = 0,
    last12in = 0,
    last12opex = 0;
  const from12 = addDays(today, -365);
  for (const t of txs) {
    const v = invVal(t, unit, opts.infl);
    if (v == null) {
      missing++;
      continue;
    }
    const y = t.date.slice(0, 4),
      k = t.date.slice(0, 7);
    years[y] = years[y] || { in: 0, out: 0 };
    if (!months.has(k)) months.set(k, { in: 0, out: 0 });
    if (t.type === 'in') {
      got += v;
      years[y].in += v;
      months.get(k).in += v;
      if (t.date > from12) last12in += v;
      continue;
    }
    out += v;
    years[y].out += v;
    months.get(k).out += v;
    const grp = Categories.group(t.category, 'out'),
      loanName = t.loanId ? D.loans.find(l => l.id === t.loanId)?.name || L('Kredi', 'Loan') : t.category;
    if (t.acqPart === 'payment' || t.category === 'Alış Ödemesi') add('payment', t.desc || L('Peşinat', 'Deposit'), v);
    else if (Categories.isAcq(t)) {
      const info = acqTypeInfo(p, t.acqType || 'other');
      add('acq_' + info.group, info.key === 'other' ? t.desc || info.label : info.label, v);
    } else if (t.loanId || grp === 'loan') {
      if (t.loanId && Number.isFinite(t.interest) && t.amount > 0) {
        const share = Math.min(1, Math.max(0, t.interest / t.amount));
        add('interest', loanName, v * share);
        add('principal', loanName, v * (1 - share));
      } else if (t.category === 'Kredi Faizi') add('interest', loanName, v);
      else if (t.category === 'Kredi Anapara') add('principal', loanName, v);
      else add('loan', loanName, v);
    } else if (grp === 'tax') add('tax', Categories.label(t.category, I18N.lang, 'out'), v);
    else {
      add('opex', Categories.label(t.category, I18N.lang, 'out') || t.desc, v);
      if (t.date > from12) last12opex += v;
    }
  }
  const loans = D.loans.filter(l => l.propertyId === p.id && !l.closed),
    debtLocal = loans.reduce((s, l) => Money.add(s, loanDebt(l) || 0), 0),
    debt = debtLocal ? invToday(debtLocal, p.currency, unit, R) : 0,
    latest = valueRows(p).at(-1),
    value = latest ? invToday(latest.amount, p.currency, unit, R) : null,
    outTotal = out + (debt || 0),
    gotTotal = got + (opts.value && value ? value : 0),
    partial = !!(missing || (debtLocal && debt == null) || (opts.value && latest && value == null)),
    ratio = !partial && outTotal > 0 ? gotTotal / outTotal : null,
    net12 = (last12in - last12opex) / 12;
  // Başa baş tahmini: son 12 ayın aylık net geliri (kira − işletme gideri) sürerse
  let payback = null;
  if (ratio != null && ratio >= 1) payback = 'done';
  else if (!partial && net12 > 0 && outTotal > 0) {
    const m = Math.ceil((outTotal - gotTotal) / net12);
    if (m < 12 * 60) payback = addMonthsISO(today, m);
  }
  // Birikimli seri (ay ay)
  const keys = [...months.keys()].sort(),
    series = [];
  let co = 0,
    ci = 0;
  for (const k of keys) {
    co += months.get(k).out;
    ci += months.get(k).in;
    series.push([k, co, ci]);
  }
  return { unit, partial, out, got, debt, debtLocal, value, latest, outTotal, gotTotal, ratio, ret: gotTotal - outTotal, br, items, years, series, missing, payback, net12, loans, count: txs.length, assumed: assumed.length };
}

/* ---------- Grafikler (SVG, dış kütüphane yok) ---------- */
const INV_C = { out: 'var(--cost)', in: 'var(--flow)', ok: 'var(--in)', gray: 'var(--line)', value: '#8578ce', debt: '#8699aa' };
function ringSVG(ratio, size = 104) {
  const r = size / 2 - 8,
    c = 2 * Math.PI * r,
    pct = ratio == null ? 0 : Math.max(0, ratio),
    shown = Math.min(1, pct),
    text = ratio == null ? '—' : size <= 80 && pct >= 10 ? '999%+' : pct >= 100 ? '9999%+' : yrPct(pct,0),
    col = pct >= 1 ? INV_C.ok : pct >= 0.5 ? INV_C.in : INV_C.out;
  return `<svg class="inv-ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${L('Amortisman', 'Payback')} ${ratio == null ? '—' : yrPct(pct,0)}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${INV_C.gray}" stroke-width="10"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${shown ? col : 'none'}" stroke-width="10" stroke-linecap="round" stroke-dasharray="${(shown * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 ${size / 2} ${size / 2})"/><text x="${size / 2}" y="${size / 2 + 6}" text-anchor="middle" fill="currentColor" font-size="${size > 80 ? (pct >= 10 ? 16 : 20) : 11}" font-weight="600">${text}</text></svg>`;
}
/** Birikimli çizgi: harcanan ve gelen; bugün noktasında kalan borç eklenmiş seviye ve başa baş tahmini.
    31.12.2026'da bu hali istendi (0.48.0'da kalkmıştı); işaretleri kaldırma. */
function cumulativeSVG(z) {
  const s = z.series;
  if (s.length < 2) return `<p class="small muted">${L('Grafik için en az iki ayın kaydı gerekli.', 'At least two months of entries are needed.')}</p>`;
  const W = 340,
    H = 160,
    pl = 8,
    pr = 8,
    pt = 12,
    pb = 22,
    first = s[0][0],
    endKey = z.payback && z.payback !== 'done' ? z.payback.slice(0, 7) : s.at(-1)[0],
    mIdx = k => (+k.slice(0, 4) - +first.slice(0, 4)) * 12 + (+k.slice(5, 7) - +first.slice(5, 7)),
    n = Math.max(1, mIdx(endKey)),
    top = Math.max(z.outTotal, z.gotTotal, ...s.map(x => Math.max(x[1], x[2]))) * 1.05 || 1,
    X = k => pl + ((W - pl - pr) * mIdx(k)) / n,
    Y = v => pt + (H - pt - pb) * (1 - v / top),
    line = (i, col, dash = '') =>
      `<polyline points="${s.map(x => X(x[0]).toFixed(1) + ',' + Y(x[i]).toFixed(1)).join(' ')}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" ${dash}/>`;
  const lastK = s.at(-1)[0],
    yStart = first.slice(0, 4),
    yEnd = endKey.slice(0, 4);
  let extra = '';
  if (z.debt > 0)
    extra += `<line x1="${X(lastK)}" y1="${Y(s.at(-1)[1])}" x2="${X(lastK)}" y2="${Y(z.outTotal)}" stroke="${INV_C.out}" stroke-width="2" stroke-dasharray="2 3"/><circle cx="${X(lastK)}" cy="${Y(z.outTotal)}" r="4" fill="${INV_C.out}"><title>${L('Kalan borç dahil', 'Incl. remaining debt')}: ${fmtUnit(z.outTotal, z.unit)}</title></circle>`;
  if (z.payback && z.payback !== 'done')
    extra += `<line x1="${X(lastK)}" y1="${Y(z.gotTotal)}" x2="${X(endKey)}" y2="${Y(z.outTotal)}" stroke="${INV_C.in}" stroke-width="2" stroke-dasharray="2 3"/><line x1="${X(lastK)}" y1="${Y(z.outTotal)}" x2="${X(endKey)}" y2="${Y(z.outTotal)}" stroke="${INV_C.out}" stroke-width="1.5" stroke-dasharray="2 3"/><circle cx="${X(endKey)}" cy="${Y(z.outTotal)}" r="4.5" fill="${INV_C.ok}"><title>${L('Tahmini başa baş', 'Estimated break-even')}: ${esc(endKey)}</title></circle>`;
  if (z.value && invPrefs().value)
    extra += `<circle cx="${X(lastK)}" cy="${Y(z.gotTotal)}" r="4" fill="${INV_C.value}"><title>${L('Bugünkü değer dahil', 'Incl. current value')}: ${fmtUnit(z.gotTotal, z.unit)}</title></circle>`;
  return `<svg class="inv-chart" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${L('Birikimli harcanan ve gelen', 'Cumulative spent and received')}">
    <line x1="${pl}" y1="${H - pb}" x2="${W - pr}" y2="${H - pb}" stroke="currentColor" opacity=".25"/>
    ${line(1, INV_C.out)}${line(2, INV_C.in)}${extra}
    <text x="${pl}" y="${H - 6}" font-size="11" fill="currentColor" opacity=".7">${yStart}</text><text x="${W - pr}" y="${H - 6}" font-size="11" fill="currentColor" opacity=".7" text-anchor="end">${yEnd}${z.payback && z.payback !== 'done' ? ' ?' : ''}</text></svg>
    <div class="inv-legend"><span><i style="background:${INV_C.out}"></i>${L('Harcanan', 'Spent')}</span><span><i style="background:${INV_C.in}"></i>${L('Gelen', 'Received')}</span>${z.value && invPrefs().value ? `<span><i style="background:${INV_C.value}"></i>${L('Bugünkü değer dahil', 'Incl. current value')}</span>` : ''}${z.payback && z.payback !== 'done' ? `<span><i style="background:${INV_C.ok}"></i>${L('Tahmini başa baş', 'Est. break-even')}</span>` : ''}</div>`;
}
/** Para nereye gitti: gruplu yatay çubuk + kalem kalem liste */
function breakdownHTML(z) {
  const parts = [
    ['payment', L('Peşinat / alış ödemesi', 'Deposit / purchase payment'), '#287988'],
    ['acq_gov', L('Alış · devlet (vergi ve harç)', 'Purchase · government'), '#6a4ce2'],
    ['acq_agent', L('Alış · aracılar', 'Purchase · intermediaries'), '#9887ef'],
    ['acq_loan', L('Alış · kredi masrafları', 'Purchase · loan costs'), '#b3a6f2'],
    ['acq_other', L('Alış · diğer', 'Purchase · other'), '#cfc8f7'],
    ['principal', L('Ödenen anapara', 'Principal paid'), '#00b894'],
    ['interest', L('Faiz', 'Interest'), '#f47230'],
    ['loan', L('Kredi ödemesi (ayrılmamış)', 'Loan payment (unsplit)'), '#f2a600'],
    ['opex', L('Giderler', 'Expenses'), '#ee7fac'],
    ['tax', L('Vergiler', 'Taxes'), '#ec4647'],
  ]
    .map(([k, l, c]) => ({ k, l, c, v: z.br[k] || 0 }))
    .concat([{ k: 'debt', l: L('Kalan borç (bugün)', 'Remaining debt (today)'), c: INV_C.debt, v: z.debt || 0 }])
    .filter(x => x.v > 0.004);
  parts.sort((a,b) => b.v - a.v);
  const tot = parts.reduce((s, x) => s + x.v, 0);
  if (!tot) return '';
  const detail = x => {
    const it = Object.entries(z.items?.[x.k] || {}).filter(([, v]) => v > 0.004).sort((a, b) => b[1] - a[1]);
    return it.length > 1 || (it.length === 1 && it[0][0] !== x.l)
      ? `<div class="inv-items">${it.map(([l, v]) => `<div class="spread"><span>${esc(l)}</span><span>${fmtUnit(v, z.unit)}</span></div>`).join('')}</div>`
      : '';
  };
  return `<div class="inv-stack">${parts.map(x => `<span style="width:${((100 * x.v) / tot).toFixed(2)}%;background:${x.c}" title="${esc(x.l)}: ${esc(fmtUnit(x.v, z.unit))}"></span>`).join('')}</div>
    <div class="inv-break">${parts
      .map(x => {
        const d = detail(x),
          head = `<span class="lbl"><i style="background:${x.c}"></i>${esc(x.l)}</span><b>${fmtUnit(x.v, z.unit)} · %${Math.round((100 * x.v) / tot)}</b>`;
        return d ? `<details><summary>${head}</summary>${d}</details>` : `<div class="row-line">${head}</div>`;
      })
      .join('')}</div>`;
}
/** Yıllık gelir ve gider sütunları */
function yearlySVG(z) {
  const rows=Object.keys(z.years).sort().map(y=>({label:y,values:[z.years[y].in,z.years[y].out]}));
  if (!rows.length) return '';
  return Insights.plot({title:L('Yıllık gelir ve harcama','Yearly income and spending'),topic:'flows',bars:true,
    rows,unit:z.unit,labels:[L('Gelir','Income'),L('Harcanan','Spent')],
    foot:L('Hareket olan yıllar gösterilir. Alış ve taksitler harcamalara dahildir.', 'Years with entries only. Spending includes purchases and instalments.')+
      (z.assumed ? L(' Onaysız taksitler plana göre dahil edildi.',' Unconfirmed instalments are included as scheduled.'):'')+
      (z.missing ? L(' Eksik veriler nedeniyle toplamlar kısmidir.',' Missing data makes totals partial.'):'')});
}
/** Dört birimde dönüş oranı */
function unitsHTML(zs) {
  const max = Math.max(1, ...zs.map(z => z.ratio || 0));
  return `<div class="inv-units">${zs
    .map(
      z => `<div class="inv-unit"><span class="u">${z.unit === 'XAU' ? L('Altın', 'Gold') : z.unit}</span><div class="bar"><span style="width:${(100 * Math.min(max, Math.max(0, z.ratio || 0))) / max}%;background:${(z.ratio || 0) >= 1 ? INV_C.ok : INV_C.in}"></span>${max > 1 ? `<i style="left:${100 / max}%"></i>` : ''}</div><b>${z.ratio == null ? '—' : yrPct(z.ratio,0)}</b></div>`,
    )
    .join('')}</div>`;
}
/** Kredi dolum çubuğu: ödenen anapara, ödenen faiz, kalan anapara (evin para biriminde) */
function loanFillHTML(p, z) {
  if (!z.loans.length) return '';
  return z.loans
    .map(l => {
      const zz = plans.get(l.id),
        today = todayISO(p),
        // Vadesi geçen taksitler (onaylı olanlar gerçek tutarla); kalan borç da aynı varsayımla
        due = (zz?.rows || []).filter(x => (x.scheduled || x.date) <= today && x.amount > 0),
        pays = D.tx.filter(t => t.loanId === l.id && !t.pending && !t.loanAdjustment),
        int = Money.sum(due, x => (x.actual && Number.isFinite(x.actual.interest) ? x.actual.interest : x.interest || 0)),
        prin = Money.sum(due, x => (x.actual ? x.actual.amount - (x.actual.interest || 0) : x.amount - (x.interest || 0))),
        rest = loanDebt(l) || 0,
        tot = int + prin + rest || 1,
        annuity = loanModel(l) === 'annuity',
        done = zz?.rows ? zz.rows.filter(x => (x.scheduled || x.date) <= todayISO(p)).length : 0;
      return `<div class="inv-loan"><div class="spread small"><strong>${esc(l.name)}</strong><span class="muted">${annuity ? `${done} / ${l.n} ${L('taksit', 'instalments')}` : ''}</span></div>
      <div class="inv-stack"><span style="width:${(100 * prin) / tot}%;background:${INV_C.in}" title="${L('Ödenen anapara', 'Principal paid')}"></span><span style="width:${(100 * int) / tot}%;background:${INV_C.out}" title="${L('Ödenen faiz', 'Interest paid')}"></span><span style="width:${(100 * rest) / tot}%;background:${INV_C.gray}" title="${L('Kalan anapara', 'Remaining principal')}"></span></div>
      <div class="inv-legend"><span><i style="background:${INV_C.in}"></i>${L('Anapara', 'Principal')} ${fmtMoney(prin, p.currency)}</span><span><i style="background:${INV_C.out}"></i>${L('Faiz', 'Interest')} ${fmtMoney(int, p.currency)}</span><span><i style="background:${INV_C.gray};border:1px solid currentColor"></i>${L('Kalan', 'Left')} ${fmtMoney(rest, p.currency)} · %${Math.round((100 * rest) / tot)}</span></div>
      ${pays.length < due.length ? `<p class="small muted">${L(`${due.length - pays.length} taksit onaylanmamış; plana göre ödenmiş sayıldı.`, `${due.length - pays.length} instalments unconfirmed; counted as paid per plan.`)}</p>` : ''}</div>`;
    })
    .join('');
}

/* ---------- Ekranlar ---------- */
function invControlsHTML() {
  const o = invPrefs();
  return `<div class="seg inv-seg" id="invUnit">${INV_UNITS.map(u => `<button type="button" data-u="${u}" class="${o.unit === u ? 'on' : ''}">${u === 'XAU' ? L('Altın (gr)', 'Gold (g)') : u}</button>`).join('')}</div>
  <div class="inv-checks"><label><input type="checkbox" id="invValue" ${o.value ? 'checked' : ''}> ${L('Bugünkü değeri kat', 'Include current value')}</label><label ${o.unit === 'XAU' ? 'class="muted"' : ''}><input type="checkbox" id="invInfl" ${o.infl && o.unit !== 'XAU' ? 'checked' : ''} ${o.unit === 'XAU' ? 'disabled' : ''}> ${L('Enflasyonu dikkate al', 'Adjust for inflation')}</label></div>`;
}
function bindInvControls() {
  $$('#invUnit button').forEach(b => (b.onclick = () => (setInvPrefs({ unit: b.dataset.u }), render())));
  $('#invValue').onchange = e => (setInvPrefs({ value: e.target.checked }), render());
  $('#invInfl') && ($('#invInfl').onchange = e => (setInvPrefs({ infl: e.target.checked }), render()));
}
function invDataNotes(zs, o) {
  const notes = [],
    miss = zs.reduce((s, z) => s + z.missing, 0);
  const assumed = zs.reduce((s, z) => s + (z.assumed || 0), 0);
  if (zs.some(z => z.debtLocal && z.debt == null || o.value && z.latest && z.value == null))
    notes.push(L('Güncel kur veya altın fiyatı eksik. Çevrilemeyen borç ya da mülk değeri toplamlara dahil değil.', 'Current rates or gold prices unavailable. Unconverted debt or valuation is excluded from totals.'));
  if (assumed)
    notes.push(
      L(
        `${assumed} kredi taksiti onaylanmamış; vadesi geçtiği için plana göre ödenmiş sayıldı (kalan borç da öyle hesaplanıyor). Taksitleri onayladıkça gerçek tutar ve tarih kullanılır.`,
        `${assumed} instalments are unconfirmed and counted as paid per the plan (as is the remaining debt). Confirmed payments use the real amount and date.`,
      ),
    );
  if (miss) notes.push(L(`${miss} kayıtta kur ya da altın fiyatı eksik; hesaba katılmadı (internet gelince tamamlanır).`, `${miss} entries lack a rate or gold price and are left out (filled when online).`));
  if (o.infl && o.unit !== 'XAU') {
    notes.push(L(`Enflasyon: ${Infl.names(o.unit, 'past') || 'TÜİK'}, son 12 ay ${pctTxt(Infl.mean(o.unit, 1))}. Yatırım › Enflasyon'dan değiştirilir.`, `Inflation: ${Infl.names(o.unit, 'past') || 'TurkStat'}, last 12 months ${pctTxt(Infl.mean(o.unit, 1))}. Change it in Investment › Inflation.`));
  }
  if (o.unit === 'XAU') {
    const g = ExtraData.goldLast();
    notes.push(L(`Altın: 2013–2021 aylık ortalama, son 5 yıl günlük. Son fiyat ${g ? fmtDate(g[0]) : '—'}.`, `Gold: monthly averages 2013–2021, daily for the last 5 years. Latest price ${g ? fmtDate(g[0]) : '—'}.`));
  }
  if (ExtraData.cpi?.error && o.infl) notes.push(ExtraData.cpi.error);
  if (ExtraData.gold?.error && o.unit === 'XAU') notes.push(ExtraData.gold.error);
  return notes.length ? `<p class="small muted inv-notes">${notes.map(esc).join('<br>')}</p>` : '';
}
const invPartial = () => `<p class="cash-warning">${L('Kur, altın veya enflasyon verisi eksik. Tutarlar kısmi. Eksik hesaplar için geri dönüş oranı ve başa baş tarihi gösterilmez.', 'Missing rates, gold prices or inflation data. Amounts are partial. Payback ratios and dates are withheld for incomplete calculations.')}</p>`;
let invRates = null;
async function invPrepare() {
  await ExtraData.load();
  if (!invRates?.r || invRates.at !== todayISO()) invRates = { at: todayISO(), r: await FX.ratesOn(todayISO()) };
  // Onaylanmamış taksitlerin günlerinin kurları (önbellekte yoksa indirilir; aynı anda en fazla 6 istek)
  const need = [...new Set(D.props.flatMap(p => loanAssumed(p).map(t => t.date)))].filter(d => !invRateMap.has(d));
  for (let i = 0; i < need.length; i += 6)
    await Promise.all(
      need.slice(i, i + 6).map(async d => {
        const r = await FX.ratesOn(d);
        if (r) invRateMap.set(d, { d: r.d, USD: r.USD, TRY: r.TRY });
      }),
    );
  if (ExtraData._tried !== todayISO()) ExtraData.refresh().then(() => (['yatirim', 'amort'].includes(S.view) ? softRender() : 0));
  return invRates.r;
}
/** Alttaki "Yatırım" sekmesi: evlerin karşılaştırması ve toplamlar */
function viewYatirim() {
  if (S.invTab === 'infl') return viewInflation();
  const v = $('#view');
  v.innerHTML = `<h2>${L('Yatırım', 'Investment')}</h2>${invTabHTML()}${invControlsHTML()}<div id="invBody"><p class="muted">${L('Hesaplanıyor…', 'Calculating…')}</p></div>`;
  bindInvTab();
  bindInvControls();
  const body = $('#invBody');
  invPrepare().then(R => {
    if (S.view !== 'yatirim' || !body.isConnected) return;
    const o = invPrefs(),
      rows = D.props.map(p => ({ p, z: invCalc(p, o.unit, o, R) })).filter(x => x.z.count || x.z.debtLocal),
      sorted = [...rows].sort((a, b) => (b.z.ratio ?? -1) - (a.z.ratio ?? -1)),
      T = k => rows.reduce((s, x) => s + (x.z[k] || 0), 0),
      tOut = T('outTotal'),
      tGot = T('gotTotal'),
      partial = rows.some(x=>x.z.partial),
      // Çubuk ölçeği en fazla %200: çok yüksek bir ev diğerlerini ezmesin
      max = Math.min(2, Math.max(1, ...rows.map(x => x.z.ratio || 0)));
    $('#invBody').innerHTML = rows.length
      ? `${partial ? invPartial() : ''}<div class="card inv-total"><div class="spread"><span>${L('Elimizden çıkan', 'Spent')}</span><b>${fmtUnit(tOut, o.unit)}</b></div><div class="spread"><span>${L('Elimize geçen', 'Received')}${o.value ? ' ' + L('(değer dahil)', '(incl. value)') : ''}</span><b>${fmtUnit(tGot, o.unit)}</b></div><div class="spread"><span>${L('Dönüş', 'Return')}</span><b class="${partial ? '' : tGot - tOut >= 0 ? 'pos' : 'neg'}">${partial ? '—' : fmtUnit(tGot - tOut, o.unit) + (tOut ? ' · '+yrPct(tGot/tOut,0) : '')}</b></div></div>
      <div class="section-title">${L('Evlerin amortismanı', 'Payback by property')}</div>
      <div class="card inv-compare">${sorted
        .map(
          ({ p, z }) => `<button class="inv-row" data-amort="${esc(p.id)}">${ringSVG(z.ratio, 54)}<span class="n"><span class="nm">${esc(p.name)} ${countryBadge(p.country)}</span><span class="small muted">${z.partial ? L('Eksik veri · ','Partial · ') : ''}${L('Gelen', 'In')} ${fmtUnit(z.gotTotal, o.unit)} · ${L('çıkan', 'out')} ${fmtUnit(z.outTotal, o.unit)}</span><span class="bar"><span style="width:${(100 * Math.min(max, Math.max(0, z.ratio || 0))) / max}%;background:${(z.ratio || 0) >= 1 ? INV_C.ok : INV_C.in}"></span>${max > 1 ? `<i style="left:${100 / max}%"></i>` : ''}</span></span><span class="muted">›</span></button>`,
        )
        .join('')}</div>${invDataNotes(
        rows.map(x => x.z),
        o,
      )}`
      : `<div class="card empty">${L('Henüz hesaplanacak kayıt yok. Evlerin alış bilgilerini ve kayıtlarını girdikçe burası dolar.', 'Nothing to calculate yet. Fill in purchases and entries.')}</div>`;
    $$('[data-amort]').forEach(b => (b.onclick = () => openAmort(b.dataset.amort)));
    Simple.yatirim(rows, tOut, tGot, o);
  });
}
function openAmort(id) {
  if (!propById(id)) return;
  S.view = 'amort';
  S.propOpen = id;
  S.propId = id;
  Nav.push();
  render();
  window.scrollTo(0, 0);
}
/** Bir evin amortisman ekranı */
function viewAmort() {
  const p = propById(S.propOpen || S.propId);
  if (!p) {
    S.view = 'yatirim';
    return render();
  }
  const v = $('#view'),
    land = useOf(p) === 'land',
    years = !land && store('amView') === 'years';
  v.innerHTML = `<div class="prop-head"><button class="back-btn" id="amBack">‹ <span>${L('Geri', 'Back')}</span></button></div><h2>${esc(p.name)} · ${L('Amortisman', 'Payback')}</h2><div class="seg inv-seg two" id="amMode"><button type="button" data-am="all" class="${years ? '' : 'on'}">${L('Genel', 'Overall')}</button><button type="button" data-am="years" class="${years ? 'on' : ''}">${L('Yıllar', 'Years')}</button></div>${years ? '' : invControlsHTML()}<div id="invBody"><p class="muted">${L('Hesaplanıyor…', 'Calculating…')}</p></div><div id="pjBox"></div>`;
  $$('#amMode button').forEach(b => (b.onclick = () => (store('amView', b.dataset.am), render())));
  $('#amBack').onclick = () => (history.state?.app && history.state.depth > 1 ? history.back() : ((S.view = 'yatirim'), (S.propOpen = null), render()));
  if (land) $('#amMode').remove();
  if (!years) bindInvControls();
  const body = $('#invBody');
  invPrepare().then(async R => {
    if (!body.isConnected) return;
    await Market.prepareFX(p);
    if (S.view !== 'amort' || !body.isConnected || propById(S.propOpen || S.propId)?.id !== p.id) return;
    if (years) return yearsView(p, $('#invBody'), invCalc(p, yrUnit(), { ...invPrefs(), infl: false, value: false }, R));
    const o = invPrefs(),
      z = (x => (x.partial || useOf(p) === 'land' ? x : { ...x, payback: pjAmPayback(p, x, o, R) }))(invCalc(p, o.unit, o, R)),
      all = INV_UNITS.map(u => (u === o.unit ? z : invCalc(p, u, { ...o, infl: u === 'XAU' ? false : o.infl }, R))),
      gap = z.gotTotal - z.outTotal,
      pb = z.partial ? '' :
        z.payback === 'done'
          ? L('Başa baş geçildi', 'Break-even reached')
          : z.payback
            ? L('Tahmini başa baş: ', 'Est. break-even: ') + z.payback.slice(0, 4)
            : z.net12 <= 0 && z.outTotal
              ? L('Net gelir yok; tahmin yapılamıyor', 'No net income; cannot estimate')
              : '';
    if (!z.partial && useOf(p) !== 'land') pjAmCard(p, $('#pjBox'), z, o, R);
    if (z.count && z.missing === z.count) {
      const why =
        o.infl && ExtraData.cpiFactor(CUR_COUNTRY[o.unit], todayISO(p)) == null
          ? L('Enflasyon verisi yok, hesaplanamadı.', 'No inflation data; cannot be calculated.')
          : o.unit === 'XAU' && !ExtraData.goldLast()
            ? L('Altın fiyatı yok, hesaplanamadı.', 'No gold price; cannot be calculated.')
            : L('Kayıtların kuru henüz alınamadı, hesaplanamadı.', 'Exchange rates are missing; cannot be calculated.');
      $('#invBody').innerHTML = `<div class="card empty">${why}<br><button class="btn small" id="invRetry" style="margin-top:10px">${L('Tekrar dene', 'Try again')}</button></div>`;
      $('#invRetry').onclick = async () => {
        if (invRates) invRates.at = null;
        await ExtraData.refresh(true);
        await fillMissingRates().catch(console.warn);
        await FX.backfill().catch(console.warn);
        render();
      };
      return;
    }
    $('#invBody').innerHTML = `${z.partial ? invPartial() : ''}<div class="card inv-hero">${ringSVG(z.ratio)}<div class="inv-nums">
      <div class="spread"><span>${L('Elimizden çıkan', 'Spent')}</span><b>${fmtUnit(z.outTotal, o.unit)}</b></div>
      ${z.debt ? `<div class="spread small muted"><span>${L('…kalan borç dahil (bugün)', '…incl. remaining debt (today)')}</span><span>${fmtUnit(z.debt, o.unit)}</span></div>` : ''}
      <div class="spread"><span>${L('Elimize geçen', 'Received')}</span><b>${fmtUnit(z.got, o.unit)}</b></div>
      ${o.value ? `<div class="spread small muted"><span>${L('+ bugünkü değer', '+ current value')}</span><span>${z.value != null ? fmtUnit(z.value, o.unit) : z.latest ? L('kur eksik','rate missing') : L('değer girilmedi', 'no valuation')}</span></div>` : ''}
      ${z.partial ? '' : `<div class="spread"><span>${gap >= 0 ? L('Kâr', 'Gain') : L('Açık', 'Gap')}</span><b class="${gap >= 0 ? 'pos' : 'neg'}">${fmtUnit(gap, o.unit)}</b></div>`}
      ${pb ? `<div class="small muted">${pb}</div>` : ''}</div></div>
      <div class="section-title">${L('Dört birimde dönüş', 'Return in four units')}</div><div class="card">${unitsHTML(all)}<p class="small muted">${L('Çizgi %100: başa baş. Her birim kendi gününün kuruyla hesaplanır.', 'Line = 100% (break-even). Each unit uses that day’s rate.')}</p></div>
      <div class="section-title">${L('Para nereye gitti', 'Where the money went')}</div><div class="card">${breakdownHTML(z) || `<p class="small muted">${L('Gider kaydı yok.', 'No spending recorded.')}</p>`}</div>
      <div class="section-title">${L('Birikimli', 'Cumulative')}</div><div class="card">${cumulativeSVG(z)}</div>
      ${shelterHTML(p, z, o.unit)}${fundsCardHTML(p, z, o.unit, R)}
      ${z.loans.length ? `<div class="section-title">${L('Kredi', 'Loan')}</div><div class="card">${loanFillHTML(p, z)}</div>` : ''}
      ${invDataNotes([z], o)}
      <p class="small muted">${L('Elimizden çıkan: alış ödemeleri, alış masrafları, giderler ve ödenen taksitler (her biri kendi gününün kuruyla) + bugün kapatırsak kalan anapara (bugünün kuruyla). Elimize geçen: gelirler, isteğe bağlı bugünkü değer (bugünün kuruyla).', 'Spent: purchase payments, purchase costs, expenses and loan repayments (each at its day’s rate) + remaining principal if closed today (today’s rate). Received: income, optionally the current value (today’s rate).')}</p>`;
    Simple.amort(p, z, o);
  });
}

/* ---------- Ayarlar: yıllık tablo ve altın ---------- */
function cpiTableHTML(co) {
  const c = ExtraData.cpi || {},
    years = [];
  for (let y = INV_FIRST_YEAR; y <= +todayISO().slice(0, 4) + 1; y++) years.push(y);
  return `<p class="small muted">${L('Bir yılın toplamını kendin vermek istersen yaz; o yıl için yukarıdaki kaynakların yerine geçer. Gri: hazır tablo (* tahmin).', 'Type a yearly figure to replace the sources above for that year. Grey: built-in table (* estimate).')}</p>
  <div class="cpi-wrap"><table class="cpi-table"><tbody>${years
    .map(y => {
      const man = ExtraData.manual?.cpi?.[co]?.[y],
        imf = c.imf?.[co]?.[y];
      return `<tr><th>${y}</th><td><input class="inp cpi-in" data-c="${co}" data-y="${y}" inputmode="decimal" value="${Number.isFinite(man) ? inTxt(man) : ''}" placeholder="${Number.isFinite(imf) ? inTxt(imf) + ((c.est?.[co] || []).includes(y) ? '*' : '') : '—'}"></td></tr>`;
    })
    .join('')}</tbody></table></div><button class="btn" type="button" id="cpiSave">${L('Yıllık tabloyu kaydet', 'Save yearly table')}</button>`;
}
function bindCpiTable(box, redraw) {
  $('#cpiSave', box).onclick = async () => {
    const m = {};
    let co = '';
    for (const i of $$('.cpi-in', box)) {
      co = i.dataset.c;
      const v = i.value.trim();
      if (!v) continue;
      const n = parseAmount(v);
      if (!Number.isFinite(n) || n < -50 || n > 1000) return toast(L(`${i.dataset.y}: geçersiz oran`, `${i.dataset.y}: invalid rate`));
      m[i.dataset.y] = n;
    }
    ExtraData.manual.cpi = { ...ExtraData.manual.cpi, [co]: m };
    Infl._c.clear();
    await ExtraData.saveManual();
    toast(L('Kaydedildi', 'Saved'));
    redraw();
  };
}
function goldCardHTML() {
  const g = ExtraData.gold || {},
    last = ExtraData.goldLast();
  return `<p class="small">${L('Altın fiyatı freegoldapi (2013–2021 aylık) ve xaus’tan (son 5 yıl günlük) gelir.', 'Gold prices come from freegoldapi (monthly 2013–2021) and xaus (daily, last 5 years).')}</p>
  ${ms('Son fiyat|Latest price', last ? `${fmtNum(last[1] / GRAM_PER_OZ)} $/gr · ${fmtDate(last[0])}` : '—')}${g.error ? `<p class="small late">${esc(g.error)}</p>` : ''}
  <label class="fld" style="margin-top:8px"><span>${L('Altın fiyatı elle (ay ve 24 ayar gramın USD fiyatı) — eksik aylar için', 'Gold price override (month and USD per gram, 24 carat) — for missing months')}</span><div class="row"><input class="inp" id="goldMonth" type="month"><input class="inp" id="goldPrice" inputmode="decimal" placeholder="USD/gr"><button class="btn small" id="goldAdd">${L('Ekle', 'Add')}</button></div></label>
  <div class="small muted" id="goldList">${Object.entries(ExtraData.manual?.gold || {})
    .sort()
    .map(([k, p]) => `${esc(k)}: ${fmtNum(p / GRAM_PER_OZ)} $/gr <button class="link" data-golddel="${esc(k)}">×</button>`)
    .join(' · ')}</div>
  <div class="row" style="margin-top:8px"><button class="btn" id="extraRefresh">${L('Verileri yenile', 'Refresh data')}</button></div>`;
}
function bindGoldCard(box, redraw) {
  $('#goldAdd', box).onclick = async () => {
    const k = $('#goldMonth', box).value,
      p = parseAmount($('#goldPrice', box).value);
    if (!/^\d{4}-\d{2}$/.test(k) || !(p > 0)) return toast(L('Ay ve fiyatı kontrol et.', 'Check month and price.'));
    // Kayıt eskisi gibi USD/ons durur (eski girişler ve öteki cihazlar bozulmasın); yalnız ekranda gram
    ExtraData.manual.gold = { ...(ExtraData.manual.gold || {}), [k]: p * GRAM_PER_OZ };
    await ExtraData.saveManual();
    redraw();
  };
  $$('[data-golddel]', box).forEach(
    b =>
      (b.onclick = async () => {
        delete ExtraData.manual.gold[b.dataset.golddel];
        await ExtraData.saveManual();
        redraw();
      }),
  );
  $('#extraRefresh', box).onclick = async e => {
    e.currentTarget.disabled = true;
    await ExtraData.refresh(true);
    redraw();
    toast(ExtraData.gold.error || L('Veriler güncellendi', 'Data updated'));
  };
}
