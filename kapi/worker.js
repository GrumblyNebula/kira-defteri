/* Giriş kapısı (Cloudflare Worker).
   - Kod girilmeden uygulamanın hiçbir dosyası verilmez; yalnız ana ekran simgeleri açıktır.
   - Kodlar Cloudflare'de gizli değişkendir: KOD_1, KOD_2 … (en az 8 karakter). Burada ya da depoda yazmaz.
   - Doğru kod cihaza imzalı bir çerez bırakır; cihaz bir daha sormaz. Bir kodu değiştirmek yalnız o kodla girmiş cihazları çıkarır.
   - 3 yanlış denemede o internet adresi (IP) 24 saat kod deneyemez. Girmiş cihazlar bundan etkilenmez.
   - /kopru: tarayıcının doğrudan okuyamadıklarını okur: pCloud dosyaları (/read) ve EODHD fiyatları (/fiyat).
     Kaydetmez, günlük tutmaz; anahtarlar istekle gelir, burada durmaz. */
import { DurableObject } from 'cloudflare:workers';

const MAX_TRIES = 3;
const BLOCK_MS = 24 * 3600e3;
const COOKIE = '__Host-kapi';
const COOKIE_DAYS = 400; // tarayıcıların izin verdiği en uzun süre; her kullanımda uzar
const RENEW_MS = 7 * 86400e3;
const MIN_CODE = 8;
const PUBLIC = /^\/icons\/(apple-touch-icon|icon-192|icon-512|icon-maskable-512|app\/[a-z]+-[a-z]+)\.png$/;
const PCLOUD = ['api.pcloud.com', 'eapi.pcloud.com'];
const enc = new TextEncoder();

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
/** İçeriği ele vermeden eşitlik: iki taraf da sabit uzunlukta özet */
const same = (a, b) => {
  let d = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i % b.length);
  return d === 0;
};
const clean = v => String(v ?? '').normalize('NFKC').trim();
/** [{slot, code}]; kısa kodlar hiç kabul edilmez */
const codesOf = env =>
  Object.keys(env)
    .filter(k => /^KOD_\d{1,2}$/.test(k) && typeof env[k] === 'string' && clean(env[k]).length >= MIN_CODE)
    .sort()
    .map(k => ({ slot: k.slice(4), code: clean(env[k]) }));

/** Tek sınıf, iki iş: "anahtar" adlı nesne imza anahtarını saklar; IP başına bir nesne yanlış denemeleri sayar */
export class Kapi extends DurableObject {
  async key() {
    let k = await this.ctx.storage.get('key');
    if (!k) {
      k = hex(crypto.getRandomValues(new Uint8Array(32)));
      await this.ctx.storage.put('key', k);
    }
    return k;
  }
  /** Denemeyi sayar. Hak önce düşülür, doğru kodda geri verilir: aynı anda gelen istekler sınırı aşamaz */
  async attempt(ok) {
    const now = Date.now(),
      s = (await this.ctx.storage.get('s')) || { n: 0, until: 0 };
    if (s.until > now) return { ok: false, blocked: s.until };
    if (ok) {
      await this.ctx.storage.deleteAll();
      return { ok: true };
    }
    const n = (s.until ? 0 : s.n) + 1,
      until = n >= MAX_TRIES ? now + BLOCK_MS : 0;
    await this.ctx.storage.put('s', { n, until });
    // Yanlış sayısı da 24 saat sonra silinir
    await this.ctx.storage.setAlarm(now + BLOCK_MS);
    return { ok: false, blocked: until, left: MAX_TRIES - n };
  }
  async blocked() {
    const s = await this.ctx.storage.get('s');
    return s?.until > Date.now() ? s.until : 0;
  }
  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}

let signKey = null;
async function signer(env) {
  signKey ||= await env.KAPI.get(env.KAPI.idFromName('anahtar')).key();
  return signKey;
}
async function sign(env, text) {
  const k = await crypto.subtle.importKey('raw', enc.encode(await signer(env)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(text)));
}
/** Çerez: sıra.verildiğiAn.imza — imzaya kodun özeti de girer, kod değişince eski çerez geçmez */
async function ticket(env, c, now = Date.now()) {
  const body = `${c.slot}.${now}`;
  return `${COOKIE}=${body}.${await sign(env, `${body}.${await sha(c.code)}`)}; Path=/; Max-Age=${COOKIE_DAYS * 86400}; Secure; HttpOnly; SameSite=Lax`;
}
/** Geçerliyse {code, at} */
async function visitor(request, env, codes) {
  const raw = (request.headers.get('Cookie') || '').split(/;\s*/).find(x => x.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1),
    m = /^(\d{1,2})\.(\d{13})\.([0-9a-f]{64})$/.exec(raw || '');
  if (!m) return null;
  const c = codes.find(x => x.slot === m[1]),
    at = +m[2];
  if (!c || at > Date.now() + 60000 || Date.now() - at > COOKIE_DAYS * 86400e3) return null;
  return same(m[3], await sign(env, `${m[1]}.${m[2]}.${await sha(c.code)}`)) ? { c, at } : null;
}
/** IPv6'da ev ağı /64'tür: son yarısını değiştirmek yeni hak vermesin */
function network(ip) {
  if (!ip.includes(':')) return ip;
  if (/^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(ip)) return ip.slice(7);
  const [a, b = ''] = ip.toLowerCase().split('::'),
    left = a ? a.split(':') : [],
    right = b ? b.split(':') : [],
    full = ip.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return full.slice(0, 4).map(x => x.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}
async function counter(request, env, codes) {
  // Kodlar değişince sayaçlar da sıfırlanır: kendini kilitleyen kişi kodu değiştirip açabilir
  const id = await sign(env, `ip|${network(request.headers.get('CF-Connecting-IP') || 'yok')}|${await sha(codes.map(c => c.code).join('\n'))}`);
  return env.KAPI.get(env.KAPI.idFromName('ip:' + id));
}

const SAFE = {
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Strict-Transport-Security': 'max-age=31536000',
};
function gate(status, message = '', { form = true, retry = 0 } = {}) {
  const html = `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="robots" content="noindex"><meta name="apple-mobile-web-app-capable" content="yes"><title>Giriş</title><link rel="apple-touch-icon" href="/icons/apple-touch-icon.png"><style>
:root{color-scheme:light dark;--bg:#f3f6f4;--card:#fff;--ink:#17322b;--soft:#52665f;--go:#17634f;--bad:#a3271d;--line:#8aa097}
@media(prefers-color-scheme:dark){:root{--bg:#101a17;--card:#18251f;--ink:#e6efeb;--soft:#a9bab3;--go:#2f8a6f;--bad:#ff9c8f;--line:#5d736a}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:20px;background:var(--bg);color:var(--ink);font:17px/1.5 system-ui,-apple-system,sans-serif}
main{width:100%;max-width:360px;background:var(--card);border-radius:18px;padding:26px 22px}h1{font-size:22px;margin:0 0 6px}p{margin:0 0 16px;color:var(--soft);font-size:15px}
label{display:block;font-size:14px;margin-bottom:6px}input,button{width:100%;font:inherit;border-radius:12px;padding:13px 14px}input{border:1px solid var(--line);background:transparent;color:inherit}button{margin-top:12px;border:0;background:var(--go);color:#fff;font-weight:600;cursor:pointer}
:focus-visible{outline:3px solid var(--go);outline-offset:2px}.bad{color:var(--bad);font-weight:600}</style></head><body><main><h1>Giriş kodu</h1>${message ? `<p class="bad" role="alert">${message}</p>` : form ? '<p>Bu cihazda bir kez sorulur.</p>' : ''}${form ? '<form method="post" action="/giris"><label for="k">Kod</label><input id="k" name="kod" type="password" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="200" required autofocus><button>Aç</button></form>' : ''}</main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      ...SAFE,
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      ...(retry ? { 'Retry-After': String(Math.ceil((retry - Date.now()) / 1000)) } : {}),
    },
  });
}
const blockedPage = until => {
  const h = Math.max(1, Math.ceil((until - Date.now()) / 3600e3));
  return gate(429, `Çok fazla yanlış deneme. Bu internet bağlantısından yaklaşık ${h} saat sonra tekrar denenebilir.`, { form: false, retry: until });
};

async function login(request, env, url, codes) {
  if (request.headers.get('Origin') !== url.origin) return gate(403, 'İstek bu sayfadan gelmedi. Sayfayı yenile.');
  const len = +(request.headers.get('Content-Length') || 0);
  if (!(len > 0 && len < 4096)) return gate(400, 'Kod okunamadı.');
  let typed = '';
  try {
    typed = clean((await request.formData()).get('kod'));
  } catch {
    return gate(400, 'Kod okunamadı.');
  }
  if (!typed) return gate(400, 'Kodu yaz.');
  const t = await sha(typed);
  let hit = null;
  for (const c of codes) if (same(t, await sha(c.code))) hit = c;
  const z = await (await counter(request, env, codes)).attempt(!!hit);
  if (z.ok) return new Response(null, { status: 303, headers: { ...SAFE, Location: '/', 'Set-Cookie': await ticket(env, hit), 'Cache-Control': 'no-store' } });
  return z.blocked ? blockedPage(z.blocked) : gate(401, `Kod yanlış. ${z.left} hakkın kaldı.`);
}

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...SAFE, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
/** ?s=ABC.US günlük kapanış (1 hak) · ?k=WTI aylık emtia (5 hak) */
async function price(request, url) {
  const key = request.headers.get('X-Anahtar') || '',
    s = url.searchParams.get('s') || '',
    k = url.searchParams.get('k') || '';
  if (!/^[A-Za-z0-9._-]{8,80}$/.test(key) || (s ? !/^[A-Z0-9][A-Z0-9.-]{0,24}\.[A-Z]{1,6}$/.test(s) : !/^[A-Z_]{2,40}$/.test(k))) return json({ error: 'bad request' }, 400);
  const from = new Date(Date.now() - 14 * 86400e3).toISOString().slice(0, 10),
    q = new URLSearchParams(s ? { from, order: 'd', fmt: 'json' } : { interval: 'monthly' });
  q.set('api_token', key);
  let r;
  try {
    r = await fetch(`https://eodhd.com/api/${s ? 'eod/' + encodeURIComponent(s) : 'commodities/historical/' + k}?${q}`, { redirect: 'manual', signal: AbortSignal.timeout(8000) });
  } catch {
    return json({ error: 'servis yanıt vermedi' }, 502);
  }
  if (!r.ok) return json({ error: 'servis ' + r.status }, [401, 402, 403, 404, 429].includes(r.status) ? r.status : 502);
  try {
    return json(await r.json());
  } catch {
    return json({ error: 'yanıt okunamadı' }, 502);
  }
}
async function bridge(request, url) {
  if (request.method !== 'GET') return json({ error: 'method' }, 405);
  if (url.pathname === '/kopru/ping') return json({ ok: true });
  if (url.pathname === '/kopru/fiyat') return price(request, url);
  if (url.pathname !== '/kopru/read') return json({ error: 'not found' }, 404);
  const host = url.searchParams.get('host'),
    fileid = url.searchParams.get('fileid') || '',
    auth = request.headers.get('Authorization') || '',
    token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!PCLOUD.includes(host) || !/^\d+$/.test(fileid) || !token) return json({ error: 'bad request' }, 400);
  const link = await (await fetch(`https://${host}/getfilelink?fileid=${fileid}&access_token=${encodeURIComponent(token)}`)).json();
  if (link.result !== 0) return json({ error: `pCloud ${link.result}: ${link.error}` }, 502);
  const from = link.hosts?.[0];
  if (!from || !/^[a-z0-9.-]+\.pcloud\.com$/i.test(from)) return json({ error: 'unexpected host' }, 502);
  const file = await fetch(`https://${from}${link.path}`);
  if (!file.ok) return json({ error: 'download ' + file.status }, 502);
  return new Response(file.body, { headers: { ...SAFE, 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url),
      codes = codesOf(env);
    if (url.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(url.hostname)) return Response.redirect('https://' + url.host + url.pathname, 301);
    if (url.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n', { headers: SAFE });
    if (PUBLIC.test(url.pathname) && ['GET', 'HEAD'].includes(request.method)) return env.ASSETS.fetch(request);
    if (!codes.length) return gate(503, 'Giriş kodu henüz tanımlanmamış. Cloudflare’de KOD_1 gizli değişkenini ekle (en az 8 karakter).', { form: false });
    const who = await visitor(request, env, codes);
    if (!who) {
      if (url.pathname === '/giris' && request.method === 'POST') return login(request, env, url, codes);
      const until = await (await counter(request, env, codes)).blocked();
      return until ? blockedPage(until) : gate(401);
    }
    if (url.pathname === '/giris') return Response.redirect(url.origin + '/', 303);
    if (url.pathname.startsWith('/kopru/')) {
      try {
        return await bridge(request, url);
      } catch {
        return json({ error: 'pCloud yanıt vermedi' }, 502);
      }
    }
    if (!['GET', 'HEAD'].includes(request.method)) return json({ error: 'method' }, 405);
    const file = await env.ASSETS.fetch(request),
      out = new Response(file.body, file);
    for (const [k, v] of Object.entries(SAFE)) out.headers.set(k, v);
    out.headers.set('Cache-Control', 'private, no-cache');
    if (Date.now() - who.at > RENEW_MS) out.headers.append('Set-Cookie', await ticket(env, who.c));
    return out;
  },
};
