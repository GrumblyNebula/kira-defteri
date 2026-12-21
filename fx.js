/* Üç para birimi (v0.3.0): her gerçekleşen kayıt, kendi gününün kurlarını saklar.
   t.fx = { d: kurun tarihi, USD: 1 USD kaç AUD, TRY: 1 TL kaç AUD } (değerlemelerdeki "rates" ile aynı biçim).
   Böylece bir kayıt TRY, USD ve AUD olarak her ekranda aynı rakamı verir. Kur sonradan düzeltilirse tek yerden düzelir. */
'use strict';
const FX = {
  CURS: ['TRY', 'USD', 'AUD'],
  SYMBOL: { TRY: '₺', USD: '$', AUD: 'A$' },
  /** AUD tabanlı kurlarla çevir: rates = {USD, TRY} (AUD = 1) */
  conv(amount, from, to, rates) {
    if (amount == null || !Number.isFinite(amount)) return null;
    if (from === to) return amount;
    const r = { AUD: 1, ...(rates || {}) };
    if (!(r[from] > 0) || !(r[to] > 0)) return null;
    return Money.round((amount * r[from]) / r[to]);
  },
  /** O günün kurları (çevrimdışıysa null) */
  async ratesOn(date) {
    if (!Mortgage.valid(date) || date > addDays(todayISO(), 1)) return null;
    try {
      const d = await Rates.forDay(date);
      return d?.USD > 0 && d?.TRY > 0 ? { d: d.date, USD: d.USD, TRY: d.TRY } : null;
    } catch {
      return null;
    }
  },
  /** {TRY, USD, AUD} karşılıkları; kur yoksa null değerler */
  async all(amount, cur, date) {
    const r = await this.ratesOn(date);
    return Object.fromEntries(this.CURS.map(c => [c, r ? this.conv(amount, cur, c, r) : c === cur ? amount : null]));
  },
  /** Kaydın başka para birimindeki karşılığı (kayıtta saklanan kurla) */
  of(t, to) {
    if (!t || t.amount == null) return null;
    if (t.currency === to) return t.amount;
    if (t.fx) return this.conv(t.amount, t.currency, to, t.fx);
    if (to === 'AUD' && t.rate) return Money.round(t.amount * t.rate);
    return null;
  },
  /** Kur damgası gerekiyor mu: gerçekleşmiş, tarihi geçmiş ve kuru yok / eskimiş */
  needs(t) {
    return (
      t &&
      !t.deleted &&
      !t.pending &&
      Number.isFinite(t.amount) &&
      Mortgage.valid(t.date) &&
      t.date <= todayISO() &&
      (!t.fx || t.fx.on !== t.date || t.fx.cur !== t.currency)
    );
  },
  _timer: null,
  _busy: false,
  /** Arka planda eksik kurları tamamla (kaydı beklemez; çevrimdışıysa sonra tekrar dener) */
  schedule(ms = 1500) {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.backfill(), ms);
  },
  async backfill() {
    if (this._busy || !DB.db) return 0;
    this._busy = true;
    let n = 0;
    try {
      const todo = (await DB.all('tx')).filter(t => this.needs(t)).sort((a, b) => a.date.localeCompare(b.date));
      const byDate = new Map();
      for (const t of todo) {
        if (!byDate.has(t.date)) byDate.set(t.date, await this.ratesOn(t.date));
        const r = byDate.get(t.date);
        if (!r) continue;
        // updatedAt değişmez: diğer cihaz da kendi kurunu damgalar, düzenlemeleri ezmeyiz
        await DB.put('tx', { ...t, fx: { on: t.date, cur: t.currency, d: r.d, USD: r.USD, TRY: r.TRY } });
        n++;
      }
      if (n) {
        await loadAll();
        render();
      }
    } finally {
      this._busy = false;
    }
    return n;
  },
};
/** Ana para birimi büyük, diğer ikisi küçük: "2.400.000,00 ₺ · ≈ 74.000 $ · ≈ 112.000 A$" */
function fxTripleHTML(amount, cur, vals, { round = true } = {}) {
  const fmt = (v, c) => (v == null ? '—' : round ? fmtMoney(Math.round(v), c).replace(/[,.]00(?=\D*$)/, '') : fmtMoney(v, c));
  const others = FX.CURS.filter(c => c !== cur)
    .map(c => (vals?.[c] == null ? '' : `≈ ${fmt(vals[c], c)}`))
    .filter(Boolean)
    .join(' · ');
  return `<span class="fx-main">${fmtMoney(amount, cur)}</span>${others ? `<span class="fx-others">${others}</span>` : ''}`;
}
/** [data-fx] öğelerini doldur: data-amount, data-cur, data-date (yoksa bugün) → diğer iki para birimi */
async function fillFx(root = document) {
  for (const el of $$('[data-fx]', root)) {
    const amount = Number(el.dataset.amount),
      cur = el.dataset.cur,
      date = el.dataset.date || todayISO();
    if (!Number.isFinite(amount) || !cur) continue;
    const v = await FX.all(amount, cur, date);
    const parts = FX.CURS.filter(c => c !== cur && v[c] != null).map(c => '≈ ' + fmtMoney(Math.round(v[c]), c).replace(/[,.]00(?=\D*$)/, ''));
    el.textContent = parts.length ? parts.join(' · ') + (el.dataset.label ? ' ' + el.dataset.label : '') : L('Kur alınamadı', 'No exchange rate');
  }
}
const fxSpan = (amount, cur, date = '', label = '') =>
  `<span class="fx-others" data-fx data-amount="${esc(amount)}" data-cur="${esc(cur)}" data-date="${esc(date)}" data-label="${esc(label)}"></span>`;
