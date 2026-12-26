/* Piyasa kirası ve ev değeri (v0.44)
   Seviye: benzer ilanların ortancası ya da servis rakamı; yoksa evin yeni kiracıyla yapılan sözleşmeleri.
   Geçmiş: aylık artış, evin elle girilen mahalle tablosu ile bölge endeksinin ortalaması. İkisi de yoksa ülke geneli, o da yoksa enflasyon ("tahmini").
   Buradaki hiçbir rakam gelir/gider kaydı oluşturmaz, vergi ve özet toplamlarına girmez.
   Konum uygulamanın koduna yazılmaz: il, mahalle, suburb ve ZIP yalnız evin kendi kaydındadır. */
'use strict';
const WEEKS_PER_MONTH = 365.25 / 12 / 7;
const trKey = s => String(s || '').toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').replace(/[^a-z0-9]/g, '');
const regionOf = city => Object.keys(TR_REGIONS).find(r => TR_REGIONS[r].split(', ').some(c => trKey(c) === trKey(city))) || '';
const trCities = () => Object.values(TR_REGIONS).flatMap(x => x.split(', ')).sort((a, b) => a.localeCompare(b, 'tr'));
/** Ay kesri: gün, ayın içindeki yeriyle */
const mPos = iso => mIdx(iso) + (+iso.slice(8, 10) - 1) / new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7), 0)).getUTCDate();
const mDate = m => {
  const i = Math.floor(m),
    k = mKey(i),
    n = new Date(Date.UTC(+k.slice(0, 4), +k.slice(5, 7), 0)).getUTCDate();
  return `${k}-${String(Math.min(n, 1 + Math.floor((m - i) * n))).padStart(2, '0')}`;
};
const medianOf = a => {
  const s = [...a].sort((x, y) => x - y),
    n = s.length;
  return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null;
};
const isFlat = p => ['apartment', 'unit', 'condo', 'studio'].includes(p.propertyType);
/** Suburb adı karşılaştırması: "Mt Barker" = "MOUNT BARKER" */
const saKey = s => trKey(String(s || '').replace(/^\s*mt\.?\s+/i, 'mount '));
/** Suburb'ü yazılmış Avustralya evi */
const saWanted = p => !p.deleted && !p.archived && Countries.normalize(p.country) === 'AU' && p.use !== 'land' && !!saKey(specOf(p).hood);
/** ZIP'i yazılmış ABD evi */
const zipOf = p => (/^\s*(\d{5})/.exec(String(specOf(p).zip || '')) || [])[1] || '';
const usWanted = p => !p.deleted && !p.archived && Countries.normalize(p.country) === 'US' && p.use !== 'land' && !!zipOf(p);
const specOf = p => (p.spec && typeof p.spec === 'object' ? p.spec : {});
const marketOf = p => {
  const m = p.market && typeof p.market === 'object' ? p.market : {};
  return { ...m, idx: { rent: {}, sale: {}, ...(m.idx || {}) }, comps: m.comps || [], est: m.est || [] };
};
/** Oturma dönemleri: kind self (malik) | rel (aile); to boşsa sürüyor */
const staysOf = p => [...(Array.isArray(p.stays) ? p.stays : [])].sort((a, b) => a.from.localeCompare(b.from));
const STAY_KINDS = { self: 'Malik kullanımı|Owner-occupied', rel: 'Aile kullanımı|Family use' };
const monthlyOf = x => (x.per === 'w' ? x.amount * WEEKS_PER_MONTH : x.amount);

const Market = {
  feed: null, // {fetched, at, rent, sale, national, deposit, status, error}
  _c: new Map(),
  sa: null, // Güney Avustralya: {id, fetched, rent:{çeyrek sonu:{suburb:{h3:…}}}, sale:{q:[…], s:{SUBURB:{m,n}}}}
  us: null, // Zillow: {id, fetched, at, z:{ZIP:{m:['YYYY-MM'…], h:[ev], c:[daire], r:[kira]}}}, yalnız kendi ZIP'lerin
  _sm: null,
  async load() {
    if (this.feed && this.sa && this.us) return;
    const feed = (await DB.get('meta', 'marketFeed')) || { id: 'marketFeed' },
      sa = (await DB.get('meta', 'saFeed')) || { id: 'saFeed' },
      us = (await DB.get('meta', 'usFeed')) || { id: 'usFeed', z: {} };
    this.feed ||= feed;
    this.sa ||= sa;
    this.us ||= us;
    // Tablolar gelmeden çizilmiş ekranın ara hesapları kalmasın
    this._sm = null;
    this._c.clear();
  },
  /** Aylık işin yazdığı piyasa.json (sitenin kendi GitHub deposu) */
  url: name => Infl.ownURL().replace('enflasyon.json', name),
  async refresh(force = false) {
    await this.load();
    const today = todayISO();
    if (!force && (this._tried === today || this.feed.fetched === today)) return;
    this._tried = today;
    try {
      const r = await fetch(this.url('piyasa.json'), { referrerPolicy: 'no-referrer', cache: 'no-store', signal: rateTimeout() });
      if (!r.ok) throw Error('HTTP ' + r.status);
      const j = await r.json();
      if (j?.app !== 'mulk-defteri-piyasa') throw Error(L('dosya tanınmadı', 'unknown file'));
      const obj = x => (x && typeof x === 'object' && !Array.isArray(x) ? x : {}),
        good = o => Object.fromEntries(Object.entries(obj(o)).filter(([c, s]) => /^[A-Z0-9]{2,4}$/.test(c) && this.points(s).length > 24));
      this.feed = { id: 'marketFeed', fetched: today, at: String(j.at || '').slice(0, 25), rent: good(j.rent), sale: good(j.sale), national: good(j.national), deposit: Object.fromEntries(Object.entries(obj(j.deposit)).filter(([y, v]) => /^\d{4}$/.test(y) && v > 0 && v < 200)), status: obj(j.status), error: '' };
      await DB.put('meta', this.feed);
    } catch (e) {
      this.feed = { ...this.feed, id: 'marketFeed', error: e.message };
    }
    this._c.clear();
  },
  /** Suburb tabloları: bütünü iner, eşleştirme cihazda yapılır. true = yeni veri geldi */
  async refreshSA(force = false) {
    await this.load();
    const today = todayISO();
    if (!force && (this._triedSA === today || this.sa.fetched === today)) return false;
    this._triedSA = today;
    const obj = x => x && typeof x === 'object' && !Array.isArray(x),
      get = async (name, app) => {
        try {
          const r = await fetch(this.url(name), { referrerPolicy: 'no-referrer', cache: 'no-store', signal: rateTimeout() }),
            j = r.ok ? await r.json() : null;
          return j?.app === app ? j : null;
        } catch {
          return null;
        }
      },
      [a, b] = await Promise.all([get('kira-sa.json', 'mulk-defteri-kira-sa'), get('ev-sa.json', 'mulk-defteri-ev-sa')]),
      next = { ...this.sa, id: 'saFeed' };
    if (a && obj(a.q)) next.rent = Object.fromEntries(Object.entries(a.q).filter(([q, t]) => isoOK(q) && obj(t)));
    if (b && obj(b.s) && Array.isArray(b.q) && b.q.length >= 8 && b.q.every(q => /^20\d{2}-[1-4]$/.test(q))) next.sale = { q: b.q, s: Object.fromEntries(Object.entries(b.s).filter(([, x]) => Array.isArray(x?.m) && Array.isArray(x?.n) && x.m.length === b.q.length && x.n.length === b.q.length)) };
    if (!a && !b) return false;
    if (a && b) next.fetched = today;
    this.sa = next;
    this._sm = null;
    this._c.clear();
    await DB.put('meta', next);
    return true;
  },
  /** Zillow ZIP dosyaları: ZIP'in ilk üç rakamına göre bölünmüş; içinden kendi ZIP'in alınır. true = yeni veri geldi */
  async refreshUS(force = false) {
    await this.load();
    const today = todayISO(),
      zips = [...new Set(D.props.filter(usWanted).map(zipOf))].sort(),
      want = today + zips.join();
    if (!zips.length || (!force && (this._triedUS === want || (this.us.fetched === today && zips.every(z => z in this.us.z))))) return false;
    this._triedUS = want;
    const z = { ...this.us.z },
      list = x => Array.isArray(x) && x.every(v => v === 0 || (typeof v === 'number' && v > 0 && v < 1e9));
    let got = 0,
      at = this.us.at || '';
    for (const part of [...new Set(zips.map(x => x.slice(0, 3)))])
      try {
        const r = await fetch(this.url(`zillow/${part}.json`), { referrerPolicy: 'no-referrer', cache: 'no-store', signal: rateTimeout() }),
          j = r.ok ? await r.json() : null;
        if (j?.app !== 'mulk-defteri-zillow' || !Array.isArray(j.m) || !j.m.every(k => /^\d{4}-(0[1-9]|1[0-2])$/.test(k))) continue;
        for (const k of zips.filter(x => x.startsWith(part))) {
          const x = j.z?.[k];
          z[k] = { m: j.m, ...Object.fromEntries(['h', 'c', 'r'].filter(t => list(x?.[t]) && x[t].length === j.m.length).map(t => [t, x[t]])) };
        }
        at = String(j.at || '').slice(0, 25);
        got++;
      } catch {}
    if (!got) return false;
    this.us = { id: 'usFeed', fetched: today, at, z };
    this._c.clear();
    await DB.put('meta', this.us);
    return true;
  },
  /** Evin ZIP'inin Zillow çizgisi. Dairede ZIP'in daire serisi, yoksa bütün evler */
  usLine(p, kind) {
    if (!usWanted(p)) return [];
    const k = `us:${kind}:${p.id}:${p.updatedAt || 0}`;
    if (!this._c.has(k)) {
      const x = this.us?.z?.[zipOf(p)] || {},
        pts = t => (x[t] ? this.points(Object.fromEntries(x.m.map((q, i) => [q, x[t][i] * (t === 'r' ? 1 : 100)]))) : []);
      let out = kind === 'rent' ? pts('r') : isFlat(p) ? pts('c') : pts('h'),
        flat = kind === 'sale' && isFlat(p);
      if (kind === 'sale' && out.length < 6) {
        out = pts('h');
        flat = false;
      }
      out = out.length < 6 ? [] : out;
      out.flat = flat;
      this._c.set(k, out);
    }
    return this._c.get(k);
  },
  /** Suburb kira raporu: [{date, w}] haftalık ortanca */
  saRents(p) {
    const s = specOf(p),
      beds = Math.round(+s.beds);
    if (!saWanted(p) || !(beds > 0) || !this.sa?.rent) return [];
    const hood = saKey(s.hood),
      col = (isFlat(p) ? 'f' : 'h') + Math.min(4, beds),
      out = [];
    for (const q of Object.keys(this.sa.rent).sort()) {
      const v = Object.entries(this.sa.rent[q]).find(([n]) => saKey(n) === hood)?.[1]?.[col];
      if (typeof v === 'number' && v > 0) out.push({ date: q, w: v });
    }
    return out;
  },
  /** Bütün suburb'lardan genel Adelaide çizgisi: suburb'ların kendi fiyat düzeyi ayıklanır, satış sayısıyla ağırlıklı */
  saleModel() {
    if (this._sm) return this._sm;
    const T = this.sa?.sale;
    if (!T) return null;
    const Q = T.q.length,
      rows = Object.entries(T.s).map(([name, x]) => ({ key: saKey(name), pts: x.m.map((m, q) => ({ q, y: Math.log(m), n: Math.min(40, x.n[q]) })).filter(z => T.s[name].m[z.q] > 0 && z.n > 0), n: x.n, m: x.m, fe: 0 })),
      M = Array(Q).fill(0);
    for (let k = 0; k < 25; k++) {
      for (const r of rows) {
        const w = r.pts.reduce((s, z) => s + z.n, 0);
        r.fe = w ? r.pts.reduce((s, z) => s + z.n * (z.y - M[z.q]), 0) / w : 0;
      }
      const a = Array(Q).fill(0),
        b = Array(Q).fill(0);
      for (const r of rows) for (const z of r.pts) ((a[z.q] += z.n * (z.y - r.fe)), (b[z.q] += z.n));
      for (let q = 0; q < Q; q++) M[q] = b[q] ? a[q] / b[q] : NaN;
    }
    return (this._sm = { rows: new Map(rows.map(r => [r.key, r])), M, q: T.q });
  },
  /** Evin suburb'ünün fiyat çizgisi. Az satışlı çeyrekler tek başına sıçratmasın diye komşu çeyreklerle ve genel çizgiyle yumuşatılır */
  saSale(p) {
    if (!saWanted(p) || isFlat(p)) return null;
    const m = this.saleModel(),
      r = m?.rows.get(saKey(specOf(p).hood));
    if (!r) return null;
    const total = r.pts.reduce((s, z) => s + z.n, 0);
    if (total < 20) return null;
    const pts = m.q.map((q, i) => {
        let a = 0,
          b = 15;
        for (const z of r.pts) {
          const w = z.n * Math.exp(-((z.q - i) ** 2) / 18);
          a += w * Math.max(-0.5, Math.min(0.5, z.y - m.M[z.q] - r.fe));
          b += w;
        }
        return [mIdx(`${q.slice(0, 4)}-01`) + (+q.slice(5) - 1) * 3 + 1.5, Math.exp(m.M[i] + r.fe + a / b) * 1000];
      }).filter(x => Number.isFinite(x[1])),
      sold = r.n.slice(-4).reduce((s, x) => s + x, 0);
    return { pts, now: pts.at(-1)[1], q: m.q.at(-1), sold };
  },
  _saLine(p) {
    const k = `sa:${p.id}:${p.updatedAt || 0}:${dataRev}`;
    if (!this._c.has(k)) this._c.set(k, this.saSale(p)?.pts || []);
    return this._c.get(k);
  },
  /** {'YYYY-MM': v} ya da {start, v:[…]} → [[ay kesri, değer]] sıralı; ayın ortasına konur */
  points(s) {
    if (!s || typeof s !== 'object') return [];
    const e = Array.isArray(s.v) && /^\d{4}-\d{2}$/.test(s.start) ? s.v.map((v, i) => [mIdx(s.start) + i, v]) : Object.entries(s).filter(([k]) => /^\d{4}-\d{2}$/.test(k)).map(([k, v]) => [mIdx(k), v]);
    return e.filter(([, v]) => typeof v === 'number' && Number.isFinite(v) && v > 0).sort((a, b) => a[0] - b[0]).map(([i, v]) => [i + 0.5, v]);
  },
  /** Elle girilen mahalle tablosu: tek ayın sıçraması düzelsin diye 3 aylık ortalama */
  smooth(pts) {
    return pts.map(([m, v], i) => {
      const near = [pts[i - 1], pts[i + 1]].filter(q => q && Math.abs(q[0] - m) < 1.01);
      return [m, near.length === 2 ? (v + near[0][1] + near[1][1]) / 3 : v];
    });
  },
  /** Hazır tablo + gelen seri. Gelen seri kapsadığı dönemde öne geçer */
  line(group, code) {
    const k = `l:${group}:${code}`;
    if (!this._c.has(k)) {
      const base = this.points(MARKET_BASE[group]?.[code]),
        feed = this.points(this.feed?.[group]?.[code]);
      let out = base;
      if (feed.length) {
        // Endekslerin baz yılı değişebilir: hazır tablodaki eski kısım, gelen serinin ilk noktasına oranlanır
        const at = this.at(base, feed[0][0]),
          f = at ? feed[0][1] / at : 0;
        out = [...(f ? base.filter(q => q[0] < feed[0][0]).map(([m, v]) => [m, v * f]) : []), ...feed];
      }
      this._c.set(k, out);
    }
    return this._c.get(k);
  },
  /** Ülke geneli ev fiyatı (BIS, üç aylık) */
  hpiLine(co) {
    const k = 'hpi:' + co;
    if (!this._c.has(k)) {
      const h = Infl.hpi(co),
        pts = (h.v || []).map((v, i) => [mIdx(h.start) + i * 3 + 1.5, v]),
        old = co === 'TR' && h.start === '2015-01' ? Object.entries(MARKET_BASE.hpiTR).map(([q, v]) => [mIdx(q) + 1.5, v]) : [];
      this._c.set(k, [...old, ...pts]);
    }
    return this._c.get(k);
  },
  /** Serinin m anındaki değeri (iki nokta arası eşit oranlı); kapsam dışında null */
  at(pts, m) {
    if (!pts.length || m < pts[0][0] || m > pts.at(-1)[0]) return null;
    let lo = 0,
      hi = pts.length - 1;
    while (hi - lo > 1) {
      const c = (lo + hi) >> 1;
      pts[c][0] <= m ? (lo = c) : (hi = c);
    }
    const [a, x] = pts[lo],
      [b, y] = pts[hi];
    return b === a ? x : x * Math.pow(y / x, (m - a) / (b - a));
  },
  /** Evin bu iş için kullanılabilecek serileri: {good:[…], wide:[…]} */
  lines(p, kind) {
    const co = Countries.normalize(p.country),
      mine = this.smooth(this.points(marketOf(p).idx[kind])),
      reg = co === 'TR' ? regionOf(specOf(p).city) : '',
      hood = co === 'US' ? this.usLine(p, kind) : co === 'AU' && kind === 'sale' ? this._saLine(p) : [],
      good = [mine, reg ? this.line(kind, reg) : [], hood].filter(x => x.length > 1),
      wide = [kind === 'rent' ? (co === 'TR' ? this.line('rent', 'TR') : []) : co === 'TR' ? this.line('sale', 'TR') : this.hpiLine(co), kind === 'rent' ? this.line('national', co) : this.hpiLine(co)].filter(x => x.length > 1);
    return { good, wide, mine: mine.length > 1, reg, hood: hood.length > 1 };
  },
  /** Aylık birikimli artış yolu: {c: log düzeyi, e: 1 = tahmini adım}. 2000-01'den başlar */
  path(p, kind) {
    const key = `p:${kind}:${p.id}:${p.updatedAt || 0}:${dataRev}:${Infl.st?.updatedAt || 0}`;
    if (this._c.has(key)) return this._c.get(key);
    for (const k of this._c.keys()) if (k.startsWith(`p:${kind}:${p.id}:`)) this._c.delete(k);
    const { good, wide } = this.lines(p, kind),
      last = mIdx(todayISO()) + 3,
      ends = good.map(x => x.at(-1)[0]),
      c = [0],
      e = [0];
    const step = (l, a, b) => {
        const x = this.at(l, a),
          y = this.at(l, b);
        return x && y ? Math.log(y / x) : null;
      },
      avg = a => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null),
      tail = l => {
        const z = l.at(-1)[0],
          g = step(l, Math.max(l[0][0], z - 12), z);
        return g === null ? null : g / Math.min(12, z - l[0][0]);
      };
    for (let m = 24000; m < last; m++) {
      let g = avg(good.map(l => step(l, m, m + 1)).filter(v => v !== null)),
        est = 0;
      if (g === null && good.length && m >= Math.max(...ends) - 1) {
        // Verinin bittiği yerden bugüne: son 12 ayın hızı. Üç aydan uzunsa tahmini sayılır
        g = avg(good.filter(l => l.at(-1)[0] === Math.max(...ends)).map(tail).filter(v => v !== null));
        est = m > Math.max(...ends) + 4 ? 1 : 0;
      }
      if (g === null) {
        est = 1;
        for (const l of wide) if (g === null) g = step(l, m, m + 1);
        const w = wide[0];
        if (g === null && w && m >= w.at(-1)[0] - 1) g = tail(w);
        if (g === null) {
          const a = Infl.level(p.currency, mKey(m) + '-01'),
            b = Infl.level(p.currency, mKey(m + 1) + '-01');
          g = a && b ? Math.log(b / a) : 0;
        }
      }
      c.push(c.at(-1) + g);
      e.push(e.at(-1) + est);
    }
    const out = { c, e };
    this._c.set(key, out);
    return out;
  },
  _lerp(a, m) {
    const x = Math.min(a.length - 1, Math.max(0, m - 24000)),
      i = Math.floor(x);
    return i + 1 < a.length ? a[i] + (a[i + 1] - a[i]) * (x - i) : a[i];
  },
  /** Bilinen noktalardan (anchors: [{m, v}]) m anına yürü. İki nokta arasında ikisinden gelen değer zamana göre harmanlanır */
  walk(p, kind, anchors, m) {
    if (!anchors.length) return null;
    const P = this.path(p, kind),
      L0 = x => this._lerp(P.c, x),
      E = x => this._lerp(P.e, x),
      from = a => a.v * Math.exp(L0(m) - L0(a.m)),
      before = anchors.filter(a => a.m <= m).at(-1),
      after = anchors.find(a => a.m > m);
    let v, near, est;
    if (before && after) {
      const w = (m - before.m) / (after.m - before.m);
      v = Math.exp((1 - w) * Math.log(from(before)) + w * Math.log(from(after)));
      near = Math.min(m - before.m, after.m - m);
      est = E(after.m) - E(before.m) > 0.5;
    } else {
      const a = before || after;
      v = from(a);
      near = Math.abs(m - a.m);
      est = Math.abs(E(m) - E(a.m)) > 0.5;
    }
    return { v, near, wide: est, est: near > 6 };
  },

  /* ---------- Kira ---------- */
  /** Yeni kiracıyla yapılan sözleşmelerin ilk kirası (o günün piyasasını yansıtır) */
  newLeases(p) {
    const seen = new Set();
    return leasesOf(p)
      .filter(c => !seen.has(c.tenantId) && seen.add(c.tenantId) && c.rents?.[0]?.amount > 0)
      .map(c => ({ m: mPos(c.from), v: c.rents[0].amount, date: c.from }));
  },
  rentAnchors(p) {
    const k = marketOf(p),
      cut = 1 - Math.min(50, Math.max(0, k.cut || 0)) / 100,
      sa = this.saRents(p),
      out = [...(sa.length ? k.est.filter(x => x.kind !== 'sa') : k.est), ...sa.map(x => ({ date: x.date, amount: x.w * (1 + (k.adj || 0) / 100), per: 'w', src: L('SA kira raporu', 'SA rent report') }))].map(x => ({ m: mPos(x.date), v: monthlyOf(x), date: x.date, src: 'est', n: 1, note: x.src || '' })),
      list = [...k.comps].sort((a, b) => a.date.localeCompare(b.date));
    // Birbirine 60 günden yakın ilanlar tek grup: ortancası alınır
    let g = [];
    const flush = () => {
      if (g.length) out.push({ m: mPos(g.at(-1).date), v: medianOf(g.map(monthlyOf)) * cut, date: g.at(-1).date, src: 'comps', n: g.length });
      g = [];
    };
    for (const x of list) {
      if (g.length && daysBetween(g.at(-1).date, x.date) > 60) flush();
      g.push(x);
    }
    flush();
    if (!out.length) return { src: 'lease', list: this.newLeases(p) };
    return { src: 'market', list: out.sort((a, b) => a.m - b.m) };
  },
  /** O tarihteki aylık piyasa kirası (evin para biriminde) */
  rent(p, date, A = this.rentAnchors(p)) {
    return this.walk(p, 'rent', A.list, mPos(date));
  },
  /** Kontratı aynı anda birden fazla kaynakla sınama: yeni kiracı sözleşmesindeki kira ile o günkü tahmin */
  backtest(p) {
    const A = this.rentAnchors(p);
    if (A.src !== 'market') return [];
    return this.newLeases(p)
      .filter(x => x.date <= todayISO(p))
      .map(x => ({ ...x, est: this.walk(p, 'rent', A.list, x.m).v }));
  },

  /* ---------- Ev değeri ---------- */
  valueAnchors(p, withCost = true) {
    const a = acqOf(p),
      v = valueRows(p).map(x => ({ m: mPos(x.date), v: x.amount, date: x.date, src: 'value' }));
    if (withCost && a.price > 0 && Mortgage.valid(a.date) && !v.some(x => x.date === a.date)) v.push({ m: mPos(a.date), v: a.price, date: a.date, src: 'cost' });
    return v.sort((x, y) => x.m - y.m);
  },
  value(p, date, A = this.valueAnchors(p)) {
    return this.walk(p, 'sale', A, mPos(date));
  },

  /* ---------- Kur geçmişi: her yılın 1 Ocak ve 1 Temmuz'u ---------- */
  fx: new Map(),
  async prepareFX(p, more = []) {
    const today = todayISO(p),
      first = [acqOf(p).date, ...staysOf(p).map(s => s.from), leasesOf(p)[0]?.from, ...more].filter(Boolean).sort()[0],
      need = [];
    if (!first) return;
    for (let y = +first.slice(0, 4); y <= +today.slice(0, 4); y++) for (const d of [`${y}-01-01`, `${y}-07-01`]) if (d <= today) need.push(d);
    need.push(first, acqOf(p).date || first, today);
    const list = [...new Set(need)].filter(d => !this.fx.has(d));
    for (let i = 0; i < list.length; i += 6)
      await Promise.all(
        list.slice(i, i + 6).map(async d => {
          const r = await FX.ratesOn(d);
          if (r) this.fx.set(d, { USD: r.USD, TRY: r.TRY, AUD: 1 });
        }),
      );
  },
  /** 1 birim from kaç to: bilinen iki kur günü arasında eşit oranlı */
  rate(from, to, date) {
    if (from === to) return 1;
    const g = d => {
        const r = this.fx.get(d);
        return r[from] / r[to];
      },
      ds = [...this.fx.keys()].sort(),
      b = ds.filter(d => d <= date).at(-1),
      a = ds.find(d => d >= date);
    if (!b && !a) return null;
    if (!b || !a || a === b) {
      const d = b && a ? a : b || a;
      return Math.abs(daysBetween(d, date)) > 200 ? null : g(d);
    }
    if (daysBetween(b, a) > 400) return null;
    return g(b) * Math.pow(g(a) / g(b), daysBetween(b, date) / daysBetween(b, a));
  },

  /** Oturma dönemlerinin piyasa kirası, ay ay: {months:[{k, v, est}], local, unit, est} */
  stayRent(p, stays, unit) {
    const A = this.rentAnchors(p),
      today = todayISO(p),
      months = [];
    if (!A.list.length) return null;
    let local = 0,
      un = 0,
      est = 0,
      miss = false;
    for (const s of stays) {
      const end = [s.to || today, today].sort()[0];
      for (let i = mIdx(s.from); i <= mIdx(end); i++) {
        const k = mKey(i),
          last = `${k}-${pad(lastDay(+k.slice(0, 4), +k.slice(5, 7)))}`,
          a = [s.from, k + '-01'].sort()[1],
          b = [end, last].sort()[0],
          f = (daysBetween(a, b) + 1) / +last.slice(8, 10),
          r = this.rent(p, k + '-15', A),
          v = r.v * f,
          q = this.rate(p.currency, unit, k + '-15');
        months.push({ k, v, est: r.wide });
        local += v;
        if (r.wide) est += v;
        q === null ? (miss = true) : (un += v * q);
      }
    }
    return { months, local, unit: miss ? null : un, est };
  },
  /** TL mevduat: yıllık ortalama faiz, aylık bileşik; brüt */
  depositGrowth(a, b) {
    const t = { ...MARKET_BASE.deposit, ...(this.feed?.deposit || {}) },
      ys = Object.keys(t).map(Number).sort((x, y) => x - y);
    let f = 1;
    for (let m = mPos(a), end = mPos(b); m < end; ) {
      const n = Math.min(end, Math.floor(m) + 1),
        y = Math.min(ys.at(-1), Math.max(ys[0], Math.floor(m / 12)));
      f *= Math.pow(1 + t[y] / 1200, n - m);
      m = n;
    }
    return f;
  },
  /** Alım parasının kaynağı orada kalsaydı: evin para biriminde kat */
  sourceGrowth(p, s, a, b) {
    const C = p.currency,
      yrs = daysBetween(a, b) / 365.25;
    if (s.kind === 'usd' || s.kind === 'aud') {
      const c = s.kind.toUpperCase(),
        x = this.rate(c, C, a),
        y = this.rate(c, C, b);
      return x && y ? y / x : null;
    }
    if (s.kind === 'gold') {
      const g = d => (d === todayISO(p) ? ExtraData.goldLast()?.[1] : ExtraData.goldUSD(d)),
        x = this.rate('USD', C, a),
        y = this.rate('USD', C, b),
        ga = g(a),
        gb = g(b);
      return x && y && ga && gb ? (gb * y) / (ga * x) : null;
    }
    if (s.kind === 'tl') {
      const f = this.depositGrowth(a, b),
        x = this.rate('TRY', C, a),
        y = this.rate('TRY', C, b);
      return x && y ? (f * y) / x : null;
    }
    const r = 1 + (s.pct || 0) / 100;
    if (s.kind === 'infl') {
      const x = Infl.level(C, a),
        y = Infl.level(C, b);
      return x && y ? (y / x) * Math.pow(r, yrs) : null;
    }
    return Math.pow(r, yrs);
  },
};
const FUND_KINDS = {
  gold: 'Altın bozduruldu|Gold sold',
  usd: 'Dolar bozduruldu|US dollars sold',
  aud: 'Avustralya doları bozduruldu|Australian dollars sold',
  tl: 'TL mevduat bozuldu|Lira deposit closed',
  infl: 'Enflasyon + % getirili yatırım|Investment earning inflation + %',
  other: 'Diğer: yılda %|Other: % a year',
};

/** Yedek ve eşitleme denetimi */
function validateMarket(p, bad) {
  const id = x => typeof x === 'string' && /^[\w-]{1,128}$/.test(x),
    num = x => typeof x === 'number' && Number.isFinite(x),
    txt = x => x == null || (typeof x === 'string' && x.length < 500),
    obj = x => x && typeof x === 'object' && !Array.isArray(x);
  if (p.spec !== undefined && (!obj(p.spec) || Object.values(p.spec).some(v => !(v === '' || v == null || (num(v) && v >= 0) || (typeof v === 'string' && v.length < 200))))) bad(L('ev özellikleri', 'home details'));
  if (p.stays !== undefined && (!Array.isArray(p.stays) || p.stays.length > 200 || p.stays.some(s => !obj(s) || !id(s.id) || !STAY_KINDS[s.kind] || !Mortgage.valid(s.from) || (s.to && (!Mortgage.valid(s.to) || s.to < s.from)) || !txt(s.note)))) bad(L('oturma dönemi', 'occupancy period'));
  if (p.acq?.funds !== undefined && (!Array.isArray(p.acq.funds) || p.acq.funds.length > 50 || p.acq.funds.some(f => !obj(f) || !id(f.id) || !FUND_KINDS[f.kind] || !num(f.amount) || f.amount <= 0 || (f.pct != null && (!num(f.pct) || f.pct <= -100 || f.pct > 1000))))) bad(L('peşinat kaynağı', 'deposit source'));
  if (p.market !== undefined) {
    const m = p.market,
      rows = a => a === undefined || (Array.isArray(a) && a.length <= 2000 && a.every(x => obj(x) && id(x.id) && Mortgage.valid(x.date) && num(x.amount) && x.amount > 0 && (x.per == null || ['m', 'w'].includes(x.per)) && txt(x.note) && txt(x.src) && txt(x.title) && (x.pin == null || typeof x.pin === 'boolean'))),
      tab = t => t === undefined || (obj(t) && Object.keys(t).length <= 1200 && Object.entries(t).every(([k, v]) => /^\d{4}-(0[1-9]|1[0-2])$/.test(k) && num(v) && v > 0));
    if (!obj(m) || !rows(m.comps) || !rows(m.est) || (m.idx !== undefined && (!obj(m.idx) || !tab(m.idx.rent) || !tab(m.idx.sale))) || (m.cut != null && !num(m.cut)) || (m.adj != null && !num(m.adj)) || (m.ret != null && !num(m.ret)) || !txt(m.idxSrc)) bad(L('piyasa verisi', 'market data'));
  }
}
