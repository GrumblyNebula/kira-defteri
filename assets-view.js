/* Varlıklarım ekranları (v0.51.0). Veri ve hesap assets.js'te.
   S.invTab 'varlik' = özet · S.invC = açık tür ('home', 'cash', 'stock', 'crypto', 'metal', 'comm') */
'use strict';
const AS_TYPE = {
  home: ['Gayrimenkul|Property', '#2f7ed8'],
  cash: ['Nakit ve mevduat|Cash and deposits', '#2a9d6f'],
  stock: ['Hisse|Stocks', '#8a63d2'],
  crypto: ['Kripto|Crypto', '#e07b39'],
  metal: ['Kıymetli maden|Precious metals', '#c9a227'],
  comm: ['Emtia|Commodities', '#7b8794'],
};
const AS_SUB = { demand: 'Vadesiz|Everyday account', term: 'Vadeli mevduat|Term deposit', offset: 'Offset hesabı|Offset account' };
const AS_NEW = { cash: 'Hesap ekle|Add account', stock: 'Hisse ekle|Add stock', crypto: 'Kripto ekle|Add crypto', metal: 'Maden ekle|Add metal', comm: 'Emtia ekle|Add commodity' };
const allCurs = () => [...new Set(World.order(true).map(k => WORLD[k].cur))];
const asBase = () => (allCurs().includes(store('assetBase')) ? store('assetBase') : 'USD');
/** Büyük tutarlarda kuruş yazılmaz */
const asMoney = (v, cur) => (v == null ? '—' : `${v.toLocaleString(I18N.locale(), Math.abs(v) >= 1000 ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\u00a0${CURS[cur]?.sym || cur}`);
const asNum = v => v.toLocaleString(I18N.locale(), { maximumFractionDigits: 8 });
const asPct = r => (r > 0 && r < 0.0005 ? L('%0,1’den az', 'under 0.1%') : '%' + (r * 100).toLocaleString(I18N.locale(), { maximumFractionDigits: r < 0.1 ? 1 : 0 }));
const asCountry = c => (c ? `<span class="flag" aria-hidden="true">${World.flag(c)}</span> ${esc(World.name(c))}` : `<span class="flag" aria-hidden="true">🌐</span> ${L('Ülkesiz', 'No country')}`);
/** Miktar ve birim fiyat: tek ayraç her zaman ondalıktır (0,125 · 1,5); tutarlarda parseAmount kullanılır */
const qtyNum = v => {
  const s = String(v ?? '').trim().replace(/\s/g, '');
  return /^\d+(?:[.,]\d+)?$/.test(s) ? Number(s.replace(',', '.')) : parseAmount(s);
};
/** "100.000" ve "100,000" yüz bindir; okunan tutar kutunun altında yazar */
const sumNum = v => {
  const s = String(v ?? '').trim().replace(/\s/g, '');
  return /^[1-9]\d{0,2}[.,]\d{3}$/.test(s) ? Number(s.replace(/[.,]/, '')) : parseAmount(s);
};
/** Birim fiyatta dilin kendi binlik işareti geçerlidir: Türkçede 1.250 bin iki yüz elli, 1,250 bir virgül yirmi beş */
const priceNum = v => {
  const s = String(v ?? '').trim().replace(/\s/g, ''),
    bin = I18N.lang === 'en' ? /^[1-9]\d{0,2},\d{3}$/ : /^[1-9]\d{0,2}\.\d{3}$/;
  return bin.test(s) ? Number(s.replace(/[.,]/, '')) : qtyNum(s);
};
const asAgo = d => {
  const n = daysBetween(d, todayISO());
  return n <= 0 ? L('bugün', 'today') : n === 1 ? L('dün', 'yesterday') : L(`${n} gün önce`, `${n} days ago`);
};

/** Halka: dilimler arası boşluk zemin rengindedir; adlar ve yüzdeler yandaki listede yazar */
function asRing(parts, mid, sub) {
  const r = 62,
    c = 2 * Math.PI * r,
    total = parts.reduce((s, p) => s + p.v, 0);
  let at = 0;
  const arcs = total
    ? parts.map(p => {
        const len = (p.v / total) * c,
          gap = parts.length > 1 ? Math.min(2.5, len / 3) : 0,
          a = `<circle cx="80" cy="80" r="${r}" fill="none" stroke="${p.col}" stroke-width="22" stroke-dasharray="${Math.max(0.5, len - gap).toFixed(2)} ${c.toFixed(2)}" stroke-dashoffset="${(-at).toFixed(2)}" transform="rotate(-90 80 80)"/>`;
        at += len;
        return a;
      })
    : [`<circle cx="80" cy="80" r="${r}" fill="none" stroke="var(--line)" stroke-width="22"/>`];
  return `<div class="as-ring"><svg viewBox="0 0 160 160" role="img" aria-label="${esc(parts.map(p => `${p.name} ${asPct(p.v / total)}`).join(', ') || L('Varlık yok', 'No assets'))}">${arcs.join('')}</svg><div><small>${sub}</small><b>${mid}</b></div></div>`;
}

function assetsView() {
  const c = AS_TYPE[S.invC] ? S.invC : '',
    y = window.scrollY,
    again = $('#asBox')?.dataset.k === 'a' + c;
  $('#view').innerHTML = `${invHeadHTML(c ? mt(AS_TYPE[c][0]) : invName('varlik'))}<div id="asBox" data-k="a${c}"></div>`;
  bindInvHead();
  const box = $('#asBox');
  if (!World.st || !Assets._loaded) {
    box.innerHTML = `<p class="muted">${L('Yükleniyor…', 'Loading…')}</p>`;
    Promise.all([World.load(), Assets.load()]).then(() => box.isConnected && render(), console.warn);
    return;
  }
  if (c && c !== 'home' && !Assets.doc) {
    S.invC = '';
    return assetsView();
  }
  c ? assetType(c, box) : assetHome(box);
  if (again) window.scrollTo(0, y);
  World.refresh().then(got => got && box.isConnected && softRender(), console.warn);
}

const baseSelect = () => `<label class="fld as-base"><span>${L('Para birimi', 'Currency')}</span><select class="sel" id="asBase" data-no-i18n>${allCurs().map(x => `<option ${x === asBase() ? 'selected' : ''}>${x}</option>`).join('')}</select></label>`;
const bindBase = () =>
  ($('#asBase').onchange = e => {
    store('assetBase', e.target.value);
    render();
  });
const missLine = miss => (miss.length ? `<p class="small muted">${L('Değeri, fiyatı ya da kuru olmadığı için toplamda yok:', 'Left out because the value, price or rate is missing:')} <span data-no-i18n>${esc([...new Set(miss)].join(', '))}</span></p>` : '');

function assetHome(box) {
  const st = Assets.state(),
    cur = asBase(),
    z = Assets.sum(cur),
    row = (k, v) => `<button type="button" class="wv-row as-row" data-at="${k}"><i class="as-dot" style="background:${AS_TYPE[k][1]}"></i><span><b>${mt(AS_TYPE[k][0])}</b>${v ? `<small>${asMoney(v, cur)}</small>` : `<small>${L('Kayıt yok', 'Nothing yet')}</small>`}</span><span class="wv-v"><b>${z.total && v ? asPct(v / z.total) : ''}</b></span><i aria-hidden="true">›</i></button>`;
  if (st !== 'open') {
    box.innerHTML = `${st === 'new' ? setupHTML() : lockedHTML()}<section class="card wv-list">${row('home', z.by.home?.v)}</section>`;
    st === 'new' ? bindSetup(box) : bindLocked(box);
  } else {
    const kinds = Object.keys(AS_TYPE),
      parts = kinds.filter(k => z.by[k]?.v > 0).map(k => ({ v: z.by[k].v, col: AS_TYPE[k][1], name: mt(AS_TYPE[k][0]) })),
      at = Assets.doc.cfg.pxAt?.at;
    box.innerHTML = `<section class="card">${asRing(parts, asMoney(z.net, cur), L('Net varlık', 'Net worth'))}
      <div class="as-totals"><div><span>${L('Varlıklar', 'Assets')}</span><b>${asMoney(z.total, cur)}</b></div><div><span>${L('Borçlar', 'Debts')}</span><b>${z.debt ? '−' : ''}${asMoney(z.debt, cur)}</b></div></div>${missLine(z.miss)}${baseSelect()}</section>
      <section class="card wv-list">${kinds.map(k => row(k, z.by[k]?.v)).join('')}</section>
      <p class="small muted">${L('Yüzdeler, borç düşülmeden önceki toplam varlığa göredir. Türe dokununca ülke ülke payı görürsün.', 'Percentages are of total assets before debts. Tap a type for its share by country.')}</p>
      <button type="button" class="btn primary block" id="asPx" ${Assets.busy ? 'disabled' : ''}>${Assets.busy ? L('Güncelleniyor…', 'Updating…') : L('Fiyatları güncelle', 'Update prices')}</button>
      <p class="small muted as-mid">${at ? `${L('Son güncelleme', 'Last update')}: ${new Date(at).toLocaleString(I18N.locale(), { dateStyle: 'short', timeStyle: 'short' })}` : L('Henüz güncellenmedi', 'Not updated yet')}${Assets.cfg('eodhd') ? ` · EODHD ${Assets.used()}/${Assets.LIMIT}` : ''}</p>
      <button type="button" class="btn block" id="asSet">${L('Parola, adlar ve fiyat anahtarı', 'Passwords, names and price key')}</button>`;
    bindBase();
    $('#asSet').onclick = assetSettings;
    $('#asPx').onclick = updatePrices;
  }
  $$('[data-at]', box).forEach(b => (b.onclick = () => openInv('varlik', b.dataset.at)));
}

async function updatePrices() {
  const run = Assets.refresh();
  render();
  try {
    const r = await run;
    if (!r) return;
    if (!r.bad.length) return toast(r.ok || r.same ? L(`Fiyatlar güncel (${r.ok + r.same})`, `Prices are up to date (${r.ok + r.same})`) : L('Fiyatı çekilecek varlık yok', 'Nothing to fetch'), 4000);
    openModal(
      `<h3>${L('Güncellenemeyenler', 'Not updated')}</h3><p class="small muted">${r.ok + r.same ? L(`${r.ok + r.same} fiyat güncel. Aşağıdakilerde son bilinen fiyat kullanılıyor.`, `${r.ok + r.same} prices are up to date. The ones below keep their last known price.`) : L('Aşağıdakilerde son bilinen fiyat kullanılıyor.', 'These keep their last known price.')}</p>
      <div class="card list">${r.bad.map(b => `<div class="spread as-bad"><b data-no-i18n>${esc(b.name)}</b><span class="small muted">${esc(b.why)}</span></div>`).join('')}</div><div class="row" style="justify-content:flex-end"><button class="btn primary" id="asOk">${L('Tamam', 'OK')}</button></div>`,
      el => ($('#asOk', el).onclick = closeModal),
    );
  } catch (e) {
    toast(L('Fiyatlar güncellenemedi: ', 'Prices not updated: ') + e.message, 5000);
  } finally {
    if (S.view === 'yatirim' && S.invTab === 'varlik') render();
  }
}

/* ---------- Tür sayfası ---------- */
function assetType(k, box) {
  const cur = asBase(),
    z = Assets.sum(cur),
    t = z.by[k] || { v: 0, c: {} },
    shares = Object.entries(t.c).sort(([, a], [, b]) => b - a),
    sub = x => {
      const o = x.owner === 'joint' ? '' : ' · ' + esc(ownerName(x.owner));
      if (x.type === 'cash') {
        const b = x.bal.at(-1),
          m = x.sub === 'term' && Assets.term(x);
        return m ? `${m.late ? `<b class="late">${L('Vadesi doldu', 'Matured')}</b>` : L('Vade', 'Matures')} ${fmtDate(m.to)} · %${inTxt(x.term.rate)}${o}` : `${mt(AS_SUB[x.sub] || AS_SUB.demand)} · ${b ? asAgo(b.d) : '—'}${o}`;
      }
      const p = Assets.price(x);
      return `${asNum(Assets.qty(x))} ${x.type === 'metal' ? L('gram', 'grams') : x.type === 'comm' ? '' : L('adet', 'units')} · ${p ? `${fxNum(p.p)} ${p.cur}, ${asAgo(p.d)}` : `<b class="late">${L('fiyat yok', 'no price')}</b>`}${o}`;
    },
    gain = x => {
      const w = Assets.worth(x),
        v = w && Assets.conv(w.v, w.cur, x.cur),
        cost = x.type === 'cash' ? null : Assets.cost(x);
      if (v == null || !(cost > 0)) return '';
      const g = v - cost;
      return `<small class="${g < 0 ? 'late' : 'as-up'}">${g < 0 ? '−' : '+'}${asMoney(Math.abs(g), x.cur)}</small>`;
    };
  const list =
    k === 'home'
      ? Assets.homes().map(h => ({ id: '', name: h.p.name, country: h.country, v: Assets.conv(h.v, h.cur, cur), html: `<button type="button" class="wv-row as-item" data-hp="${esc(h.p.id)}"><span class="flag" aria-hidden="true">${h.country ? World.flag(h.country) : ''}</span><span><b data-no-i18n>${esc(h.p.name)}</b><small>${h.v == null ? L('Değeri girilmemiş', 'No value entered') : `${L('Değer', 'Value')} ${fmtDate(h.at)}`}${h.debt > 0.5 ? ` · ${L('borç', 'debt')} ${asMoney(Assets.conv(h.debt, h.cur, cur), cur)}` : ''}</small></span><span class="wv-v"><b>${asMoney(Assets.conv(h.v, h.cur, cur), cur)}</b></span><i aria-hidden="true">›</i></button>` }))
      : Assets.items(k).map(x => {
          const w = Assets.worth(x),
            v = w && Assets.conv(w.v, w.cur, cur);
          return { v, html: `<button type="button" class="wv-row as-item" data-ai="${esc(x.id)}"><span class="flag" aria-hidden="true">${x.country ? World.flag(x.country) : '🌐'}</span><span><b data-no-i18n>${esc(x.name)}</b><small>${sub(x)}</small></span><span class="wv-v"><b>${asMoney(v, cur)}</b>${w && w.cur !== cur ? `<small>${asMoney(w.v, w.cur)}</small>` : ''}${gain(x)}</span><i aria-hidden="true">›</i></button>` };
        });
  list.sort((a, b) => (b.v ?? -1) - (a.v ?? -1));
  box.innerHTML = `<section class="card"><div class="as-head"><b>${asMoney(t.v, cur)}</b><span class="muted">${z.total ? L(`Toplam varlığın ${asPct(t.v / z.total)} kadarı`, `${asPct(t.v / z.total)} of all assets`) : ''}</span></div>
    ${shares.map(([c, v]) => `<div class="as-share"><span>${asCountry(c)}</span><b>${z.total ? asPct(v / z.total) : '—'}</b><small>${asMoney(v, cur)}</small><i><i style="width:${z.total ? Math.max(1, (v / z.total) * 100).toFixed(1) : 0}%;background:${AS_TYPE[k][1]}"></i></i></div>`).join('')}
    ${shares.length ? `<p class="small muted">${Assets.doc ? L('Yüzdeler bütün varlıkların içindeki paydır.', 'Percentages are shares of all assets.') : L('Öteki varlıklar kilitli; yüzdeler yalnız evlere göredir.', 'Other assets are locked; percentages cover homes only.')}</p>` : ''}${baseSelect()}</section>
    ${list.length ? `<section class="card wv-list">${list.map(x => x.html).join('')}</section>` : `<div class="card empty">${L('Henüz kayıt yok.', 'Nothing here yet.')}</div>`}
    ${k === 'home' ? `<button type="button" class="btn block" id="asHomes">${L('Evlerin geri ödemesi', 'Payback of the homes')}</button>` : `<button type="button" class="btn primary block" id="asAdd">${mt(AS_NEW[k])}</button>`}
    ${k === 'crypto' ? `<p class="small muted">${L('Kripto fiyatları', 'Crypto prices')}: <a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">CoinGecko</a></p>` : k === 'metal' ? `<p class="small muted">${L('Maden fiyatları', 'Metal prices')}: <a href="https://xaus.com" target="_blank" rel="noopener noreferrer">xaus.com</a>. ${L('Uluslararası fiyattır; kuyumcu fiyatı farklıdır.', 'These are international prices; a jeweller’s price differs.')}</p>` : ''}`;
  bindBase();
  $('#asHomes') && ($('#asHomes').onclick = () => openInv('evler'));
  $('#asAdd') && ($('#asAdd').onclick = () => assetForm(k));
  $$('[data-ai]', box).forEach(b => (b.onclick = () => openAsset(b.dataset.ai)));
  $$('[data-hp]', box).forEach(b => (b.onclick = () => openAmort(b.dataset.hp)));
}
/** Listeden ya da anımsatıcıdan */
function openAsset(id) {
  const x = Assets.items().find(x => x.id === id);
  if (x) return assetForm(x.type, x);
  openInv('varlik');
  if (Assets.doc) toast(L('Bu hesap artık yok.', 'This account no longer exists.'));
}

/* ---------- Varlık formu ---------- */
function assetForm(type, old = null) {
  const names = ownerNames(),
    asked = { c: S.formCountry || World.order()[0] },
    x = old || { id: uid(), type, name: '', owner: 'joint', country: type === 'crypto' ? '' : asked.c, cur: type === 'crypto' || type === 'comm' ? 'USD' : WORLD[asked.c].cur, sub: 'demand', every: 0, bal: [], lots: [], man: null, note: '', karat: 24, metal: 'XAU', code: type === 'comm' ? 'WTI' : '' },
    today = todayISO(),
    countries = Object.fromEntries([...World.order(true).filter(c => c !== 'EUR').map(c => [c, `${World.flag(c)} ${World.name(c)}`]), ['', `🌐 ${L('Ülkesiz', 'No country')}`]]),
    b = x.bal?.at(-1),
    F = (k, l, v, t) => `<div data-f="${k}">${field(k, l, v, t)}</div>`,
    loans = Object.fromEntries([['', L('Bağlı değil', 'Not linked')], ...D.loans.filter(l => !l.deleted && !l.closed && loanModel(l) === 'variable').map(l => [l.id, `${propById(l.propertyId)?.name || ''} · ${l.name}`])]);
  const where = `<div class="fields2">${F('asC', 'Ülke|Country', x.country, countries)}${F('asCur', type === 'cash' ? 'Para birimi|Currency' : 'Alış para birimi|Purchase currency', x.cur, Object.fromEntries(allCurs().map(c => [c, c])))}</div>`;
  const head = {
    cash: `${F('asSub', 'Tür|Type', x.sub, AS_SUB)}`,
    stock: `<div class="fields2">${F('asEx', 'Borsa|Exchange', x.ex || '', { '': '—' })}${F('asCode', 'Sembol (ör. ABC)|Ticker (e.g. ABC)', x.code || '', 'text')}</div>`,
    crypto: `${F('asCoin', 'Kripto|Crypto', COINS[x.coin] ? x.coin : x.coin ? '*' : 'bitcoin', { ...Object.fromEntries(Object.entries(COINS).map(([k, v]) => [k, v.split('|').reverse().join(' · ')])), '*': 'Başka…|Other…' })}<div class="fields2">${F('asCid', 'CoinGecko adı (ör. bitcoin)|CoinGecko id (e.g. bitcoin)', COINS[x.coin] ? '' : x.coin || '', 'text')}${F('asTick', 'Kısaltma (ör. BTC)|Symbol (e.g. BTC)', COINS[x.coin] ? '' : x.tick || '', 'text')}</div>`,
    metal: `<div class="fields2">${F('asMetal', 'Maden|Metal', x.metal, METALS)}${F('asKarat', 'Ayar|Karat', String(x.karat || 24), Object.fromEntries([24, 22, 21, 18, 14].map(k => ['' + k, '' + k])))}</div>`,
    comm: `${F('asComm', 'Emtia|Commodity', COMMS[x.code] ? x.code : '*', { ...COMMS, '*': 'Başka (fiyatı elle)|Other (price by hand)' })}<p class="small muted" id="asUnit"></p>`,
  }[type];
  const body =
    type === 'cash'
      ? `<section class="formgroup"><div class="fields2">${F('asBal', 'Bakiye|Balance', '')}${F('asBalD', 'Hangi günün bakiyesi|Balance date', today, 'date')}</div><p class="small as-echo" id="asEcho" aria-live="polite"></p><p class="small muted" id="asLast">${b ? `${L('Son girilen', 'Last entered')}: <b>${asMoney(b.v, x.cur)}</b>, ${fmtDate(b.d)}. ${L('Değişmediyse boş bırak.', 'Leave empty if unchanged.')}` : ''}</p>
        <div data-f="term"><div class="fields2">${field('asRate', 'Yıllık faiz (%)|Annual rate (%)', inTxt(x.term?.rate))}${field('asDays', 'Vade (gün)|Term (days)', x.term?.days ?? '', 'int')}</div>${field('asTax', 'Faizden kesilen vergi, stopaj (%)|Tax withheld on interest (%)', inTxt(x.term?.tax))}<label class="mlcheck"><input type="checkbox" id="ml_asAuto" ${x.term?.auto ? 'checked' : ''}> ${L('Vade dolunca aynı şartla yenilenir', 'Renews on the same terms at maturity')}</label><p class="small" id="asTerm" aria-live="polite"></p></div>
        <div data-f="loan">${field('asLoan', 'Hangi mortgage’ın offset hesabı|Offset for which mortgage', x.loanId || '', loans)}<p class="small muted">${L('Bakiye, mortgage ekranındaki offset kaydına da yazılır. Kredi kayıtları bu bölüm gibi şifreli değildir.', 'The balance is also written to the loan’s offset entries. Loan records are not encrypted like this section.')}</p></div>
        <div data-f="every">${field('asEvery', 'Kaç günde bir bakiye anımsatılsın? 0 = hiç|Remind me to update every … days. 0 = never', String(x.every || 0), 'int')}</div></section>
        ${x.bal?.length > 1 ? `<details class="formgroup"><summary>${L('Eski bakiyeler', 'Earlier balances')} (${x.bal.length})</summary>${[...x.bal].reverse().slice(0, 60).map(r => `<div class="spread ev-row"><span>${fmtDate(r.d)}</span><span class="row nowrap"><b>${asMoney(r.v, x.cur)}</b><button type="button" class="btn small" data-bdel="${r.d}" aria-label="${fmtDate(r.d)}: ${L('sil', 'remove')}">×</button></span></div>`).join('')}</details>` : ''}`
      : `<section class="formgroup"><h4>${L('Alımlar', 'Purchases')}</h4><div id="asLots"></div><p class="small as-echo" id="asEcho" aria-live="polite"></p><button type="button" class="btn small" id="asLotAdd">+ ${L('Alım ekle', 'Add purchase')}</button><p class="small muted">${L('Sattıysan kalan miktarı yaz. Alış fiyatını bilmiyorsan boş bırak.', 'If you sold some, enter what is left. Leave the purchase price empty if unknown.')}</p></section>
        <details class="formgroup" id="asManBox" ${x.man || !Assets.pxKey({ ...x, type }) ? 'open' : ''}><summary>${L('Güncel fiyatı elle gir', 'Enter the current price by hand')}</summary><div class="fields2">${field('asMan', type === 'metal' ? '1 gram saf maden|1 gram of pure metal' : 'Birim fiyat|Unit price', x.man ? inTxt(x.man.p) : '')}${field('asManD', 'Tarihi|Date', x.man?.d || today, 'date')}</div><p class="small muted">${L('Çekilen fiyatın günü daha yeniyse o kullanılır.', 'If a fetched price has a later date, that one is used.')}</p></details>`;
  openModal(
    `<h3 data-help="varlik">${old ? L('Varlığı düzenle', 'Edit asset') : mt(AS_NEW[type])}</h3><div class="mlform">${type === 'stock' ? where + head : head}
    ${F('asName', type === 'cash' ? 'Banka ya da hesap adı|Bank or account name' : 'Ad|Name', x.name, 'text')}
    ${type === 'stock' ? '' : where}
    ${F('asOwn', 'Sahibi|Owner', x.owner, { joint: L('Ortak', 'Joint'), o1: names.o1 || L('Kişi 1', 'Person 1'), o2: names.o2 || L('Kişi 2', 'Person 2') })}${body}
    ${F('asNote', 'Not (isteğe bağlı)|Note (optional)', x.note, 'text')}
    <div class="row formfoot">${old ? mb('asDel', 'Sil|Delete', 'danger') : ''}${mb('exit', 'Vazgeç|Cancel')}${mb('ok', 'Kaydet|Save', 'primary')}</div></div>`,
    el => {
      const show = (k, on) => $$(`[data-f="${k}"]`, el).forEach(e => e.classList.toggle('hidden', !on)),
        lots = (x.lots?.length ? x.lots : [{ d: today, q: '', p: null }]).map(l => ({ d: l.d || '', q: l.q === '' ? '' : inTxt(l.q), p: inTxt(l.p) }));
      let bal = [...(x.bal || [])],
        named = !!x.name;
      const readLots = () =>
        $$('[data-lot]', el).forEach((r, i) => {
          const [q, p, d] = $$('input', r).map(e => e.value);
          lots[i] = { q, p, d };
        });
      const lotSum = () => {
        readLots();
        const n = lots.map(l => [qtyNum(l.q), String(l.p).trim() ? priceNum(l.p) : null]).filter(([q]) => q > 0),
          q = n.reduce((t, [a]) => t + a, 0),
          known = n.every(([, p]) => p !== null && p >= 0);
        $('#asEcho', el).textContent = q ? `= ${asNum(q)}${known ? ` · ${L('toplam alış', 'total cost')} ${asMoney(n.reduce((t, [a, p]) => t + a * p, 0), mv('asCur'))}` : ''}` : '';
      };
      const drawLots = () => {
        $('#asLots', el).innerHTML = lots
          .map(
            (l, i) => `<div class="as-lot" data-lot="${i}"><label class="fld"><span>${type === 'metal' ? L('Gram', 'Grams') : L('Miktar', 'Quantity')}</span><input class="inp" inputmode="decimal" autocomplete="off" value="${esc(l.q)}"></label><label class="fld"><span>${L('Birim alış fiyatı', 'Unit cost')}</span><input class="inp" inputmode="decimal" autocomplete="off" value="${esc(l.p)}"></label><label class="fld"><span>${L('Alış tarihi', 'Date')}</span><input class="inp" type="date" value="${esc(l.d)}"></label>${lots.length > 1 ? `<button type="button" class="btn small" data-lotdel="${i}" aria-label="${L('Alımı kaldır', 'Remove purchase')}">×</button>` : ''}</div>`,
          )
          .join('');
        lotSum();
        $$('[data-lotdel]', el).forEach(
          b =>
            (b.onclick = () => {
              readLots();
              lots.splice(+b.dataset.lotdel, 1);
              drawLots();
            }),
        );
      };
      const termOf = () => ({ rate: parseAmount(mv('asRate')), days: +mv('asDays'), tax: mv('asTax').trim() ? parseAmount(mv('asTax')) : 0, auto: ml('asAuto').checked });
      const sync = e => {
        const c = mv('asC');
        if (e?.target?.id === 'ml_asC' && c) ml('asCur').value = type === 'crypto' || type === 'comm' ? mv('asCur') : WORLD[c].cur;
        if (type === 'cash') {
          const s = mv('asSub'),
            e0 = mv('asBal').trim() ? sumNum(mv('asBal')) : null;
          $('#asEcho', el).textContent = e0 !== null && e0 >= 0 ? '= ' + asMoney(e0, mv('asCur')) : '';
          show('term', s === 'term');
          show('loan', s === 'offset');
          show('every', s !== 'term');
          if (e?.target?.id === 'ml_asSub' && s === 'offset' && !+mv('asEvery')) ml('asEvery').value = '7';
          if (s === 'term') {
            const t = termOf(),
              v = mv('asBal').trim() ? sumNum(mv('asBal')) : b?.v,
              z = v > 0 && t.rate >= 0 && t.days > 0 && t.tax >= 0 && t.tax <= 100 && Mortgage.valid(mv('asBalD')) ? Assets.term({ term: { ...t, auto: false }, bal: [{ d: mv('asBal').trim() ? mv('asBalD') : b.d, v }] }) : null;
            $('#asTerm', el).innerHTML = z ? `${L('Vade sonu', 'Matures')} <b>${fmtDate(z.to)}</b> · ${L('net faiz', 'net interest')} <b>${asMoney(z.net, mv('asCur'))}</b> · ${L('ele geçecek', 'you receive')} <b>${asMoney(z.end, mv('asCur'))}</b>` : '';
          }
        }
        if (type !== 'cash') lotSum();
        if (type === 'stock') {
          const ex = EXCHANGES[c] || [],
            s = ml('asEx'),
            was = e ? s.value : x.ex;
          s.innerHTML = ex.map(k => `<option>${k}</option>`).join('') || `<option value="">${L('Elle fiyat', 'Manual')}</option>`;
          if (ex.includes(was)) s.value = was;
          if (!ex.length) $('#asManBox', el).open = true;
        }
        if (type === 'crypto') {
          const o = mv('asCoin') === '*';
          show('asCid', o);
          show('asTick', o);
          if (!named && !o) ml('asName').value = COINS[mv('asCoin')].split('|')[0];
        }
        if (type === 'metal') {
          show('asKarat', mv('asMetal') === 'XAU');
          if (!named) ml('asName').value = mt(METALS[mv('asMetal')]);
        }
        if (type === 'comm') {
          const k = mv('asComm'),
            u = Assets.doc.px['k:' + k]?.unit;
          $('#asUnit', el).textContent = k === '*' ? L('Miktarı ve fiyatı aynı birimle yaz.', 'Use the same unit for quantity and price.') : u ? `${L('Fiyatın birimi', 'Price unit')}: ${u}` : L('Fiyatın birimi ilk güncellemede burada yazar; miktarı o birimle gir.', 'The price unit appears here after the first update; enter the quantity in that unit.');
          if (k === '*') $('#asManBox', el).open = true;
          if (!named && k !== '*') ml('asName').value = mt(COMMS[k]);
        }
      };
      ml('asName').addEventListener('input', () => (named = !!mv('asName').trim()));
      $('.mlform', el).addEventListener('input', sync);
      if (type !== 'cash') {
        drawLots();
        $('#asLotAdd', el).onclick = () => {
          readLots();
          lots.push({ d: today, q: '', p: '' });
          drawLots();
        };
      } else
        ml('asLoan').addEventListener('change', () => {
          const l = D.loans.find(l => l.id === mv('asLoan')),
            v = l && ([...l.events].filter(e => e.kind === 'offset' && (e.account || 'main') === 'main' && e.date <= today).sort((a, b) => a.date.localeCompare(b.date)).at(-1)?.value ?? l.offset);
          if (v > 0 && !b && !mv('asBal').trim()) ml('asBal').value = inTxt(v);
          const p = l && propById(l.propertyId);
          if (p) {
            ml('asCur').value = p.currency;
            const c = World.ofA2(Countries.normalize(p.country));
            if (c) ml('asC').value = c;
          }
          sync();
        });
      $$('[data-bdel]', el).forEach(
        t =>
          (t.onclick = () => {
            bal = bal.filter(r => r.d !== t.dataset.bdel);
            t.closest('.ev-row').remove();
            $('#modalBody').dataset.dirty = '1';
          }),
      );
      sync();
      mc('exit', requestCloseModal);
      if (old)
        mc('asDel', async () => {
          if (!confirm(L('Bu varlık silinsin mi?', 'Delete this asset?'))) return;
          await Assets.change(d => (d.items = [...d.items.filter(i => i.id !== x.id), { id: x.id, deleted: true, updatedAt: Date.now() }]));
          closeModal();
          toast(x.sub === 'offset' && x.loanId ? L('Silindi. Mortgage’daki offset kayıtları duruyor.', 'Deleted. The loan keeps its offset entries.') : L('Silindi', 'Deleted'));
          render();
        });
      mc('ok', async () => {
        const o = { id: x.id, type, name: mv('asName').trim().replace(/\s+/g, ' ').slice(0, 80), owner: mv('asOwn'), country: mv('asC'), cur: mv('asCur'), note: mv('asNote').trim(), lots: [], bal: [], man: null },
          bad = (t, e) => {
            throw Error(L(t, e));
          };
        if (!o.name) bad('Ad yaz.', 'Enter a name.');
        if (type === 'cash') {
          o.sub = mv('asSub');
          const raw = mv('asBal').trim();
          if (raw) {
            const v = sumNum(raw),
              d = mv('asBalD');
            if (!(v >= 0 && v < 1e13)) bad('Bakiyeyi kontrol et.', 'Check the balance.');
            if (!Mortgage.valid(d) || d > today) bad('Bakiye tarihi bugün ya da önce olmalı.', 'The balance date must be today or earlier.');
            bal = [...bal.filter(r => r.d !== d), { d, v }].sort((a, b) => a.d.localeCompare(b.d));
          }
          if (!bal.length) bad('Bakiyeyi yaz.', 'Enter the balance.');
          o.bal = bal.slice(-400);
          if (o.sub === 'term') {
            o.term = termOf();
            if (!(o.term.rate >= 0 && o.term.rate <= 500)) bad('Faizi kontrol et.', 'Check the rate.');
            if (!Number.isInteger(o.term.days) || o.term.days < 1 || o.term.days > 7300) bad('Vade gününü kontrol et.', 'Check the term in days.');
            if (!(o.term.tax >= 0 && o.term.tax <= 100)) bad('Vergi yüzdesini kontrol et.', 'Check the tax percentage.');
          } else {
            o.every = mv('asEvery').trim() ? +mv('asEvery') : 0;
            if (!Number.isInteger(o.every) || o.every < 0 || o.every > 730) bad('Anımsatma günü 0 ile 730 arasında olmalı.', 'The reminder must be 0 to 730 days.');
          }
          if (o.sub === 'offset') {
            o.loanId = mv('asLoan');
            const home = propById(D.loans.find(l => l.id === o.loanId)?.propertyId);
            if (home && home.currency !== o.cur) bad(`Offset hesabının para birimi krediyle aynı olmalı (${home.currency}).`, `The offset account must use the loan’s currency (${home.currency}).`);
            if (o.loanId) o.acct = x.loanId === o.loanId && x.acct ? x.acct : Assets.acctFor(o);
          }
        } else {
          readLots();
          for (const l of lots) {
            if (!String(l.q).trim() && !String(l.p).trim()) continue;
            const q = qtyNum(l.q),
              p = String(l.p).trim() ? priceNum(l.p) : null;
            if (!(q > 0)) bad('Miktarı kontrol et.', 'Check the quantity.');
            if (p !== null && !(p >= 0)) bad('Alış fiyatını kontrol et.', 'Check the purchase price.');
            if (l.d && (!Mortgage.valid(l.d) || l.d > today)) bad('Alış tarihi bugün ya da önce olmalı.', 'The purchase date must be today or earlier.');
            o.lots.push({ d: l.d || '', q, p });
          }
          if (!o.lots.length) bad('Miktarı yaz.', 'Enter the quantity.');
          if (type === 'stock') {
            o.ex = mv('asEx');
            o.code = mv('asCode').trim().toUpperCase().replace(new RegExp('\\.' + (o.ex || 'X') + '$'), '');
            if (o.ex && !/^[A-Z0-9][A-Z0-9.-]{0,14}$/.test(o.code)) bad('Borsadaki sembolü yaz (ör. ABC).', 'Enter the ticker (e.g. ABC).');
          }
          if (type === 'crypto') {
            const c = mv('asCoin');
            o.coin = c === '*' ? mv('asCid').trim().toLowerCase() : c;
            o.tick = (c === '*' ? mv('asTick') : COINS[c].split('|')[1]).trim().toUpperCase();
            if (!/^[a-z0-9][a-z0-9._-]{0,80}$/.test(o.coin)) bad('CoinGecko adını yaz; coinin sayfa adresinin sonundaki addır.', 'Enter the CoinGecko id: the last part of the coin’s page address.');
            if (!/^[A-Z0-9]{0,12}$/.test(o.tick)) bad('Kısaltmayı kontrol et.', 'Check the symbol.');
          }
          if (type === 'metal') {
            o.metal = mv('asMetal');
            o.karat = o.metal === 'XAU' ? +mv('asKarat') : 24;
          }
          if (type === 'comm') o.code = mv('asComm') === '*' ? '' : mv('asComm');
          if (mv('asMan').trim()) {
            const p = priceNum(mv('asMan')),
              d = mv('asManD');
            if (!(p > 0)) bad('Elle girilen fiyatı kontrol et.', 'Check the price you entered.');
            if (!Mortgage.valid(d) || d > today) bad('Fiyat tarihi bugün ya da önce olmalı.', 'The price date must be today or earlier.');
            o.man = { p, d };
          }
        }
        await Assets.saveItem(o);
        let note = L('Kaydedildi', 'Saved');
        try {
          if (await Assets.pushOffset(o)) note = L('Kaydedildi, mortgage’a da yazıldı', 'Saved and written to the loan');
        } catch (e) {
          note = L('Kaydedildi ama mortgage’a yazılamadı: ', 'Saved, but not written to the loan: ') + e.message;
        }
        S.formCountry = o.country || S.formCountry;
        closeModal();
        toast(note, note.length > 50 ? 6000 : 2600);
        await loadAll();
        render();
      });
    },
  );
}

/* ---------- Kurulum, kilit, ayarlar ---------- */
const passField = (k, label, auto) => `<label class="fld"><span>${label}</span><input class="inp" id="ml_${k}" type="password" autocomplete="${auto}" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="200"></label>`;
const nameFields = n => `<div class="fields2">${field('asN1', '1. kişinin adı|Person 1 name', n.o1, 'text')}${field('asN2', '2. kişinin adı|Person 2 name', n.o2, 'text')}</div>`;
async function saveNames() {
  const n = { o1: mv('asN1').trim().slice(0, 40), o2: mv('asN2').trim().slice(0, 40), at: Date.now() },
    was = ownerNames();
  if (n.o1 === was.o1 && n.o2 === was.o2) return;
  store('ownerNames', n);
  await Assets.setCfg('names', n);
}
const setupHTML = () => `<section class="card mlform"><h3>${L('Varlıklarını şifreli tut', 'Keep your assets encrypted')}</h3><p class="small">${L('Nakit, hisse, kripto ve maden kayıtları parolanla şifrelenir. Dosyayı pCloud’da açan biri içindekini okuyamaz. Bu kayıtlar Excel’e ve vergiye girmez.', 'Cash, stocks, crypto and metals are encrypted with your password. Anyone opening the file in pCloud cannot read it. These records never go into Excel or tax.')}</p>
  ${nameFields(ownerNames())}<div data-f="who">${field('asWho', 'Sen hangisisin?|Which one are you?', 'o1', { o1: ownerName('o1'), o2: ownerName('o2') })}</div>${passField('asP1', L(`Parolan (en az ${MIN_PASS} karakter)`, `Your password (at least ${MIN_PASS} characters)`), 'new-password')}${passField('asP2', L('Parolan, bir daha', 'Password again'), 'new-password')}
  <p class="small muted">${L('Parola hiçbir yerde saklanmaz ve bu cihazda bir kez sorulur. Öteki kişiye sonra ayrı parola verebilirsin; ikiniz de aynı varlıkları görürsünüz. İki parola da unutulursa kayıtlar açılamaz.', 'The password is not stored anywhere and is asked once on this device. You can give the other person their own password later; both of you see the same assets. If both passwords are forgotten, the records cannot be opened.')}</p>${mb('asCreate', 'Kur|Set up', 'primary block')}</section>`;
function bindSetup(box) {
  const label = () => ['o1', 'o2'].forEach((k, i) => (ml('asWho').options[i].textContent = mv('asN' + (i + 1)).trim() || ownerName(k)));
  ml('asN1').oninput = ml('asN2').oninput = label;
  mc('asCreate', async () => {
    const p = mv('asP1');
    Assets.goodPass(p);
    if (p !== mv('asP2')) throw Error(L('İki parola aynı değil.', 'The passwords do not match.'));
    // Başka cihazda kurulmuşsa ikinci dosya açılmasın
    if (PCloud.connected() && PCloud.conf.folderId !== undefined) {
      toast(L('pCloud’da kurulu mu diye bakılıyor…', 'Checking pCloud…'));
      try {
        await Assets.sync(await PCloud.ensurePath(PCloud.DATA_DIR));
      } catch (e) {
        throw Error(L('pCloud’a bakılamadı, sonra yeniden dene: ', 'Could not check pCloud, try again later: ') + e.message);
      }
      if (Assets.env) {
        toast(L('Varlıklar başka bir cihazda kurulmuş. Oradaki parolayla aç.', 'Assets were set up on another device. Open them with that password.'), 6000);
        return render();
      }
    }
    const who = mv('asWho'),
      names = { o1: mv('asN1'), o2: mv('asN2') };
    await Assets.create(p, who);
    ml('asN1').value = names.o1;
    ml('asN2').value = names.o2;
    await saveNames();
    if (!Assets.cfg('names')) await Assets.setCfg('names', { ...ownerNames(), at: Date.now() });
    toast(L('Kuruldu', 'Ready'));
    document.activeElement?.blur();
    render();
  });
}
const lockedHTML = () => `<form class="card mlform" id="asLock"><h3>🔒 ${L('Varlıklar kilitli', 'Assets are locked')}</h3><p class="small muted">${L('Parolan bu cihazda bir kez sorulur.', 'Your password is asked once on this device.')}</p>${passField('asP', L('Parola', 'Password'), 'current-password')}${mb('asOpen', 'Aç|Open', 'primary block')}<button type="button" class="link small" id="asForgot">${L('Parolamı unuttum', 'I forgot my password')}</button></form>`;
function bindLocked(box) {
  mc('asOpen', async () => {
    await Assets.unlock(mv('asP'));
    const n = Assets.cfg('names');
    if (n && (!ownerNames().o1 || !ownerNames().o2)) store('ownerNames', n);
    document.activeElement?.blur();
    render();
  });
  $('#asLock', box).onsubmit = e => {
    e.preventDefault();
    ml('asOpen').click();
  };
  $('#asForgot', box).onclick = () =>
    openModal(
      `<h3>${L('Parolamı unuttum', 'I forgot my password')}</h3><p>${L('Öteki kişinin parolası duruyorsa: bu cihazı onun parolasıyla açın, sonra “Parola, adlar ve fiyat anahtarı” bölümünden sana yeni parola verin. Hiçbir kayıt kaybolmaz.', 'If the other person still has theirs: open this device with it, then set a new password for you under “Passwords, names and price key”. Nothing is lost.')}</p>
      <p>${L('İkiniz de unuttuysanız kayıtlar açılamaz. O zaman sıfırlayıp baştan girmek gerekir. Evler ve krediler etkilenmez.', 'If both are forgotten the records cannot be opened; you would have to reset and enter them again. Homes and loans are not affected.')}</p>
      <div class="mlform">${field('asSure', 'Sıfırlamak için SIFIRLA yaz|Type RESET to reset', '', 'text')}<div class="row formfoot">${mb('asReset', 'Varlıkları sıfırla|Reset assets', 'danger')}${mb('exit', 'Kapat|Close')}</div></div>`,
      () => {
        mc('exit', closeModal);
        mc('asReset', async () => {
          if (!['SIFIRLA', 'RESET'].includes(mv('asSure').trim().toLocaleUpperCase('tr').replace('İ', 'I'))) throw Error(L('Önce kutuya SIFIRLA yaz.', 'Type RESET in the box first.'));
          store('assetsReset', Assets.env.kid);
          Assets.env = null;
          await Assets.lock();
          await DB.put('meta', { id: 'assets' });
          closeModal();
          render();
        });
      },
    );
}

function assetSettings() {
  const has = Assets.env.keys,
    st = k => (has[k] ? L('parolası var', 'has a password') : L('parolası yok', 'no password yet'));
  openModal(
    `<h3 data-help="varlik">${L('Parola, adlar ve fiyat anahtarı', 'Passwords, names and price key')}</h3><div class="mlform">
    <section class="formgroup"><h4>${L('Kişiler', 'People')}</h4>${nameFields(ownerNames())}${mb('asSaveN', 'Adları kaydet|Save names')}</section>
    <section class="formgroup"><h4>${L('Parola ver ya da değiştir', 'Set or change a password')}</h4><p class="small muted" data-no-i18n>${esc(ownerName('o1'))}: ${st('o1')} · ${esc(ownerName('o2'))}: ${st('o2')}</p>
      ${field('asPW', 'Kimin parolası|Whose password', has.o2 ? Assets.me : has.o1 ? 'o2' : 'o1', { o1: ownerName('o1'), o2: ownerName('o2') })}${passField('asPC', L('Senin şimdiki parolan', 'Your current password'), 'current-password')}${passField('asP1', L(`Yeni parola (en az ${MIN_PASS} karakter)`, `New password (at least ${MIN_PASS} characters)`), 'new-password')}${passField('asP2', L('Yeni parola, bir daha', 'New password again'), 'new-password')}${mb('asSaveP', 'Parolayı kaydet|Save password')}</section>
    <section class="formgroup"><h4>${L('Hisse ve emtia fiyatları', 'Stock and commodity prices')}</h4><p class="small muted">${L('EODHD’nin ücretsiz anahtarı. Günde 20 sorgu hakkı var: hisse 1, emtia 5 sorgu. Uygulama 20’de durur. Anahtar da şifreli dosyada durur, öteki cihazına kendiliğinden gider.', 'A free EODHD key. It allows 20 requests a day: a stock uses 1, a commodity 5. The app stops at 20. The key is kept in the encrypted file and reaches your other device by itself.')}</p>${passField('asKey', L('EODHD anahtarı', 'EODHD key') + (Assets.cfg('eodhd') ? ` (${L('kayıtlı; değiştirmek için yaz', 'saved; type to replace')})` : ''), 'off')}<p class="small muted">${L('Bugün kullanılan', 'Used today')}: <b>${Assets.used()}/${Assets.LIMIT}</b></p><div class="row">${mb('asSaveK', 'Anahtarı kaydet|Save key')}${Assets.cfg('eodhd') ? mb('asDelK', 'Anahtarı sil|Remove key') : ''}</div></section>
    <section class="formgroup"><h4>${L('Bu cihaz', 'This device')}</h4><p class="small muted">${L('Kilitlersen bu cihaz parolayı yeniden sorar. Kayıtlar silinmez.', 'If you lock it, this device asks for the password again. Nothing is deleted.')}</p>${mb('asLockNow', 'Bu cihazı kilitle|Lock this device')}</section>
    <div class="row formfoot">${mb('exit', 'Kapat|Close', 'primary')}</div></div>`,
    () => {
      const clean = () => ($('#modalBody').dataset.dirty = ''),
        again = msg => {
          toast(msg);
          render();
          assetSettings();
        };
      mc('exit', requestCloseModal);
      mc('asSaveN', async () => {
        await saveNames();
        again(L('Adlar kaydedildi', 'Names saved'));
      });
      mc('asSaveP', async () => {
        if (mv('asP1') !== mv('asP2')) throw Error(L('İki yeni parola aynı değil.', 'The new passwords do not match.'));
        await Assets.setPass(mv('asPC'), mv('asPW'), mv('asP1'));
        again(L('Parola kaydedildi', 'Password saved'));
      });
      mc('asSaveK', async () => {
        const k = mv('asKey').trim();
        if (!/^[A-Za-z0-9._-]{8,80}$/.test(k)) throw Error(L('Anahtarı kontrol et.', 'Check the key.'));
        await Assets.setCfg('eodhd', k);
        again(L('Anahtar kaydedildi', 'Key saved'));
      });
      ml('asDelK') &&
        mc('asDelK', async () => {
          await Assets.setCfg('eodhd', '');
          again(L('Anahtar silindi', 'Key removed'));
        });
      mc('asLockNow', async () => {
        await Assets.lock();
        clean();
        closeModal();
        render();
      });
    },
  );
}
