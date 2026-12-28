/* Değer sayfası (v0.46.0): Ev Değeri ve Kira Değeri sekmeleri, başlıklı ve sabitlenebilen girdiler, para birimi çarklı grafik.
   Ev değeri girdileri props.valuations, kira değeri girdileri props.market.est içindedir (title: başlık, pin: sabit). */
'use strict';
const VAL_UNITS = ['TRY', 'AUD', 'USD', 'XAU'];
const valTab = p => (useOf(p) !== 'land' && S.valueTab === 'rent' ? 'rent' : 'home');
/** Mukimlik günündeki değer başlıksızsa adını kendiliğinden alır ve sabit durur; kişi sabitlemeyi kaldırdıysa ona uyulur */
const isResidentValue = v => !!v.date && v.date === residentFrom();
const valTitle = (v, kind) => (v.title || '').trim() || (kind === 'home' && isResidentValue(v) ? L('AU vergi mukimliği', 'AU tax residency') : '');
const valPinned = (v, kind) => (typeof v.pin === 'boolean' ? v.pin : kind === 'home' && isResidentValue(v));
/** Sabitler üstte, sonra yeniden eskiye */
const valSort = (rows, kind) => [...rows].sort((a, b) => valPinned(b, kind) - valPinned(a, kind) || b.date.localeCompare(a.date));
const PIN_SVG = '<svg class="pin-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6l-1 6 4 4v2H6v-2l4-4-1-6Zm3 12v6"/></svg>';
/** Elle girilen kira değerleri (rapordan kendiliğinden gelenler hariç) */
const rentEstRows = p => marketOf(p).est.filter(x => x.kind !== 'sa');

function valueView() {
  const p = propById(S.propOpen);
  if (!p) return subBack();
  const land = useOf(p) === 'land',
    tab = valTab(p),
    rows = valueRows(p),
    latest = rows.at(-1),
    debt = D.loans.filter(l => l.propertyId === p.id && !l.closed).reduce((sum, l) => Money.add(sum, loanDebt(l)), 0);
  $('#view').innerHTML =
    sectionHead(p, L('Değer', 'Value')) +
    (land ? '' : `<div class="seg inv-seg two" id="valTabs"><button type="button" data-vt="home" class="${tab === 'home' ? 'on' : ''}" aria-pressed="${tab === 'home'}">${L('Ev Değeri', 'Home value')}</button><button type="button" data-vt="rent" class="${tab === 'rent' ? 'on' : ''}" aria-pressed="${tab === 'rent'}">${L('Kira Değeri', 'Rental value')}</button></div>`) +
    (tab === 'home' ? valOverviewHTML(p, latest, debt) : '<div id="mkBox"></div>') +
    `<div id="rcBox"></div>${valListHTML(p, tab)}<div class="section-title">${tab === 'home' ? L('Değer değişimi', 'Value over time') : L('Kira değişimi', 'Rent over time')}</div><div class="card" id="valChart"><p class="small muted">${L('Hesaplanıyor…', 'Calculating…')}</p></div>`;
  $('#subBack').onclick = subBack;
  $$('[data-vt]').forEach(
    b =>
      (b.onclick = () => {
        S.valueTab = b.dataset.vt;
        render();
        scrollTo(0, 0);
      }),
  );
  if ($('#valueCost')) $('#valueCost').onclick = () => propForm(p, { focus: '#pAcq' });
  if ($('#cgtAdd')) $('#cgtAdd').onclick = () => valueForm(p, null, { date: residentFrom() });
  $('#valueAdd').onclick = () => (tab === 'home' ? valueForm(p) : rentValueForm(p));
  $$('[data-v]').forEach(b => (b.onclick = () => (tab === 'home' ? valueForm(p, rows.find(v => v.id === b.dataset.v)) : rentValueForm(p, rentEstRows(p).find(v => v.id === b.dataset.v)))));
  const here = () => S.view === 'value' && S.propOpen === p.id && valTab(p) === tab && $('#valChart'),
    draw = () => {
      if (!here()) return;
      if ($('#saBox')) $('#saBox').innerHTML = saValueHTML(p);
      if ($('#mkBox')) $('#mkBox').innerHTML = marketCardHTML(p);
      $('#rcBox').innerHTML = rcCardHTML(p, tab === 'home' ? 'value' : 'rent');
      bindMarketCard(p);
      bindRcCard(p);
    };
  if (Market.feed) draw();
  const box = $('#valChart');
  (async () => {
    await ExtraData.load();
    await Shared.load();
    draw();
    if (box.isConnected) await valueChart(p, tab, box);
    // Bölge tabloları yeni geldiyse yeniden çiz
    const got = [saWanted(p) && (await Market.refreshSA()), usWanted(p) && (await Market.refreshUS())].some(Boolean),
      gold = ExtraData.goldLast();
    if (ExtraData._tried !== todayISO()) await ExtraData.refresh();
    if (!here() || !box.isConnected || (!got && gold === ExtraData.goldLast())) return;
    draw();
    await valueChart(p, tab, box);
  })().catch(console.warn);
  Simple.value(p, latest, debt, tab);
}
function valOverviewHTML(p, latest, debt) {
  const cur = p.currency,
    a = acqOf(p),
    g = latest && a.price > 0 ? (latest.amount / a.price - 1) * 100 : null;
  return `<div class="card value-overview"><span class="muted">${L('Güncel piyasa değeri', 'Current market value')}</span>
    <h2 class="big-number">${latest ? fmtMoney(latest.amount, cur) : '—'}</h2>
    ${latest ? `<div class="value-currencies">${['AUD', 'TRY', 'USD'].filter(c => c !== cur && valueConvert(latest, cur, c) !== null).map(c => `<span>${fmtMoney(valueConvert(latest, cur, c), c)}</span>`).join('')}</div><p class="small muted">${fmtDate(latest.date)}${latest.note ? ' · ' + esc(latest.note) : ''}</p>` : ''}
    <button type="button" class="val-acq" id="valueCost"><span><small>${L('Alış', 'Purchase')}</small>${a.price > 0 ? `<b>${pjMoney(a.price, cur)}</b>${a.date ? ` · ${fmtDate(a.date)}` : ''}` : L('Alış bilgilerini gir', 'Enter purchase details')}</span>${g === null ? '' : `<span class="${g >= 0 ? 'pos' : 'neg'}">${g >= 0 ? '+' : '−'}%${fmtNum(Math.abs(g)).replace(/[,.]00$/, '')}</span>`}<i aria-hidden="true">›</i></button>
    ${debt ? ms('Güncel tahmini borç|Estimated current debt', fmtMoney(debt, cur)) : ''}${latest && debt ? ms('Tahmini öz sermaye|Estimated equity', fmtMoney(latest.amount - debt, cur)) : ''}
    ${cgtHTML(p)}</div><div id="saBox"></div>`;
}
function valListHTML(p, kind) {
  const cur = p.currency,
    rows = valSort(kind === 'home' ? valueRows(p) : rentEstRows(p), kind),
    big = v => (kind === 'home' ? fmtMoney(v.amount, cur) : `${fmtMoney(v.amount, cur)} / ${v.per === 'w' ? L('hafta', 'week') : L('ay', 'month')}`);
  return `<div class="spread section-title"><h3>${kind === 'home' ? L('Girilen değerler', 'Entered values') : L('Girilen kira değerleri', 'Entered rental values')}</h3><button type="button" class="btn primary small" id="valueAdd">+ ${kind === 'home' ? L('Değer ekle', 'Add value') : L('Kira değeri ekle', 'Add rental value')}</button></div>${
    rows.length
      ? `<div class="card history-list">${rows
          .map(v => {
            const t = valTitle(v, kind),
              sub = [t ? fmtDate(v.date) : '', v.note ? esc(v.note) : v.src ? esc(v.src) : ''].filter(Boolean).join(' · ');
            return `<button type="button" class="history-row${valPinned(v, kind) ? ' pinned' : ''}" data-v="${esc(v.id)}"><div class="spread"><strong data-no-i18n>${valPinned(v, kind) ? `${PIN_SVG}<span class="sr">${L('Sabit', 'Pinned')}: </span>` : ''}${esc(t || fmtDate(v.date))}</strong><strong>${big(v)}</strong></div>${
              kind === 'home'
                ? `<div class="value-currencies">${['AUD', 'TRY', 'USD'].filter(c => c !== cur && valueConvert(v, cur, c) !== null).map(c => `<span>${fmtMoney(valueConvert(v, cur, c), c)}</span>`).join('')}</div>${v.rates ? '' : `<small class="muted">${L('Döviz kuru eksik', 'FX unavailable')}</small>`}`
                : ''
            }${sub ? `<p class="small muted">${sub}</p>` : ''}</button>`;
          })
          .join('')}</div>`
      : `<div class="card empty">${kind === 'home' ? L('Henüz değer girilmedi', 'No values yet') : L('Henüz kira değeri girilmedi', 'No rental values yet')}</div>`
  }`;
}

/* ---------- Formlar ---------- */
const valExtraHTML = (v, kind) =>
  field('vtitle', 'Başlık · boşsa tarih yazar|Title · the date is used if blank', v?.title || '', 'text') +
  `<label class="mlcheck"><input type="checkbox" id="vpin" ${v && valPinned(v, kind) ? 'checked' : ''}> ${L('Listenin üstüne sabitle', 'Pin to the top of the list')}</label>`;
/** Boş başlık kayda yazılmaz. Sabitleme kutusuna dokunulmadıysa eski hali kalır (mukimlik günü kendiliğinden sabittir) */
const readValExtra = old => ({ title: mv('vtitle').trim().slice(0, 80) || undefined, pin: $('#vpin').dataset.hand ? $('#vpin').checked : old?.pin });
const bindPin = () => ($('#vpin').onclick = e => (e.currentTarget.dataset.hand = '1'));
function valueForm(p, old, init = {}) {
  openModal(
    `<h3 data-help="evdeger">${old ? L('Ev değerini düzenle', 'Edit home value') : L('Yeni ev değeri', 'New home value')} · ${esc(p.name)}</h3><div class="mlform"><div class="fields2">${field('vdate', 'Tarih|Date', old?.date || init.date || todayISO(p), 'date')}${field('vamount', `Ev değeri (${p.currency})|Home value (${p.currency})`, old?.amount ?? '')}</div>
    ${valExtraHTML(old, 'home')}${field('vnote', 'Kaynak / not|Source / note', old?.note || '', 'text')}
    <p class="small muted">${L('O günün kuru da saklanır.', 'That day’s exchange rate is saved too.')}</p>
    <div class="row formfoot">${old ? mb('vdelete', 'Sil|Delete', 'danger') : ''}${mb('exit', 'Vazgeç|Cancel')}${mb('ok', 'Kaydet|Save', 'primary')}</div></div>`,
    () => {
      bindPin();
      mc('exit', requestCloseModal);
      async function persist(rows) {
        rows.sort((a, b) => a.date.localeCompare(b.date));
        const v = rows.at(-1);
        await save('props', { ...propById(p.id), valuations: rows, valuation: v?.amount ?? null, asof: v?.date ?? '' });
        closeModal();
        render();
      }
      if (old)
        mc('vdelete', async () => {
          if (confirm(L('Bu değer silinsin mi?', 'Delete this value?'))) await persist(valueRows(propById(p.id)).filter(v => v.id !== old.id));
        });
      mc('ok', async () => {
        const date = mv('vdate'),
          amount = mn('vamount');
        if (!Mortgage.valid(date) || date > todayISO(p) || !(amount > 0) || !Number.isFinite(amount)) throw Error(L('Geçerli tarih ve pozitif değer girin.', 'Enter a valid date and positive amount.'));
        const rows = valueRows(propById(p.id)).filter(v => v.id !== old?.id);
        if (rows.some(v => v.date === date)) throw Error(L('Bu tarihte bir değer var; o satırı düzenle.', 'A value exists for that date; edit that row.'));
        const fx = old?.date === date && old.rates ? { rates: old.rates, rateDate: old.rateDate, rateSource: old.rateSource } : await valueFX(date);
        rows.push(JSON.parse(JSON.stringify({ id: old?.id || uid(), date, amount, note: mv('vnote').trim(), ...readValExtra(old), ...fx })));
        await persist(rows);
      });
    },
  );
}
/** Kira değeri: piyasa kirası çizgisinin dayanağı olur (market.est) */
function rentValueForm(p, old) {
  const w = old ? old.per === 'w' : isWeekly(p);
  openModal(
    `<h3 data-help="kiradeger">${old ? L('Kira değerini düzenle', 'Edit rental value') : L('Yeni kira değeri', 'New rental value')} · ${esc(p.name)}</h3><div class="mlform"><p class="small muted">${L('Evin o gün piyasada kaça kiralanırdı? Aldığın kira değil; onu sözleşmeden biliyoruz.', 'What would the home rent for on the market that day? Not the rent you receive; that comes from the lease.')}${Countries.normalize(p.country) === 'US' ? ' ' + L('Zillow’daki Rent Zestimate uygundur.', 'Zillow’s Rent Zestimate works well.') : ''}</p>
    <div class="fields2">${field('vdate', 'Tarih|Date', old?.date || todayISO(p), 'date')}${field('vamount', w ? `Haftalık kira (${p.currency})|Weekly rent (${p.currency})` : `Aylık kira (${p.currency})|Monthly rent (${p.currency})`, old?.amount ?? '')}</div>
    ${valExtraHTML(old, 'rent')}${field('vnote', 'Kaynak / not|Source / note', old?.note || old?.src || '', 'text')}
    <div class="row formfoot">${old ? mb('vdelete', 'Sil|Delete', 'danger') : ''}${mb('exit', 'Vazgeç|Cancel')}${mb('ok', 'Kaydet|Save', 'primary')}</div></div>`,
    () => {
      bindPin();
      mc('exit', requestCloseModal);
      const write = async list => {
        closeModal();
        await marketSave(p, { est: list });
      };
      if (old)
        mc('vdelete', async () => {
          if (confirm(L('Bu değer silinsin mi?', 'Delete this value?'))) await write(marketOf(propById(p.id)).est.filter(v => v.id !== old.id));
        });
      mc('ok', async () => {
        const date = mv('vdate'),
          amount = mn('vamount');
        if (!Mortgage.valid(date) || date > todayISO(p) || !(amount > 0) || !Number.isFinite(amount)) throw Error(L('Geçerli tarih ve pozitif değer girin.', 'Enter a valid date and positive amount.'));
        const rest = marketOf(propById(p.id)).est.filter(v => v.id !== old?.id);
        if (rest.some(v => v.kind !== 'sa' && v.date === date)) throw Error(L('Bu tarihte bir değer var; o satırı düzenle.', 'A value exists for that date; edit that row.'));
        const { src, kind, ...keep } = old || {};
        await write([...rest, JSON.parse(JSON.stringify({ ...keep, id: old?.id || uid(), date, amount, per: w ? 'w' : 'm', note: mv('vnote').trim(), ...readValExtra(old) }))]);
        toast(L('Kaydedildi', 'Saved'));
      });
    },
  );
}

/* ---------- Grafik ---------- */
/** Çizilecek noktalar: {pts:[{d, v, est}], marks:[{d, v, t, pin, rates}]}; v evin para biriminde (kira: aylık) */
function valueSeries(p, kind) {
  const today = todayISO(p),
    A = kind === 'home' ? Market.valueAnchors(p) : Market.rentAnchors(p).list,
    list = A.filter(a => a.date <= today);
  if (!list.length) return { pts: [], marks: [] };
  const src = kind === 'home' ? valueRows(p) : rentEstRows(p),
    marks = list.map(a => {
      const o = a.src === 'value' || a.src === 'est' ? src.find(v => v.date === a.date) : null;
      return { d: a.date, v: a.v, src: a.src, t: (o && valTitle(o, kind)) || (a.src === 'cost' ? L('Alış', 'Purchase') : a.src === 'comps' ? L('Benzer ilanlar', 'Listings') : a.src === 'est' || a.src === 'value' ? '' : L('Yeni sözleşme', 'New lease')), pin: !!o && valPinned(o, kind), rates: o?.rates || (a.src === 'cost' ? acqOf(p).rates : null) };
    });
  // Arsada tahmin yok: yalnız bilinen noktalar
  if (useOf(p) === 'land') return { pts: marks.map(m => ({ d: m.d, v: m.v, est: false })), marks };
  const bought = acqOf(p).date,
    first = bought && bought <= today ? [bought, kind === 'home' ? marks[0].d : bought].sort()[0] : marks[0].d,
    days = new Set([first, today, ...marks.map(m => m.d).filter(d => d >= first)]);
  for (let i = mIdx(first) + 1; i <= mIdx(today); i++) days.add(mKey(i) + '-01');
  return { pts: [...days].sort().map(d => ((r => ({ d, v: r.v, est: r.wide }))(Market.walk(p, kind === 'home' ? 'sale' : 'rent', A, mPos(d))))), marks: marks.filter(m => m.d >= first) };
}
/** Tutarı o günün kuruyla birime çevir; altın gram */
function valueUnit(v, cur, unit, d, rates) {
  if (cur === unit) return v;
  const to = unit === 'XAU' ? 'USD' : unit,
    q = rates?.USD > 0 && rates?.TRY > 0 ? { AUD: 1, ...rates } : null,
    x = cur === to ? v : q ? (v * q[cur]) / q[to] : (r => (r ? v * r : null))(Market.rate(cur, to, d));
  if (x == null || unit !== 'XAU') return x;
  const g = d >= todayISO() ? ExtraData.goldLast()?.[1] : ExtraData.goldUSD(d) || (daysBetween(ExtraData.goldLast()?.[0] || '1970-01-01', d) < 60 ? ExtraData.goldLast()?.[1] : null);
  return g ? (x / g) * GRAM_PER_OZ : null;
}
const valueTxt = (v, u) => {
  if (v == null) return '—';
  if (u !== 'XAU') return mkMoney(v, u);
  return v.toLocaleString(I18N.locale(), { maximumFractionDigits: v < 10 ? 2 : v < 1000 ? 1 : 0 }) + ' gr';
};

/** Para birimi çarkı: kaydırınca ya da dokununca döner, ortadaki seçilir */
function unitWheel(box, sel, onPick) {
  const names = { TRY: ['₺', 'TRY'], AUD: ['A$', 'AUD'], USD: ['$', 'USD'], XAU: ['Au', L('Altın', 'Gold')] };
  box.innerHTML = `<div class="uw" role="listbox" tabindex="0" aria-label="${L('Para birimi', 'Currency')}">${VAL_UNITS.map(u => `<button type="button" tabindex="-1" class="uw-i" role="option" data-u="${u}" aria-selected="false"><b>${names[u][0]}</b><span>${names[u][1]}</span></button>`).join('')}</div>`;
  const w = $('.uw', box),
    items = $$('.uw-i', w),
    W = () => items[0].offsetWidth || 92,
    calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let cur = Math.max(0, VAL_UNITS.indexOf(sel)),
    timer = 0;
  const paint = () => {
      const x = w.scrollLeft / W(),
        near = Math.min(items.length - 1, Math.max(0, Math.round(x)));
      items.forEach((it, i) => {
        const o = i - x,
          a = Math.min(2, Math.abs(o));
        it.style.transform = calm ? '' : `perspective(420px) rotateY(${(-34 * Math.max(-2, Math.min(2, o))).toFixed(1)}deg) scale(${(1.12 - 0.17 * a).toFixed(3)})`;
        it.style.opacity = (1 - 0.32 * a).toFixed(2);
        it.classList.toggle('on', i === near);
        it.setAttribute('aria-selected', String(i === near));
      });
      return near;
    },
    go = i => w.scrollTo({ left: Math.min(items.length - 1, Math.max(0, i)) * W(), behavior: calm ? 'auto' : 'smooth' }),
    settle = () => {
      // Ekran bu arada değiştiyse çark sökülmüştür; konumu 0 okunur, seçim sayılmaz
      if (!w.isConnected || !w.offsetWidth) return;
      const n = paint();
      if (n === cur) return;
      cur = n;
      onPick(VAL_UNITS[n]);
    };
  w.addEventListener('scroll', () => {
    paint();
    clearTimeout(timer);
    timer = setTimeout(settle, 90);
  }, { passive: true });
  items.forEach((it, i) => (it.onclick = () => go(i)));
  w.onkeydown = e => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    go(cur + d);
  };
  w.scrollLeft = cur * W();
  paint();
}
async function valueChart(p, kind, box) {
  const S0 = valueSeries(p, kind);
  if (S0.pts.length < 2)
    return void (box.innerHTML = `<p class="small muted">${useOf(p) === 'land' ? L('Grafik için en az iki değer gerekli. Arsada tahmin yapılmaz, yalnız girdiğin değerler çizilir.', 'At least two values are needed. Land is not estimated; only your own values are drawn.') : L('Grafik için alış bilgisi ya da en az bir değer gerekli.', 'Purchase details or at least one value are needed for the chart.')}</p>`);
  await Market.prepareFX(p, [S0.pts[0].d]);
  if (!box.isConnected) return;
  box.innerHTML = '<div class="uw-box"></div><div class="val-plot"></div>';
  const unit = VAL_UNITS.includes(store('valueUnit')) ? store('valueUnit') : p.currency,
    plot = $('.val-plot', box),
    show = u => valuePlot(p, kind, S0, u, plot);
  unitWheel($('.uw-box', box), unit, u => {
    store('valueUnit', u);
    show(u);
  });
  show(unit);
}
function valuePlot(p, kind, z, u, box) {
  const cur = p.currency,
    rateOf = new Map(z.marks.filter(m => m.rates).map(m => [m.d, m.rates])),
    pts = z.pts.map(x => ({ ...x, y: valueUnit(x.v, cur, u, x.d, rateOf.get(x.d)), t: Date.parse(x.d) })),
    ok = pts.filter(x => x.y != null && x.y > 0);
  if (ok.length < 2) return void (box.innerHTML = `<p class="small muted">${u === 'XAU' ? L('Altın fiyatı ya da kur henüz gelmedi.', 'Gold prices or rates have not loaded yet.') : L('Kurlar henüz gelmedi.', 'Exchange rates have not loaded yet.')}</p>`);
  const W = 354,
    H = 206,
    pl = 57,
    pr = 10,
    pt = 12,
    pb = 24,
    t0 = pts[0].t,
    t1 = pts.at(-1).t,
    ys = ok.map(x => x.y),
    raw = Math.max(...ys) - Math.min(...ys) || Math.max(...ys) * 0.1,
    step = (r => [1, 2, 2.5, 5, 10].map(k => k * 10 ** Math.floor(Math.log10(r))).find(k => k >= r))(raw / 3),
    lo = Math.max(0, Math.floor((Math.min(...ys) - raw * 0.04) / step) * step),
    hi = Math.ceil((Math.max(...ys) + raw * 0.04) / step) * step,
    X = t => pl + ((W - pl - pr) * (t - t0)) / (t1 - t0 || 1),
    Y = v => pt + ((H - pt - pb) * (hi - v)) / (hi - lo || 1),
    ticks = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step),
    // Aralık 2,5'in katıysa ikinci hane gerekir; yoksa 2.250 ile 2.300 aynı görünür
    grp = 10 ** (3 * Math.floor(Math.log10(hi) / 3)),
    dig = [0, 1, 2, 3].find(d => Math.abs(((step / grp) * 10 ** d) % 1) < 1e-9 || d === 3),
    short = v => new Intl.NumberFormat(I18N.locale(), hi < 1e4 ? { maximumFractionDigits: 2 } : { notation: 'compact', maximumFractionDigits: dig }).format(v),
    y0 = +pts[0].d.slice(0, 4),
    y1 = +pts.at(-1).d.slice(0, 4),
    every = Math.max(1, Math.ceil((y1 - y0) / 5)),
    years = Array.from({ length: y1 - y0 + 1 }, (_, i) => y0 + i).filter(y => (y1 - y) % every === 0 && Date.UTC(y, 0, 1) >= t0),
    segs = [];
  // Kuru olmayan günlerde çizgi kesilir; ülke geneliyle tahmin edilen kısım kesik çizgi
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1],
      b = pts[i];
    if (a.y == null || b.y == null) continue;
    const est = b.est || a.est,
      s = segs.at(-1);
    if (s && s.est === est && s.end === i - 1) (s.p.push(b), (s.end = i));
    else segs.push({ est, p: [a, b], end: i });
  }
  const xy = x => `${X(x.t).toFixed(1)},${Y(x.y).toFixed(1)}`,
    marks = z.marks.map(m => ({ ...m, y: valueUnit(m.v, cur, u, m.d, m.rates), t0: Date.parse(m.d) })).filter(m => m.y != null && m.y >= lo && m.y <= hi),
    end = ok.at(-1),
    ch = (end.y / ok[0].y - 1) * 100,
    hasEst = segs.some(s => s.est);
  const markByDate = new Map(marks.map(m=>[m.d,m]));
  const source = x => markByDate.get(x.d)?.t || (markByDate.has(x.d) ? L('Kayıt','Entry') :
    x.est ? L('Ülke geneli tahmin','National estimate') : L('Endeks tahmini','Index estimate'));
  box.innerHTML = `<div class="val-read" aria-live="polite"><b></b><span class="small muted"></span></div>
    <svg viewBox="0 0 ${W} ${H}" width="100%" tabindex="0" role="slider" aria-valuemin="1" aria-valuemax="${ok.length}" aria-label="${esc(L(`${fmtDate(ok[0].d)}: ${valueTxt(ok[0].y, u)}, ${fmtDate(end.d)}: ${valueTxt(end.y, u)}`, `${fmtDate(ok[0].d)}: ${valueTxt(ok[0].y, u)}, ${fmtDate(end.d)}: ${valueTxt(end.y, u)}`))}">
    ${ticks.map(v => `<line class="vg" x1="${pl}" x2="${W - pr}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="vt" x="${pl - 6}" y="${(Y(v) + 3.5).toFixed(1)}" text-anchor="end">${esc(short(v))}</text>`).join('')}
    ${years.length > 1 ? '' : `<text class="vt" x="${pl}" y="${H - 6}">${monthLabel(pts[0].d.slice(0, 7))}</text><text class="vt" x="${W - pr}" y="${H - 6}" text-anchor="end">${monthLabel(pts.at(-1).d.slice(0, 7))}</text>`}
    ${(years.length > 1 ? years : [])
      .map(y => `<text class="vt" x="${X(Date.UTC(y, 0, 1)).toFixed(1)}" y="${H - 6}" text-anchor="${X(Date.UTC(y, 0, 1)) > W - 30 ? 'end' : 'middle'}">${y}</text>`)
      .join('')}
    ${segs.map(s => `<polyline class="vl${s.est ? ' est' : ''}" points="${s.p.map(xy).join(' ')}"/>`).join('')}
    ${marks.map(m => `<circle class="vm${m.pin ? ' pin' : ''}" cx="${X(m.t0).toFixed(1)}" cy="${Y(m.y).toFixed(1)}" r="${m.pin ? 6 : 4.5}"/>`).join('')}
    <g class="vh" hidden><line x1="0" x2="0" y1="${pt}" y2="${H - pb}"/><circle r="5"/></g></svg>
    <p class="small muted val-key"><span><i class="k-dot"></i>${kind === 'home' ? L('girdiğin değer ya da alış', 'your value or the purchase') : L('girdiğin değer, ilan ya da sözleşme', 'your value, listing or lease')}</span>${useOf(p) === 'land' ? '' : `<span><i class="k-line"></i>${L('endeksle yürütülen tahmin', 'estimate carried by index')}</span>`}${hasEst ? `<span><i class="k-line est"></i>${L('ülke geneliyle kaba tahmin', 'rough, nationwide')}</span>` : ''}</p>`;
  const details = document.createElement('details');
  details.className = 'val-data';
  details.innerHTML = `<summary>${L('Veri tablosu','Data table')} · ${esc(u)}</summary><div class="plot-scroll" tabindex="0"></div>`;
  details.ontoggle = () => {
    if (!details.open || $('table',details)) return;
    $('.plot-scroll',details).innerHTML = `<table><thead><tr><th>${L('Tarih','Date')}</th><th>${L('Değer','Value')}</th><th>${L('Kaynak','Source')}</th></tr></thead><tbody>${[...pts].reverse().map(x=>`<tr><th scope="row">${fmtDate(x.d)}</th><td>${x.y==null?'—':valueTxt(x.y,u)}</td><td>${esc(source(x))}</td></tr>`).join('')}</tbody></table>`;
  };
  box.append(details);
  let selected = ok.length - 1;
  const read = $('.val-read', box),
    svg = $('svg', box),
    cross = $('.vh', svg),
    per = kind === 'rent' ? ` / ${L('ay', 'month')}` : '',
    rest = () => {
      cross.setAttribute('hidden', '');
      selected = ok.length-1;
      $('b', read).textContent = (markByDate.has(end.d) ? '' : '≈ ') + valueTxt(end.y, u) + per;
      svg.setAttribute('aria-valuenow',ok.length);
      svg.setAttribute('aria-valuetext',fmtDate(end.d)+' '+source(end)+' '+$('b',read).textContent);
      $('span', read).textContent = `${source(end)} · ${fmtDate(ok[0].d)} – ${fmtDate(end.d)} · ${ch >= 0 ? '+' : '−'}%${Math.abs(ch).toLocaleString(I18N.locale(), { maximumFractionDigits: Math.abs(ch) >= 100 ? 0 : 1 })}`;
    },
    showPoint = i => {
      selected = Math.max(0,Math.min(i,ok.length-1));
      const x = ok[selected], m = markByDate.get(x.d);
      cross.removeAttribute('hidden');
      $('line', cross).setAttribute('x1', X(x.t));
      $('line', cross).setAttribute('x2', X(x.t));
      $('circle', cross).setAttribute('cx', X(x.t));
      $('circle', cross).setAttribute('cy', Y(x.y));
      $('b',read).textContent = (m ? '' : '≈ ') + valueTxt(x.y,u) + per;
      $('span',read).textContent = fmtDate(x.d) + ' · ' + source(x);
      svg.setAttribute('aria-valuenow',selected+1);
      svg.setAttribute('aria-valuetext',$('span',read).textContent+' '+$('b',read).textContent);
    },
    at = e => {
      const r = svg.getBoundingClientRect(), px = (e.clientX-r.left)*W/r.width;
      const nearest = list => list.reduce((a,b)=>Math.abs(X(b.t)-px)<Math.abs(X(a.t)-px)?b:a);
      const pins = ok.filter(x=>markByDate.has(x.d) && Math.abs(X(x.t)-px)<5);
      showPoint(ok.indexOf(nearest(pins.length ? pins : ok)));
    };
  rest();
  svg.onkeydown = e => {
    const i = {ArrowRight:selected+1,ArrowUp:selected+1,ArrowLeft:selected-1,ArrowDown:selected-1,Home:0,End:ok.length-1}[e.key];
    if (Number.isInteger(i)) { e.preventDefault(); showPoint(i); }
    if (e.key==='Escape') rest();
  };
  svg.onpointerdown = svg.onpointermove = at;
  svg.onpointerleave = e => { if (e.pointerType === 'mouse' && document.activeElement !== svg) rest(); };
  svg.onpointercancel = rest;
}
