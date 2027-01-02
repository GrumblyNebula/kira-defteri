/* Varlıklarım: veri, şifre, eşitleme, fiyat ve hesap (v0.51.0). Ekranlar assets-view.js'te.
   - Bütün varlıklar tek belgede durur; belge cihazda da pCloud'da da (_veri/varliklar.json) yalnız şifreli yazılır.
     Belgenin anahtarı rastgeledir (AES-GCM 256). Her kişinin parolası bu anahtarın kendi kopyasını açar (PBKDF2 → AES-GCM):
     iki parola aynı dosyayı açar, biri unutulursa öteki yenisini verebilir. Parola hiçbir yerde saklanmaz.
   - Parola cihazda bir kez sorulur: açılan anahtar dışarı alınamayan biçimde IndexedDB'de kalır.
   - Dosyada okunur kalan tek şey anımsatma günleri ve sahibidir (o1/o2); ad, tür, tutar yazmaz.
   - Hiçbir varlık Excel'e, kayıtlara, vergiye ya da Google listesine girmez. Offset bakiyesi krediye de yazılır (kredi kaydı şifreli değildir).
   - Ne tutulduğu koda ya da toplayıcıya yazılmaz; fiyatı cihaz kendisi sorar. */
'use strict';
const PBKDF2_TURNS = 600000;
const MIN_PASS = 10;
const ASSET_TYPES = ['cash', 'stock', 'crypto', 'metal', 'comm'];
const OZ_G = 31.1034768;
/** Hisse: ülke → fiyat servisinin borsa ekleri. Kuruş/peni ile yayımlanan borsalar 100'e bölünür. Listede olmayan ülkede fiyat elle girilir */
const EXCHANGES = { USA: ['US'], GBR: ['LSE'], CAN: ['TO', 'V'], DEU: ['XETRA', 'F'], FRA: ['PA'], KOR: ['KO', 'KQ'], CHN: ['SHG', 'SHE'], ZAF: ['JSE'], AUS: ['AU'], IDN: ['JK'], ARG: ['BA'], BRA: ['SA'], MEX: ['MX'] };
const IN_CENTS = ['LSE', 'JSE'];
const COINS = { bitcoin: 'Bitcoin|BTC', ethereum: 'Ethereum|ETH', tether: 'Tether|USDT', 'usd-coin': 'USD Coin|USDC', binancecoin: 'BNB|BNB', ripple: 'XRP|XRP', solana: 'Solana|SOL', cardano: 'Cardano|ADA', dogecoin: 'Dogecoin|DOGE', tron: 'TRON|TRX', 'avalanche-2': 'Avalanche|AVAX', chainlink: 'Chainlink|LINK', polkadot: 'Polkadot|DOT', litecoin: 'Litecoin|LTC' };
const METALS = { XAU: 'Altın|Gold', XAG: 'Gümüş|Silver', XPT: 'Platin|Platinum', XPD: 'Paladyum|Palladium' };
const COMMS = { WTI: 'Petrol (WTI)|Crude oil (WTI)', BRENT: 'Petrol (Brent)|Crude oil (Brent)', NATURAL_GAS: 'Doğal gaz|Natural gas', COPPER: 'Bakır|Copper', ALUMINUM: 'Alüminyum|Aluminium', WHEAT: 'Buğday|Wheat', CORN: 'Mısır|Corn', SUGAR: 'Şeker|Sugar', COTTON: 'Pamuk|Cotton', COFFEE_MILD_ARABICA: 'Kahve (Arabica)|Coffee (Arabica)' };

const b64 = u8 => {
  let s = '';
  for (const b of new Uint8Array(u8)) s += String.fromCharCode(b);
  return btoa(s);
};
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const rnd = n => crypto.getRandomValues(new Uint8Array(n));
const utf8 = s => new TextEncoder().encode(s);

const Assets = {
  env: null, // şifreli zarf (pCloud dosyasının aynısı + son eşitlenen sürüm: base)
  key: null, // açık anahtar (CryptoKey, dışarı alınamaz)
  me: '', // parolası girilen kişi
  doc: null, // {items, px, miss, use, cfg}
  busy: false,
  _q: Promise.resolve(),

  // ---------- Belge ----------
  empty: () => ({ items: [], px: {}, miss: {}, use: { d: '', by: {} }, cfg: {} }),
  /** Bozuk ya da yeni sürümden gelen alan ekranı düşürmesin */
  clean(o) {
    const obj = x => (x && typeof x === 'object' && !Array.isArray(x) ? x : {}),
      num = x => typeof x === 'number' && Number.isFinite(x),
      txt = (x, n) => String(x ?? '').slice(0, n),
      day = x => Mortgage.valid(x),
      z = obj(o),
      out = this.empty();
    for (const x of Array.isArray(z.items) ? z.items : []) {
      if (!x || !/^[\w-]{1,128}$/.test(x.id || '') || !num(x.updatedAt)) continue;
      if (x.deleted) {
        out.items.push({ id: x.id, deleted: true, updatedAt: x.updatedAt });
        continue;
      }
      if (!ASSET_TYPES.includes(x.type)) continue;
      const rows = (a, ok) => (Array.isArray(a) ? a : []).filter(r => r && ok(r));
      out.items.push({
        ...x,
        name: txt(x.name, 80),
        note: txt(x.note, 400),
        owner: ['o1', 'o2'].includes(x.owner) ? x.owner : 'joint',
        country: WORLD[x.country] ? x.country : '',
        cur: Object.values(WORLD).some(w => w.cur === x.cur) ? x.cur : 'USD',
        bal: rows(x.bal, r => day(r.d) && num(r.v)).sort((a, b) => a.d.localeCompare(b.d)),
        lots: rows(x.lots, r => num(r.q) && (r.p == null || num(r.p)) && (!r.d || day(r.d))),
        man: x.man && num(x.man.p) && day(x.man.d) ? x.man : null,
      });
    }
    for (const [k, v] of Object.entries(obj(z.px))) if (num(v?.p) && v.p > 0 && day(v.d) && num(v.at)) out.px[k] = v;
    for (const [k, v] of Object.entries(obj(z.miss))) if (day(v)) out.miss[k] = v;
    if (day(z.use?.d)) out.use = { d: z.use.d, by: Object.fromEntries(Object.entries(obj(z.use.by)).filter(([, v]) => num(v) && v >= 0)) };
    for (const [k, v] of Object.entries(obj(z.cfg))) if (num(v?.at)) out.cfg[k] = v;
    return out;
  },
  /** İki belgeyi birleştir: her varlıkta, fiyatta ve ayarda en son yazılan kalır; sorgu sayacında büyük olan */
  merge(a, b) {
    const newest = (x, y, at) => {
        const o = { ...x };
        for (const [k, v] of Object.entries(y)) if (!o[k] || at(v) > at(o[k])) o[k] = v;
        return o;
      },
      by = d => Object.fromEntries(d.items.map(x => [x.id, x])),
      use = a.use.d === b.use.d ? { d: a.use.d, by: { ...a.use.by } } : a.use.d > b.use.d ? a.use : b.use;
    if (a.use.d === b.use.d) for (const [k, v] of Object.entries(b.use.by)) use.by[k] = Math.max(v, use.by[k] || 0);
    return {
      items: Object.values(newest(by(a), by(b), x => x.updatedAt)),
      px: newest(a.px, b.px, x => x.at),
      miss: newest(a.miss, b.miss, x => Date.parse(x)),
      use,
      cfg: newest(a.cfg, b.cfg, x => x.at),
    };
  },
  text: d => {
    const s = o => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
    return JSON.stringify([[...d.items].sort((a, b) => (a.id < b.id ? -1 : 1)), s(d.px), s(d.miss), d.use.d, s(d.use.by), s(d.cfg)]);
  },

  // ---------- Şifre ----------
  aad: kid => utf8('kira-defteri-varlik|1|' + kid),
  async kek(pass, salt, it) {
    const raw = await crypto.subtle.importKey('raw', utf8(pass.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: it }, raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  },
  async wrap(raw, pass, kid) {
    const salt = rnd(16),
      iv = rnd(12),
      k = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: this.aad(kid) }, await this.kek(pass, salt, PBKDF2_TURNS), raw);
    return { at: Date.now(), it: PBKDF2_TURNS, salt: b64(salt), iv: b64(iv), k: b64(k) };
  },
  /** Parola hangi kişininse {who, raw}; hiçbiri değilse null */
  async tryPass(pass, env = this.env) {
    for (const who of ['o1', 'o2']) {
      const s = env.keys[who];
      if (!s) continue;
      try {
        const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(s.iv), additionalData: this.aad(env.kid) }, await this.kek(pass, unb64(s.salt), s.it), unb64(s.k));
        return { who, raw: new Uint8Array(raw) };
      } catch {}
    }
    return null;
  },
  importKey: raw => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']),
  async seal(doc, env, key) {
    const iv = rnd(12),
      data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: this.aad(env.kid) }, key, utf8(JSON.stringify(doc)));
    return { ...env, iv: b64(iv), data: b64(data), rem: this.stubs(doc), rev: b64(rnd(9)), updatedAt: Date.now() };
  },
  async open(env, key) {
    const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv), additionalData: this.aad(env.kid) }, key, unb64(env.data));
    return this.clean(JSON.parse(new TextDecoder().decode(raw)));
  },
  /** Zarfın biçimi doğru mu; değilse hata (üstüne yazılmasın) */
  checkEnv(e) {
    const b = (x, n = 64) => typeof x === 'string' && x.length <= n && /^[A-Za-z0-9+/]+=*$/.test(x),
      slot = s => s && b(s.salt) && b(s.iv) && b(s.k, 128) && Number.isFinite(s.at) && s.it >= 100000 && s.it <= 5e6;
    if (!e || typeof e !== 'object' || (e.app && e.app !== 'kira-defteri-varlik') || e.v !== 1 || !b(e.kid) || !b(e.iv) || !b(e.rev) || !b(e.data, 2e7) || !Number.isFinite(e.updatedAt) || !Number.isFinite(e.born) || !e.keys || !['o1', 'o2'].some(k => slot(e.keys[k])))
      throw Error(L('varlık dosyası tanınmadı', 'unknown assets file'));
    return {
      v: 1,
      kid: e.kid,
      born: e.born,
      keys: Object.fromEntries(['o1', 'o2'].filter(k => slot(e.keys[k])).map(k => [k, e.keys[k]])),
      iv: e.iv,
      data: e.data,
      rev: e.rev,
      updatedAt: e.updatedAt,
      rem: (Array.isArray(e.rem) ? e.rem : []).filter(r => r && /^[\w-]{1,128}$/.test(r.i || '') && Mortgage.valid(r.d) && ['bal', 'mat'].includes(r.k)).slice(0, 100),
    };
  },
  state() {
    return !this.env ? 'new' : this.doc ? 'open' : 'locked';
  },
  async putEnv(env) {
    this.env = env;
    await DB.put('meta', { id: 'assets', env });
  },
  async load() {
    if (this._loaded) return;
    const [a, k] = await Promise.all([DB.get('meta', 'assets'), DB.get('meta', 'assetsKey')]);
    this._loaded = true;
    if (!a?.env) return;
    this.env = a.env;
    if (k?.key && k.kid === a.env.kid)
      try {
        this.doc = await this.open(a.env, k.key);
        this.key = k.key;
        this.me = k.who;
      } catch (e) {
        console.warn(e);
      }
  },
  async remember(raw, who) {
    this.key = await this.importKey(raw);
    this.me = who;
    await DB.put('meta', { id: 'assetsKey', kid: this.env.kid, key: this.key, who });
  },
  goodPass(p) {
    if (p.length < MIN_PASS) throw Error(L(`Parola en az ${MIN_PASS} karakter olsun.`, `Use at least ${MIN_PASS} characters.`));
  },
  async create(pass, who) {
    this.goodPass(pass);
    const raw = rnd(32),
      kid = b64(rnd(12)),
      doc = this.empty(),
      key = await this.importKey(raw);
    const env = await this.seal(doc, { v: 1, kid, born: Date.now(), keys: { [who]: await this.wrap(raw, pass, kid) } }, key);
    await this.putEnv(env);
    this.doc = doc;
    await this.remember(raw, who);
    Sync.schedule();
  },
  async unlock(pass) {
    const hit = await this.tryPass(pass);
    if (!hit) throw Error(L('Parola yanlış.', 'Wrong password.'));
    const key = await this.importKey(hit.raw);
    this.doc = await this.open(this.env, key);
    await this.remember(hit.raw, hit.who);
    // Öteki dosyadan (iki cihazda ayrı ayrı kurulmuşsa) kalan kayıtlar buraya katılır
    const old = await DB.get('meta', 'assetsOld');
    if (old?.env && old.key) {
      const was = await this.open(old.env, old.key);
      await this.change(d => Object.assign(d, this.merge(was, d)));
    }
    await DB.put('meta', { id: 'assetsOld' });
    Sync.schedule();
  },
  async lock() {
    this.key = this.doc = null;
    this.me = '';
    await DB.put('meta', { id: 'assetsKey' });
  },
  /** Parola ver ya da değiştir: önce geçerli bir parola gerekir (anahtar cihazdan dışarı alınamaz) */
  async setPass(current, who, next) {
    this.goodPass(next);
    const hit = await this.tryPass(current);
    if (!hit) throw Error(L('Şimdiki parola yanlış.', 'Current password is wrong.'));
    const other = who === 'o1' ? 'o2' : 'o1',
      clash = this.env.keys[other] && (await this.tryPass(next, { ...this.env, keys: { [other]: this.env.keys[other] } }));
    if (clash) throw Error(L('Bu parola öteki kişinin parolasıyla aynı.', 'This is the same as the other person’s password.'));
    const slot = await this.wrap(hit.raw, next, this.env.kid);
    await this.change(() => {}, { keys: k => ({ ...k, [who]: slot }) });
  },
  /** Belgeyi değiştir ve şifreli yaz. Yazımlar sıraya girer */
  change(fn, { keys } = {}) {
    const run = async () => {
      if (!this.doc) throw Error(L('Varlıklar kilitli.', 'Assets are locked.'));
      const d = structuredClone(this.doc);
      fn(d);
      const doc = this.clean(d),
        env = await this.seal(doc, keys ? { ...this.env, keys: keys(this.env.keys) } : this.env, this.key);
      await this.putEnv(env);
      this.doc = doc;
      Sync.schedule();
      GoogleRem.schedule();
    };
    return (this._q = this._q.catch(() => {}).then(run));
  },
  saveItem(x) {
    return this.change(d => {
      d.items = [...d.items.filter(i => i.id !== x.id), { ...x, updatedAt: Date.now() }];
    });
  },
  setCfg(k, v) {
    return this.change(d => (d.cfg[k] = { v, at: Date.now() }));
  },
  cfg(k) {
    return this.doc?.cfg[k]?.v;
  },

  // ---------- Eşitleme ----------
  /** true: bu cihazda bir şey değişti. Okunamayan dosyanın üstüne yazılmaz */
  async sync(vid) {
    await this.load();
    const p = (this._q = this._q.catch(() => {}).then(() => this._sync(vid)));
    return p;
  },
  async _sync(vid) {
    const name = 'varliklar.json',
      f = await PCloud.findFile(vid, name),
      remote = f ? this.checkEnv(JSON.parse(await PCloud.readText(f.fileid))) : null,
      send = async env => {
        const { base, ...o } = env;
        await PCloud.upload(vid, name, new Blob([JSON.stringify({ app: 'kira-defteri-varlik', ...o })], { type: 'application/json' }));
        await this.putEnv({ ...env, base: env.rev });
      },
      adopt = async () => {
        await this.putEnv({ ...remote, base: remote.rev });
        return 1;
      },
      mine = this.env;
    if (!remote) {
      if (mine) await send(mine);
      return 0;
    }
    // Burada sıfırlanan eski dosya geri alınmaz; yenisi kurulunca üstüne yazılır
    if (!mine) return remote.kid === store('assetsReset') ? 0 : adopt();
    if (mine.kid !== remote.kid) {
      // İki cihazda ayrı ayrı kurulmuş ya da sıfırlanmış: sonra kurulan geçerli, eldeki kayıtlar kilit açılınca katılır
      if (mine.born > remote.born) {
        await send(mine);
        return 0;
      }
      if (this.doc) await DB.put('meta', { id: 'assetsOld', env: mine, key: this.key });
      await this.lock();
      return adopt();
    }
    if (mine.rev === remote.rev) {
      if (mine.base !== mine.rev) await this.putEnv({ ...mine, base: mine.rev });
      return 0;
    }
    const clean = mine.base === mine.rev;
    if (!this.doc) {
      if (clean) return adopt();
      if (mine.base === remote.rev) await send(mine);
      return 0; // ikisi de değişmiş: kilit açılınca birleşir
    }
    const theirs = await this.open(remote, this.key),
      doc = this.merge(theirs, this.doc),
      keys = { ...remote.keys };
    for (const [k, v] of Object.entries(mine.keys)) if (!keys[k] || v.at > keys[k].at) keys[k] = v;
    const t = this.text(doc),
      changed = t !== this.text(this.doc);
    if (t === this.text(theirs) && JSON.stringify(Object.entries(keys).sort()) === JSON.stringify(Object.entries(remote.keys).sort())) {
      this.doc = doc;
      await adopt();
    } else {
      const env = await this.seal(doc, { ...mine, keys }, this.key);
      this.doc = doc;
      await this.putEnv(env);
      await send(env);
    }
    return changed ? 1 : 0;
  },
  /** Yedek dosyasındaki şifreli zarf: bu cihazda varlık yoksa alınır, aynı dosyanın başka hali ise ve kilit açıksa katılır */
  async restore(e) {
    const env = this.checkEnv(e);
    await this.load();
    if (!this.env) return this.putEnv(env);
    if (this.env.kid !== env.kid || !this.doc || this.env.rev === env.rev) return;
    const was = await this.open(env, this.key);
    await this.change(d => Object.assign(d, this.merge(was, d)));
  },

  // ---------- Hesap ----------
  items(type = '') {
    return (this.doc?.items || []).filter(x => !x.deleted && (!type || x.type === type));
  },
  conv(v, from, to) {
    if (v == null || from === to) return v;
    const a = World.usd(from),
      b = World.usd(to);
    return a && b ? (v / a.v) * b.v : null;
  },
  /** Vadeli hesap: {from, to, gross, net, now, late}. now = bugüne kadar işleyen net faizle birlikte tutar */
  term(x, today = todayISO()) {
    const t = x.term,
      b = x.bal.at(-1);
    if (!t || !b || !(t.days > 0)) return null;
    const g = p => (p * (t.rate / 100) * t.days) / 365,
      net = p => g(p) * (1 - (t.tax || 0) / 100);
    let p = b.v,
      from = b.d,
      to = addDays(from, t.days);
    for (let i = 0; t.auto && to <= today && i < 2000; i++) {
      p += net(p);
      from = to;
      to = addDays(from, t.days);
    }
    const part = Math.min(1, Math.max(0, daysBetween(from, today) / t.days));
    return { from, to, principal: p, gross: g(p), net: net(p), end: p + net(p), now: p + net(p) * part, late: !t.auto && to <= today };
  },
  pxKey(x) {
    if (x.type === 'stock') return x.code && x.ex ? `e:${x.code}.${x.ex}` : '';
    if (x.type === 'crypto') return x.coin ? 'c:' + x.coin : '';
    if (x.type === 'metal') return 'm:' + x.metal;
    return x.type === 'comm' && COMMS[x.code] ? 'k:' + x.code : '';
  },
  /** Birim fiyat: çekilen ile elle girilenden günü yeni olan (aynı günse elle girilen). Maden 1 gram saf içindir */
  price(x) {
    const a = this.doc?.px[this.pxKey(x)],
      m = x.man;
    if (m && (!a || m.d >= a.d)) return { p: m.p, d: m.d, cur: x.cur, man: true };
    return a ? { p: a.p, d: a.d, cur: a.cur, unit: a.unit } : null;
  },
  qty: x => x.lots.reduce((s, l) => s + l.q, 0),
  /** {v, cur, at} ya da null (fiyatı yok) */
  worth(x) {
    if (x.type === 'cash') {
      const b = x.bal.at(-1);
      if (!b) return null;
      const t = x.sub === 'term' && this.term(x);
      return { v: t ? t.now : b.v, cur: x.cur, at: b.d };
    }
    const p = this.price(x);
    return p && { v: this.qty(x) * p.p * (x.type === 'metal' ? (x.karat || 24) / 24 : 1), cur: p.cur, at: p.d };
  },
  /** Alış maliyeti; bir alımın bile fiyatı yoksa null */
  cost: x => (x.lots.length && x.lots.every(l => l.p != null) ? x.lots.reduce((s, l) => s + l.q * l.p, 0) : null),
  homes() {
    return D.props.filter(p => !p.deleted && !p.archived).map(p => {
      const share = ownershipShare(p, todayISO(), 'joint') ?? 1,
        v = valueRows(p).at(-1),
        debt = D.loans.filter(l => l.propertyId === p.id && !l.deleted && !l.closed).reduce((s, l) => s + (loanDebt(l) || 0), 0);
      return { p, country: World.ofA2(Countries.normalize(p.country)) || '', cur: p.currency, v: v ? v.amount * share : null, at: v?.date, debt: debt * share };
    });
  },
  /** Özet: türlere ve ülkelere göre, tek para biriminde. Kuru ya da fiyatı olmayanlar miss'te */
  sum(cur) {
    const by = {},
      miss = [],
      add = (type, country, v, name) => {
        if (v == null) return void miss.push(name);
        by[type] ||= { v: 0, c: {} };
        by[type].v += v;
        by[type].c[country] = (by[type].c[country] || 0) + v;
      };
    let debt = 0;
    for (const h of this.homes()) {
      add('home', h.country, this.conv(h.v, h.cur, cur), h.p.name);
      const d = this.conv(h.debt, h.cur, cur);
      if (d == null) miss.push(h.p.name + ' ' + L('(borç)', '(debt)'));
      else debt += d;
    }
    for (const x of this.items()) {
      const w = this.worth(x);
      add(x.type, x.country, w && this.conv(w.v, w.cur, cur), x.name);
    }
    const total = Object.values(by).reduce((s, t) => s + t.v, 0);
    return { by, total, debt, net: total - debt, miss };
  },

  // ---------- Anımsatıcılar ----------
  /** Şifresiz kalan kısım: yalnız gün, tekrar ve sahip */
  stubs(doc) {
    const out = [];
    for (const x of doc.items) {
      if (x.deleted || x.type !== 'cash' || !x.bal.length) continue;
      const o = x.owner === 'joint' ? '' : x.owner;
      if (x.sub === 'term') {
        if (x.term?.days > 0) out.push({ i: x.id, k: 'mat', d: addDays(x.bal.at(-1).d, x.term.days), n: x.term.auto ? x.term.days : 0, o });
      } else if (x.every > 0) out.push({ i: x.id, k: 'bal', d: addDays(x.bal.at(-1).d, x.every), n: x.every, o });
    }
    return out;
  },
  /** Anımsatıcı listesine satırlar. Günü geçen bakiye, güncellenene kadar bugün görünür; e-postaya her dönemde bir kez gider */
  reminders(today, end) {
    const out = [];
    for (const r of this.env?.rem || []) {
      const who = r.o ? ownerName(r.o) + ': ' : '',
        row = (d, tarih = d) => ({
          id: `as:${r.i}:${d}`,
          tarih,
          metin: who + (r.k === 'mat' ? L('vadeli hesabın vadesi doluyor', 'a term deposit matures') : L('hesap bakiyesini güncelle', 'update an account balance')),
          asset: r.i,
          ...(r.o ? { kime: r.o } : {}),
        });
      if (!(r.n > 0)) {
        if (r.d >= today && r.d <= end) out.push(row(r.d));
        else if (r.d < today && r.d >= addDays(today, -30)) out.push(row(r.d, today));
        continue;
      }
      const k = Math.max(0, Math.floor(daysBetween(r.d, today) / r.n)),
        last = addDays(r.d, k * r.n);
      if (r.d <= today && (r.k === 'bal' || last === today)) out.push(row(last, today));
      const next = r.d > today ? r.d : addDays(last, r.n);
      if (next <= end) out.push(row(next));
    }
    return out;
  },

  // ---------- Offset → kredi ----------
  /** Son bakiyeyi kredinin offset kaydına yazar (aynı gün varsa değiştirir) */
  async pushOffset(x) {
    const b = x.bal.at(-1),
      l = x.loanId && D.loans.find(l => l.id === x.loanId && !l.deleted);
    if (!b || !l || x.sub !== 'offset') return false;
    if (isPeriodLocked(l.propertyId, b.d)) throw Error(L('Bu tarihin vergi dönemi kilitli; bakiye krediye yazılmadı.', 'This date is locked for tax; the balance was not written to the loan.'));
    const account = x.acct || 'main',
      at = l.events.filter(e => e.kind === 'offset' && (e.account || 'main') === account),
      same = at.find(e => e.date === b.d);
    if (same && same.value === b.v) return false;
    const a = {
      ...l,
      events: [...l.events.filter(e => e !== same), { id: uid(), kind: 'offset', date: b.d, value: b.v, account }].sort((p, q) => p.date.localeCompare(q.date)),
      updatedAt: Date.now(),
    };
    Mortgage.check(a);
    Mortgage.plan(a, paid(l));
    await financeCommit(a, []);
    return true;
  },
  /** Aynı krediye bağlı ilk hesap kredinin ana offset hesabıdır, sonrakiler ayrı hesap olur */
  acctFor(x) {
    const others = this.items('cash').filter(i => i.id !== x.id && i.sub === 'offset' && i.loanId === x.loanId);
    return others.some(i => (i.acct || 'main') === 'main') ? 'h-' + x.id.slice(0, 8) : 'main';
  },

  // ---------- Fiyatlar ----------
  LIMIT: 20,
  /** Servisin günü Greenwich saatiyle döner */
  utcDay: () => new Date().toISOString().slice(0, 10),
  used() {
    const u = this.doc?.use;
    return u && u.d === this.utcDay() ? Object.values(u.by).reduce((s, n) => s + n, 0) : 0;
  },
  device() {
    let d = store('assetDevice');
    if (!d) store('assetDevice', (d = uid().slice(0, 8)));
    return d;
  },
  async getJSON(url, headers) {
    const r = await fetch(url, { headers, referrerPolicy: 'no-referrer', cache: 'no-store', signal: rateTimeout() });
    if (!r.ok) throw Object.assign(Error('HTTP ' + r.status), { status: r.status });
    return r.json();
  },
  /** Hisse, yedek kripto ve emtia: tarayıcı bu servisi doğrudan okuyamaz, uygulamanın kendi adresindeki köprü sorar.
      Hak istekten önce düşülür: sonucu ne olursa olsun servis sayar */
  async eodhd(query, cost) {
    const key = this.cfg('eodhd'),
      base = PCloud.ownBridge();
    if (!key) throw Error(L('EODHD anahtarı girilmemiş', 'no EODHD key'));
    if (!base) throw Error(L('bu fiyat yalnız yeni (kodlu) adreste çekilir', 'this price works only at the new (coded) address'));
    if (this.used() + cost > this.LIMIT) throw Error(L('bugünkü sorgu hakkı doldu', 'today’s request limit is used up'));
    const day = this.utcDay(),
      dev = this.device();
    await this.change(d => {
      if (d.use.d !== day) d.use = { d: day, by: {} };
      d.use.by[dev] = (d.use.by[dev] || 0) + cost;
    });
    try {
      return await this.getJSON(`${base}/fiyat?${query}`, { 'X-Anahtar': key });
    } catch (e) {
      const why = {
        401: L('anahtar kabul edilmedi', 'key not accepted'),
        402: L('servisin günlük hakkı doldu', 'the service’s daily limit is used up'),
        403: L('ücretsiz planda yok', 'not in the free plan'),
        404: L('fiyat bulunamadı', 'price not found'),
        429: L('servisin günlük hakkı doldu', 'the service’s daily limit is used up'),
      }[e.status];
      throw Object.assign(Error(why || L('servise ulaşılamadı', 'service unreachable')), { status: e.status });
    }
  },
  /** En son günün kaydı; boş ya da sıfır fiyat yok sayılır */
  lastOf: (rows, d, p) =>
    (Array.isArray(rows) ? rows : [])
      .map(r => ({ d: String(r?.[d] ?? '').slice(0, 10), p: +r?.[p] }))
      .filter(r => Mortgage.valid(r.d) && r.p > 0)
      .sort((a, b) => a.d.localeCompare(b.d))
      .at(-1) || null,
  /** {ok, same, bad:[{name, why}]} */
  async refresh() {
    if (this.busy) return null;
    this.busy = true;
    const px = {},
      bad = [],
      day = this.utcDay(),
      none = L('fiyat bulunamadı', 'price not found'),
      names = {},
      why = e => (e instanceof TypeError || e.name === 'AbortError' || e.name === 'TimeoutError' || /^HTTP /.test(e.message) ? L('servise ulaşılamadı', 'service unreachable') : e.message);
    let ok = 0,
      same = 0;
    try {
      await World.refresh(true);
      const list = this.items().filter(x => x.type !== 'cash'),
        want = {};
      for (const x of list) {
        const k = this.pxKey(x);
        if (!k) {
          if (!x.man || x.man.d < todayISO()) bad.push({ name: x.name, why: L('fiyatı elle girilir', 'price is entered by hand') });
          continue;
        }
        (names[k] ||= new Set()).add(x.name);
        want[k] = x;
      }
      const fail = (k, w) => [...names[k]].forEach(name => bad.push({ name, why: w })),
        put = (k, v) => {
          px[k] = { ...v, at: Date.now() };
          ok++;
        },
        keys = p => Object.keys(want).filter(k => k.startsWith(p));
      // Kripto: tek istekte hepsi
      const coins = keys('c:');
      if (coins.length) {
        let j = null,
          err = '';
        try {
          j = await this.getJSON('https://api.coingecko.com/api/v3/simple/price?' + new URLSearchParams({ ids: coins.map(k => k.slice(2)).join(','), vs_currencies: 'usd', include_last_updated_at: 'true' }));
        } catch (e) {
          err = why(e);
        }
        for (const k of coins) {
          const c = j?.[k.slice(2)];
          if (c?.usd > 0) put(k, { p: c.usd, d: c.last_updated_at > 0 ? new Date(c.last_updated_at * 1000).toISOString().slice(0, 10) : day, cur: 'USD' });
          else if (j || !want[k].tick || !this.cfg('eodhd')) fail(k, err || none);
          else
            try {
              const r = this.lastOf(await this.eodhd('s=' + encodeURIComponent(want[k].tick + '-USD.CC'), 1), 'date', 'close');
              r ? put(k, { ...r, cur: 'USD' }) : fail(k, none);
            } catch (e) {
              fail(k, why(e));
            }
        }
      }
      // Madenler: ons/dolar gelir, grama çevrilir
      const metals = keys('m:'),
        spot = metals.some(k => ['m:XAU', 'm:XAG'].includes(k)) ? await this.getJSON('https://xaus.com/api/v1/spot').catch(() => null) : null;
      for (const k of metals)
        try {
          let r = null;
          const m = k.slice(2);
          if (m === 'XAU' || m === 'XAG') {
            const p = +(m === 'XAU' ? spot?.spot_usd_oz : spot?.silver_usd_oz),
              g = m === 'XAU' && ExtraData.goldLast();
            r = p > 0 ? { p, d: day } : g ? { d: g[0], p: g[1] } : null;
            if (!r && !spot) throw new TypeError();
          } else {
            const j = await this.getJSON('https://xaus.com/api/v1/chart?symbol=' + { XPT: 'platinum', XPD: 'palladium' }[m] + '&range=1mo');
            r = this.lastOf((j.points || []).map(x => ({ d: x.t > 0 ? new Date(x.t * 1000).toISOString() : '', p: x.c })), 'd', 'p');
          }
          r ? put(k, { p: r.p / OZ_G, d: r.d, cur: 'USD' }) : fail(k, none);
        } catch (e) {
          fail(k, why(e));
        }
      // Hisse: aynı sembol aynı gün ikinci kez sorulmaz (bulunamadıysa da)
      for (const k of keys('e:')) {
        const got = this.doc.px[k];
        if (got && new Date(got.at).toISOString().slice(0, 10) === day) {
          same++;
          continue;
        }
        if (this.doc.miss[k] === day) {
          fail(k, none);
          continue;
        }
        try {
          const ex = want[k].ex,
            r = this.lastOf(await this.eodhd('s=' + encodeURIComponent(k.slice(2)), 1), 'date', 'close');
          if (r) put(k, { d: r.d, p: IN_CENTS.includes(ex) ? r.p / 100 : r.p, cur: WORLD[Object.keys(EXCHANGES).find(c => EXCHANGES[c].includes(ex))].cur });
          else throw Object.assign(Error(none), { status: 404 });
        } catch (e) {
          if (e.status === 404) await this.change(d => (d.miss[k] = day));
          fail(k, why(e));
        }
      }
      // Emtia: aylık rakam, sorgusu 5 hak; haftada birden sık sorulmaz
      for (const k of keys('k:')) {
        if (Date.now() - (this.doc.px[k]?.at || 0) < 7 * 864e5) {
          same++;
          continue;
        }
        try {
          const j = await this.eodhd('k=' + k.slice(2), 5),
            r = this.lastOf(j?.data, 'date', 'value'),
            unit = String(j?.meta?.unit || '').slice(0, 60),
            cents = /\bcents?\b/i.test(unit);
          r ? put(k, { d: r.d, p: cents ? r.p / 100 : r.p, cur: 'USD', unit: unit.replace(/\b(US\s*)?(cents?|dollars?)\b/i, 'USD') }) : fail(k, none);
        } catch (e) {
          fail(k, why(e));
        }
      }
      await this.change(d => {
        Object.assign(d.px, px);
        for (const [k, v] of Object.entries(d.miss)) if (v !== day) delete d.miss[k];
        d.cfg.pxAt = { v: day, at: Date.now() };
      });
      return { ok, same, bad };
    } finally {
      this.busy = false;
    }
  },
};
