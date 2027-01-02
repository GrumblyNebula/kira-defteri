/* Dünya verisi ve projeksiyon ayarları (v0.50.0)
   World: G20 ülkelerinin enflasyon, kur ve faiz verisi (veri/dunya.json; BIS, IMF, OECD) ile ülke sırası.
          Bütün ülkelere aynı veri ve aynı yöntem uygulanır. Sıra, başta ekonomi büyüklüğüdür; kullanıcı değiştirebilir.
   Scen:  kötü / ortalama / iyi senaryo. Özet ve Amortisman projeksiyonu aynı ayarı ve aynı kur yolunu kullanır.
   Ayarlar pCloud'da _veri/dunya-ayar.json ile eşitlenir; kayıtlara ve vergiye karışmaz. */
'use strict';
const WORLD = Object.fromEntries(
  `USA US USD ABD|United States
CHN CN CNY Çin|China
EUR EU EUR Euro Bölgesi|Euro area
DEU DE EUR Almanya|Germany
JPN JP JPY Japonya|Japan
GBR GB GBP Birleşik Krallık|United Kingdom
IND IN INR Hindistan|India
FRA FR EUR Fransa|France
RUS RU RUB Rusya|Russia
ITA IT EUR İtalya|Italy
BRA BR BRL Brezilya|Brazil
CAN CA CAD Kanada|Canada
KOR KR KRW Güney Kore|South Korea
MEX MX MXN Meksika|Mexico
AUS AU AUD Avustralya|Australia
TUR TR TRY Türkiye|Türkiye
IDN ID IDR Endonezya|Indonesia
SAU SA SAR Suudi Arabistan|Saudi Arabia
ARG AR ARS Arjantin|Argentina
ZAF ZA ZAR Güney Afrika|South Africa`
    .split('\n')
    .map(x => {
      const [iso, a2, cur, ...name] = x.split(' ');
      return [iso, { iso, a2, cur, name: name.join(' ') }];
    }),
);
const World = {
  st: null, // {id, updatedAt, order:[iso], hidden:[iso], scen:{c:{US:{vac:[..]}}, cur:{USD:{fall:[..], own}}}}
  data: null, // {id, fetched, doc}
  spot: null, // {id, at, r:{AUD:1.5…}}  1 USD = x
  _m: new Map(),
  clean(o) {
    const obj = x => (x && typeof x === 'object' && !Array.isArray(x) ? x : {}),
      isos = a => [...new Set((Array.isArray(a) ? a : []).filter(x => WORLD[x]))],
      nums = (a, lo, hi) => (Array.isArray(a) && a.length === 3 && a.every(v => v === null || (typeof v === 'number' && v >= lo && v <= hi)) && a.some(v => v !== null) ? a : null),
      c = {},
      cur = {};
    for (const [k, v] of Object.entries(obj(obj(o?.scen).c)))
      if (k === 'all' || Object.values(WORLD).some(w => w.a2 === k)) {
        const row = Object.fromEntries(Object.entries(Scen.LIMIT).map(([f, [lo, hi]]) => [f, nums(obj(v)[f], lo, hi)]).filter(([, a]) => a));
        if (Object.keys(row).length) c[k] = row;
      }
    for (const [k, v] of Object.entries(obj(obj(o?.scen).cur)))
      if (Object.values(WORLD).some(w => w.cur === k)) {
        const fall = nums(obj(v).fall, -50, 90),
          own = typeof obj(v).own === 'number' && v.own > -50 && v.own <= 500 ? v.own : null;
        if (fall || own !== null) cur[k] = { ...(fall ? { fall } : {}), ...(own !== null ? { own } : {}) };
      }
    return { id: 'world', updatedAt: Number.isFinite(o?.updatedAt) ? o.updatedAt : 0, order: isos(o?.order), hidden: isos(o?.hidden), scen: { c, cur } };
  },
  async load() {
    if (this.st) return;
    const [st, data, spot] = await Promise.all([DB.get('meta', 'world'), DB.get('meta', 'worldData'), DB.get('meta', 'worldSpot')]);
    this.data ||= data || null;
    this.spot ||= spot || null;
    this.st ||= this.clean(st);
    this._m.clear();
  },
  async save(part) {
    await this.load();
    this.st = this.clean({ ...this.st, ...part, updatedAt: Date.now() });
    this._m.clear();
    await DB.put('meta', this.st);
    Sync.schedule();
  },
  /** pCloud _veri/dunya-ayar.json (yeni olan kazanır). Okunamayan dosyanın üstüne yazılmaz */
  async sync(vid) {
    await this.load();
    const name = 'dunya-ayar.json',
      f = await PCloud.findFile(vid, name),
      remote = f ? JSON.parse(await PCloud.readText(f.fileid)) : null;
    if (remote && remote.app !== 'kira-defteri-dunya') throw Error(L('ülke ayarı dosyası tanınmadı', 'unknown country settings file'));
    const at = remote ? remote.updatedAt || 0 : 0;
    if (at > this.st.updatedAt) {
      this.st = this.clean(remote);
      this._m.clear();
      await DB.put('meta', this.st);
      return 1;
    }
    if (this.st.updatedAt > at) {
      const { id, ...o } = this.st;
      await PCloud.upload(vid, name, new Blob([JSON.stringify({ app: 'kira-defteri-dunya', ...o })], { type: 'application/json' }));
    }
    return 0;
  },
  /** Günde bir kez; gelmezse eldeki veri kalır. true = yeni bir şey geldi */
  async refresh(force = false) {
    await this.load();
    const today = todayISO();
    if (!force && this._tried === today) return false;
    this._tried = today;
    const get = async url => {
      const r = await fetch(url, { referrerPolicy: 'no-referrer', cache: 'no-cache', signal: rateTimeout() });
      if (!r.ok) throw Error('HTTP ' + r.status);
      return r.json();
    };
    let got = false;
    this.error = '';
    await Promise.all([
      get(Infl.ownURL().replace('enflasyon.json', 'dunya.json'))
        .then(async doc => {
          if (doc?.schema !== 1 || !doc.observed || !doc.outlook) throw Error(L('dosya tanınmadı', 'unknown file'));
          const was = this.data?.doc?.checked;
          this.data = { id: 'worldData', fetched: today, doc };
          if (was !== doc.checked) got = true;
          await DB.put('meta', this.data);
        })
        .catch(e => (this.error = e.message)),
      get('https://api.frankfurter.dev/v1/latest?base=USD')
        .then(async j => {
          const r = Object.fromEntries(Object.entries(j.rates || {}).filter(([, v]) => v > 0));
          if (!r.EUR) return;
          if (this.spot?.at !== j.date) got = true;
          this.spot = { id: 'worldSpot', at: j.date, r };
          await DB.put('meta', this.spot);
        })
        .catch(() => {}),
    ]);
    this._m.clear();
    return got;
  },
  name: iso => mt(WORLD[iso].name),
  flag: iso => String.fromCodePoint(...[...WORLD[iso].a2].map(c => 127397 + c.charCodeAt(0))),
  /** Ülkenin para birimiyle anahtar: TRY → TUR, EUR → EUR */
  ofCur: cur => (cur === 'EUR' ? 'EUR' : Object.values(WORLD).find(w => w.cur === cur)?.iso),
  ofA2: a2 => Object.values(WORLD).find(w => w.a2 === a2)?.iso,
  bySize() {
    const g = this.data?.doc?.ranking?.NGDPD || {},
      base = Object.keys(WORLD);
    return base.every(k => g[k]?.[1] > 0) ? [...base].sort((a, b) => g[b][1] - g[a][1]) : base;
  },
  /** Kullanıcının sırası; listede olmayan (sonradan eklenen) ülkeler büyüklük sırasıyla sona gelir */
  order(all = false) {
    const mine = this.st?.order || [],
      hid = new Set(this.st?.hidden || []);
    return [...mine, ...this.bySize().filter(k => !mine.includes(k))].filter(k => all || !hid.has(k));
  },
  /** Aylık seri: [[ayNo, değer]…], BIS önce; BIS yoksa ya da OECD daha yeniyse OECD */
  series(kind, iso) {
    const key = kind + iso;
    if (!this._m.has(key)) {
      const ob = this.data?.doc?.observed || {},
        [a, b] = { cpi: ['cpi', 'cpi2'], fx: ['fx', 'fx2'], rate: ['policy', 'rate2'] }[kind].map(n => Object.entries(ob[n]?.[iso] || {}).filter(([k, v]) => /^\d{4}-\d{2}$/.test(k) && Number.isFinite(v)).sort(([x], [y]) => x.localeCompare(y))),
        last = s => (s.length ? mIdx(s.at(-1)[0]) : -1),
        pick = last(b) > last(a) + 3 ? { s: b, src: 'OECD' } : { s: a, src: 'BIS' };
      this._m.set(key, { m: new Map(pick.s.map(([k, v]) => [mIdx(k), v])), last: last(pick.s), src: pick.src });
    }
    return this._m.get(key);
  },
  /** Ayrıntılı kaynak seçimi olan para birimleri (Enflasyon ekranındaki kutular) */
  rich: iso => !!INFL_SRC[WORLD[iso].cur] && WORLD[iso].cur !== 'EUR',
  /** O ayda biten 12 ayın fiyat artışı (%) */
  yoy(iso, i) {
    if (this.rich(iso)) return InflView.used(WORLD[iso].cur, i);
    const { m } = this.series('cpi', iso),
      a = m.get(i - 12),
      b = m.get(i);
    return a > 0 && b > 0 ? (b / a - 1) * 100 : null;
  },
  lastInfl(iso) {
    return this.rich(iso) ? InflView.last(WORLD[iso].cur) : this.series('cpi', iso).last;
  },
  /** y. yılın enflasyon tahmini (1 = önümüzdeki 12 ay) */
  infl(iso, y) {
    if (this.rich(iso)) return Infl.nextInfl(WORLD[iso].cur, y);
    const t = this.data?.doc?.outlook?.PCPIPCH?.[iso] || {},
      ys = Object.keys(t).map(Number).sort((a, b) => a - b),
      cal = +addDays(todayISO(), Math.round(365 * y) - 183).slice(0, 4);
    return ys.length ? t[Math.min(Math.max(cal, ys[0]), ys.at(-1))] ?? t[ys.at(-1)] : null;
  },
  /** 1 doların bugünkü karşılığı: {v, at, src} */
  usd(cur) {
    if (cur === 'USD') return { v: 1, at: todayISO() };
    if (this.spot?.r?.[cur] > 0) return { v: this.spot.r[cur], at: this.spot.at, src: 'ECB' };
    const iso = this.ofCur(cur),
      s = this.series('fx', iso);
    return s.last >= 0 ? { v: s.m.get(s.last), at: mKey(s.last), src: s.src } : null;
  },
  fxAt(cur, i) {
    return cur === 'USD' ? 1 : this.series('fx', this.ofCur(cur)).m.get(i) ?? null;
  },
  /** Bugünkü faiz: {v, at, src, policy} */
  rateNow(iso) {
    const d = this.data?.doc?.observed?.daily?.[iso],
      s = this.series('rate', iso);
    // BIS, kaldırılan politika faizini de listede tutar: bir yıldan eski rakam "bugün" sayılmaz
    if (d && daysBetween(d[0], todayISO()) < 120) return { v: d[1], at: d[0], src: 'BIS', policy: true };
    return s.last >= mIdx(todayISO().slice(0, 7)) - 12 ? { v: s.m.get(s.last), at: mKey(s.last), src: s.src, policy: s.src === 'BIS' } : null;
  },
  /** OECD tahmini: çeyrek → faiz. Tahmindeki değişim bugünkü faize eklenir; son çeyrekten sonrası sabit kalır */
  ratePath(iso) {
    const o = this.data?.doc?.outlook || {},
      q = Object.entries(o.IRCB_Q?.[iso] || {}).sort(([a], [b]) => a.localeCompare(b)),
      now = this.rateNow(iso),
      t = todayISO(),
      cq = `${t.slice(0, 4)}-Q${Math.ceil(+t.slice(5, 7) / 3)}`;
    if (!now || !q.length) return [];
    // Bugünkü faizin ait olduğu çeyrek (ocak başında elimizdeki faiz aralık sonunundur)
    const base = o.IRCB_Q[iso][`${now.at.slice(0, 4)}-Q${Math.ceil(+now.at.slice(5, 7) / 3)}`] ?? o.IRCB_Q[iso][cq];
    return base == null ? [] : q.filter(([k]) => k >= cq).map(([k, v]) => ({ q: k, i: +k.slice(0, 4) * 12 + +k[6] * 3 - 1, v: Math.max(Math.min(0, now.v), now.v + v - base) }));
  },
};

/* ---------- Senaryolar ---------- */
const Scen = {
  NAMES: ['Kötü|Bad', 'Ortalama|Average', 'İyi|Good'],
  LIMIT: { vac: [0, 365], raise: [0, 300], cost: [-50, 100], val: [-50, 50] },
  sel() {
    const v = store('scenario');
    return [0, 1, 2].includes(v) ? v : 1;
  },
  name: i => mt(Scen.NAMES[i]),
  /** Ülkeye değil enflasyona bakan tek kural: beklenen enflasyon %10 ve üstündeyse kira her senaryoda enflasyon kadar artar */
  hot: iso => (World.infl(iso, 1) ?? 0) >= 10,
  def(field, a2) {
    const hot = this.hot(World.ofA2(a2));
    return { vac: [30, 15, 0], raise: hot ? [100, 100, 100] : [0, 50, 100], cost: [2, 0, 0], val: [-2, 0, 2] }[field];
  },
  defFall: cur => (Scen.hot(World.ofCur(cur)) ? [4, 0, -2] : [2, 0, -2]),
  /** Ülkenin değeri; yoksa "bütün ülkeler", o da yoksa standart */
  of(a2, field, i) {
    const c = World.st?.scen.c || {};
    return c[a2]?.[field]?.[i] ?? c.all?.[field]?.[i] ?? this.def(field, a2)[i];
  },
  /** O paranın, tahminden yılda kaç puan fazla değer kaybettiği */
  fall: (cur, i) => World.st?.scen.cur[cur]?.fall?.[i] ?? Scen.defFall(cur)[i],
  own: cur => World.st?.scen.cur[cur]?.own ?? null,
  sig: a2 => JSON.stringify([Scen.sel(), World.st?.updatedAt || 0, a2]),
  /** Doların bu para karşısında y. yıldaki artışı (%): kendi tahminin > (varsa) kur kutuları, ilk yıl > enflasyon farkı */
  fxYear(cur, y) {
    if (cur === 'USD') return 0;
    const own = this.own(cur);
    if (own !== null) return own;
    if (y === 1 && INFL_SRC[cur]?.fx) return Infl.fxFirst(World.usd(cur)?.v ?? null);
    const a = World.infl(World.ofCur(cur), y),
      b = World.infl('USA', y);
    return a == null || b == null ? 0 : ((1 + a / 100) / (1 + b / 100) - 1) * 100;
  },
  /** t yıl sonra 1 doların bu parayla karşılığı bugünkünün kaç katı */
  fxPath(cur, t) {
    let f = 1;
    for (let y = 1; y <= Math.ceil(t); y++) f *= Math.pow(1 + this.fxYear(cur, y) / 100, Math.min(1, t - y + 1));
    return f;
  },
  /** 1 birim paranın başka bir para karşılığı t yıl sonra bugünkünün kaç katı (senaryonun kur kayması dahil) */
  worth(cur, to, t, i = this.sel()) {
    return cur === to ? 1 : (this.fxPath(to, t) / this.fxPath(cur, t)) * Math.pow(1 + this.fall(cur, i) / 100, -t);
  },
  /** Bir yıllık kira zammı (%) */
  raise: (a2, y, i) => ((World.infl(World.ofA2(a2), y) ?? 0) * Scen.of(a2, 'raise', i)) / 100,
  seg: id => `<div class="seg small-seg scen-seg" id="${id}" role="group" aria-label="${L('Senaryo', 'Scenario')}">${Scen.NAMES.map((n, i) => `<button type="button" data-scen="${i}" class="${i === Scen.sel() ? 'on' : ''}" aria-pressed="${i === Scen.sel()}">${mt(n)}</button>`).join('')}</div>`,
  /** Seçili senaryonun bir cümlelik anlatımı */
  says(a2, i = this.sel()) {
    const r = this.of(a2, 'raise', i),
      d = this.of(a2, 'vac', i);
    const up = r === 100 ? ['kira enflasyon kadar artar', 'rent rises with inflation'] : r ? [`kiraya enflasyonun %${pctN(r)} oranında zam gelir`, `rent rises by ${pctN(r)}% of inflation`] : ['kira aynı kalır', 'rent stays the same'];
    return L(
      `${this.name(i)} senaryo: sözleşme bitince ev ${d ? `${pctN(d)} gün boş kalır` : 'hiç boş kalmaz'}, ${up[0]}.`,
      `${this.name(i)} scenario: when a lease ends the home ${d ? `stays empty for ${pctN(d)} days` : 'is never empty'} and ${up[1]}.`,
    );
  },
  /** Sözleşmesi biten evde, bitişten sonra beklenen kiralar: [{date, amount}] (from–to ayları arası) */
  rents(p, from, to, i = this.sel()) {
    if (!isRental(p) || p.archived || staysOf(p).some(s => !s.to || s.to >= todayISO(p))) return [];
    const last = leasesOf(p).map(c => ({ c, end: leaseEnd(c) })).sort((a, b) => a.end.localeCompare(b.end)).at(-1),
      today = todayISO(p),
      a2 = Countries.normalize(p.country);
    let rent = last?.c.rents?.at(-1)?.amount;
    // Bitişi olmayan sözleşme zaten planda sürer; bir yıldan uzun süredir kiracısı olmayan eve kira varsayılmaz
    if (!(rent > 0) || !a2 || last.end > '9000' || daysBetween(last.end, today) > 365) return [];
    const vac = this.of(a2, 'vac', i),
      out = [];
    let start = addDays(last.end, 1 + vac);
    if (start < today) start = today;
    for (let n = 0; n < 60 && start.slice(0, 7) <= to; n++) {
      rent = Math.round(rent * (1 + this.raise(a2, Math.max(1, Math.ceil(daysBetween(today, start) / 365.25)), i) / 100) * 100) / 100;
      for (let m = 0; m < 12; m++) {
        const date = addMonthsISO(start, m);
        if (date.slice(0, 7) >= from && date.slice(0, 7) <= to) out.push({ date, amount: rent });
      }
      start = addDays(addMonthsISO(start, 12), vac);
    }
    return out;
  },
  /** Planlı giderin ileri yıldaki tutarı: önümüzdeki 12 ay aynı, sonra her yıl enflasyon + senaryodaki puan */
  cost(p, amount, date, i = this.sel()) {
    const a2 = Countries.normalize(p.country),
      n = Math.floor(daysBetween(todayISO(p), date) / 365.25);
    let f = 1;
    if (a2) for (let y = 1; y <= n; y++) f *= 1 + ((World.infl(World.ofA2(a2), y) ?? 0) + this.of(a2, 'cost', i)) / 100;
    return Math.round(amount * f * 100) / 100;
  },
};
const pctN = v => inTxt(Math.round(v * 100) / 100);
