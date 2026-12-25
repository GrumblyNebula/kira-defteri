/* Sözleşme geçmişi: zaman çizelgesi (v0.42). Kaydırmalı görünüm + yatık tam ekran. */
'use strict';

const TL = { scale: 0, left: null, sel: null, full: false };
/** Evin boş kaldığı aralıklar: alıştan (yoksa ilk kontrattan) bugüne. [{a, b, days, loss, prev, next, open, note}] */
function leaseGaps(p) {
  const list = leasesOf(p),
    today = todayISO(p),
    out = [],
    stays = staysOf(p);
  if (!list.length) return out;
  let cur = acqOf(p).date || list[0].from;
  const push = (a, b, prev, next) => {
    if (a > b) return;
    // Oturma dönemi boş gün değildir: aralıktan çıkarılır
    const s = stays.find(x => x.from <= b && (x.to || '9999-12-31') >= a);
    if (s) {
      push(a, addDays(s.from, -1), prev, next);
      if (s.to) push(addDays(s.to, 1), b, prev, next);
      return;
    }
    const days = daysBetween(a, b) + 1,
      rent = (prev || next)?.rents?.at(-1)?.amount || 0;
    out.push({ a, b, days, loss: Math.round((rent * 12 * days) / 365), prev, next, open: !next && !prev?.ended, now: !next, note: (p.gaps || []).find(g => g.from >= a && g.from <= b)?.note || '' });
  };
  let prev = null;
  for (const c of list) {
    if (c.from > today) {
      push(cur, today, prev, c);
      return out;
    }
    push(cur, addDays(c.from, -1), prev, c);
    const e = leaseEnd(c);
    if (e === '9999-12-31') return out;
    if (addDays(e, 1) > cur) {
      cur = addDays(e, 1);
      prev = c;
    }
  }
  push(cur, today, prev, null);
  return out;
}
/** Boş aralık penceresi */
function gapForm(p, g) {
  const nm = c => leaseData(p).tenants.find(t => t.id === c?.tenantId)?.name || '';
  openModal(
    `<h3>${L('Boş', 'Vacant')} · ${g.now ? L(`${g.days} gündür`, `${g.days} days so far`) : L(`${g.days} gün`, `${g.days} days`)}</h3><div class="mlform">
    ${ms('Tarih|Dates', `${fmtDate(g.a)} – ${g.now ? L('bugün', 'today') : fmtDate(g.b)}`)}
    ${g.prev ? ms('Çıkan|Left', esc(nm(g.prev))) : ''}${g.next ? ms('Giren|Moved in', esc(nm(g.next))) : ''}
    ${g.loss ? ms('Yaklaşık kira kaybı|Estimated lost rent', '≈ ' + fmtMoney(g.loss, p.currency).replace(/[,.]00(?=\D*$)/, '')) : ''}
    <p class="small muted">${g.open ? L('Kontrat girilmemiş de olabilir. ', 'A lease may not have been entered. ') : ''}${L('Kira kaybı bilgi içindir, toplamlara girmez.', 'Lost rent is informational only.')}</p>
    <button type="button" class="btn block" id="gapLease">+ ${L('Bu tarihlere sözleşme gir', 'Add a lease for these dates')}</button><button type="button" class="btn block" id="gapStay">${L('Boş değildi: malik ya da aile kullanımı', 'Not vacant: owner-occupied or family use')}</button>
    <label class="fld"><span>${L('Neden boştu? · isteğe bağlı', 'Why was it vacant? · optional')}</span><textarea class="inp" id="ml_gapNote" rows="2" maxlength="3000" placeholder="${L('Örn. boya yapıldı, ilan 2 ay kaldı', 'E.g. painted, listed for 2 months')}">${esc(g.note)}</textarea></label>
    <div class="row formfoot">${mb('exit', 'Vazgeç|Cancel')}${mb('gapOk', 'Kaydet|Save', 'primary')}</div></div>`,
    root => {
      mc('exit', closeModal);
      $('#gapLease', root).onclick = () => {
        closeModal();
        openLeaseForm(p, { from: g.a, to: g.now ? '' : g.b });
      };
      $('#gapStay', root).onclick = () => stayForm(p, { from: g.a, to: g.now ? '' : g.b });
      mc('gapOk', async () => {
        const note = mv('gapNote').trim(),
          fresh = propById(p.id);
        await save('props', { ...fresh, gaps: [...(fresh.gaps || []).filter(x => x.from < g.a || x.from > g.b), ...(note ? [{ from: g.a, note }] : [])] });
        closeModal();
        toast(L('Kaydedildi', 'Saved'));
        render();
      });
    },
  );
}
/** Çizim. scale: gün başına px. Dönen: {svg, x, w, items} */
function timelineSVG(p, scale, big) {
  const list = leasesOf(p),
    { tenants } = leaseData(p),
    today = todayISO(p),
    bought = acqOf(p).date,
    ends = list.map(c => (leaseEnd(c) === '9999-12-31' ? addDays(today, 180) : leaseEnd(c))),
    t0 = addDays([bought || list[0].from, list[0].from, ...staysOf(p).map(s => s.from)].sort()[0], -20),
    t1 = addDays([...ends, today].sort().at(-1), 40),
    x = d => Math.round(daysBetween(t0, d) * scale * 10) / 10,
    w = Math.ceil(x(t1)),
    Y = 34,
    BH = big ? 92 : 56,
    dotY = Y + BH + 14,
    evY = dotY + 22,
    H = evY + 26,
    items = [],
    color = new Map();
  for (const c of list) if (!color.has(c.tenantId)) color.set(c.tenantId, color.size % 6);
  const hit = (o, a, y, ww, h) => {
    items.push(o);
    // Parmakla tutulabilsin: en az 26 px genişlik
    const W = Math.max(26, ww);
    return `<rect class="tl-hit" data-tl="${items.length - 1}" x="${a - (W - ww) / 2}" y="${y}" width="${W}" height="${h}"/>`;
  };
  const cut = (s, px, ch = 7) => (s.length * ch <= px ? s : px < ch * 4 ? '' : s.slice(0, Math.floor(px / ch) - 1) + '…');
  let grid = '',
    body = '',
    hits = '',
    dots = '';
  const stepM = scale >= 1.5 ? 1 : scale >= 0.7 ? 3 : 0;
  for (let y = +t0.slice(0, 4); y <= +t1.slice(0, 4); y++) {
    const a = `${y}-01-01` < t0 ? 0 : x(`${y}-01-01`);
    grid += `<line class="tl-year" x1="${a}" x2="${a}" y1="0" y2="${H}"/><text class="tl-ylab" x="${a + 5}" y="14">${y}</text>`;
    if (stepM)
      for (let m = 1; m <= 12; m += stepM) {
        const d = `${y}-${pad(m)}-01`;
        if (d < t0 || d > t1) continue;
        if (m > 1) grid += `<line class="tl-month" x1="${x(d)}" x2="${x(d)}" y1="20" y2="${H - 24}"/>`;
        grid += `<text class="tl-mlab" x="${x(d) + 4}" y="28">${AYLAR[m - 1].slice(0, 3)}</text>`;
      }
  }
  for (const g of leaseGaps(p)) {
    const a = x(g.a),
      ww = Math.max(2, x(addDays(g.b, 1)) - a),
      label = g.now ? L(`Boş · ${g.days} gündür`, `Vacant · ${g.days} days`) : ww > 74 ? L(`Boş · ${g.days} gün`, `Vacant · ${g.days} d`) : L('Boş', 'Vacant');
    body += `<rect class="tl-gap" x="${a}" y="${Y}" width="${ww}" height="${BH}"/>${label.length * 6.4 + 6 < ww || ww > 34 ? `<text class="tl-glab" x="${a + ww / 2}" y="${Y + BH / 2 + 4}" text-anchor="middle">${ww > label.length * 6.4 + 4 ? label : L('Boş', 'Vac.')}</text>` : ''}`;
    hits += hit({ type: 'gap', g }, a, Y, ww, BH);
  }
  for (const s of staysOf(p)) {
    const e = s.to || today,
      a = Math.max(0, x(s.from)),
      ww = Math.max(3, x(addDays(e, 1)) - a - 1.5);
    body += `<g class="tl-stay tl-stay-${s.kind}"><rect x="${a}" y="${Y}" width="${ww}" height="${BH}" rx="6"/><text class="tl-name" x="${a + 8}" y="${Y + 23}">${esc(cut(mt(STAY_KINDS[s.kind]), ww - 12, 7.6))}</text></g>`;
    hits += hit({ type: 'stay', s }, a, Y, ww, BH);
  }
  list.forEach((c, i) => {
    const a = x(c.from),
      b = x(addDays(ends[i], 1)),
      ww = Math.max(3, b - a - 1.5),
      t = tenants.find(z => z.id === c.tenantId),
      st = leaseState(p, c),
      rent = c.rents?.at(-1)?.amount || 0;
    body += `<g class="tl-bar tl-c${color.get(c.tenantId)}${TL.sel === c.id ? ' sel' : ''}"><rect x="${a}" y="${Y}" width="${ww}" height="${BH}" rx="6"/>
      <text class="tl-name" x="${a + 8}" y="${Y + 23}">${esc(cut(t?.name || '—', ww - 12, 7.6))}</text><text class="tl-rent" x="${a + 8}" y="${Y + 42}">${esc((m => (m.length * 7 <= ww - 10 ? m : ''))(fmtMoney(rent, p.currency).replace(/[,.]00(?=\D*$)/, '')))}</text></g>`;
    hits += hit({ type: 'lease', c }, a, Y, ww, BH);
    // Çakışan günler
    const before = list.slice(0, i).filter(z => leaseEnd(z) >= c.from);
    for (const z of before) {
      const e = [leaseEnd(z), ends[i]].sort()[0];
      body += `<rect class="tl-over" x="${a}" y="${Y}" width="${Math.max(2, x(addDays(e, 1)) - a)}" height="${BH}"/>`;
    }
    for (const o of leaseOccurrences(p, c)) {
      if (o.dueDate > t1) continue;
      const s = rentStatus(p, c, o, today),
        at = s.txs.find(z => !z.part)?.date || o.dueDate,
        // Geç yatanda nokta vadesinde kalır ki sıra bozulmasın
        cx = x(Math.abs(daysBetween(o.dueDate, at)) > 12 ? o.dueDate : at),
        r = Math.min(5, Math.max(1.6, scale * 7));
      dots += `<circle class="tl-dot tl-${s.st}" cx="${cx}" cy="${dotY}" r="${r}"/>`;
      if (scale * 30 >= 13) hits += hit({ type: 'rent', c, k: o.key }, cx - 1, dotY - 13, 2, 26).replace(/width="26"/, `width="${Math.min(30, scale * 30)}"`).replace(/x="[-\d.]+"/, `x="${cx - Math.min(30, scale * 30) / 2}"`);
    }
    // Olaylar: zam, fesih
    const prev = list.filter(z => z.tenantId === c.tenantId && z.from < c.from).at(-1),
      ev = [];
    if (prev && prev.rents?.at(-1)?.amount && rent > prev.rents.at(-1).amount) ev.push([c.from, '↑', `%${Math.round((c.rents[0].amount / prev.rents.at(-1).amount - 1) * 100)}`, 'up']);
    (c.rents || []).slice(1).forEach((r, j) => ev.push([r.date, '↑', `%${Math.round((r.amount / c.rents[j].amount - 1) * 100)}`, 'up']));
    if (st === 'terminated') ev.push([c.ended, '✕', L('Fesih', 'End'), 'end']);
    for (const [d, s, l, k] of ev) body += `<g class="tl-ev tl-ev-${k}"><text x="${x(d)}" y="${evY + 4}" text-anchor="${k === 'end' ? 'end' : 'start'}">${s}${scale > 0.34 ? ' ' + esc(l) : ''}</text></g>`;
  });
  for (const t of tenants)
    for (const d of t.deposits || []) {
      if (d.planned || d.date < t0 || d.date > t1) continue;
      body += `<g class="tl-ev tl-ev-dep"><text x="${x(d.date)}" y="${evY + 20}">${d.kind === 'received' ? '▼' : '▲'}${scale > 0.34 ? ' ' + L('Depozito', 'Deposit') : ''}</text></g>`;
    }
  const n = x(today);
  body += `<line class="tl-now" x1="${n}" x2="${n}" y1="18" y2="${H}"/><text class="tl-nowlab" x="${n - 4}" y="${H - 2}" text-anchor="end">${L('bugün', 'today')}</text>`;
  return { svg: `<svg width="${w}" height="${H}" viewBox="0 0 ${w} ${H}" role="img" aria-label="${L('Sözleşme zaman çizelgesi', 'Lease timeline')}">${grid}${body}${dots}${hits}</svg>`, x, w, items, today };
}
const tlSpanDays = p => {
  const list = leasesOf(p),
    today = todayISO(p);
  return daysBetween([acqOf(p).date || list[0].from, list[0].from, ...staysOf(p).map(s => s.from)].sort()[0], [...list.map(c => (leaseEnd(c) === '9999-12-31' ? addDays(today, 180) : leaseEnd(c))), today].sort().at(-1)) + 60;
};
const tlLegend = () =>
  `<div class="tl-legend small muted">${[
    ['paid', L('Yattı', 'Paid')],
    ['partial', L('Kısmen', 'Partly')],
    ['none', L('Yatmadı (sebepli)', 'Not paid (reason)')],
    ['late', L('Gecikti / borç', 'Overdue / owed')],
    ['wait', L('Bekleniyor', 'Expected')],
  ]
    .map(([k, l]) => `<span><svg width="10" height="10"><circle class="tl-dot tl-${k}" cx="5" cy="5" r="4"/></svg>${l}</span>`)
    .join('')}<span>↑ ${L('zam', 'increase')}</span><span>✕ ${L('fesih', 'terminated')}</span><span>▼ ${L('depozito alındı', 'deposit in')}</span><span>▲ ${L('depozito çıktı', 'deposit out')}</span></div>`;
/** Seçilen kontratın özeti */
function tlInfoHTML(p) {
  const c = leasesOf(p).find(x => x.id === TL.sel);
  if (!c) return `<p class="small muted">${L('Kontrata, noktaya ya da boş alana dokun.', 'Tap a lease, a dot or a vacant gap.')}</p>`;
  const t = leaseData(p).tenants.find(x => x.id === c.tenantId),
    occ = leaseOccurrences(p, c),
    paid = occ.filter(x => occTx(x.r, x.key).some(y => !y.pending) || rentStatus(p, c, x).st === 'paid').length;
  return `<div class="spread"><b>${esc(t?.name || '—')}</b><span class="tag">${esc(mt(LEASE_STATES[leaseState(p, c)]))}</span></div>
    <p class="small muted">${fmtDate(c.from)} – ${leaseEnd(c) === '9999-12-31' ? '…' : fmtDate(leaseEnd(c))} · ${fmtMoney(c.rents?.at(-1)?.amount || 0, p.currency)} · ${L(`${paid}/${occ.length} yattı`, `${paid}/${occ.length} received`)}</p>
    ${c.endNote ? `<p class="small">✕ ${esc(c.endNote)}</p>` : ''}${leaseNotesHTML(c)}
    <div class="row nowrap"><button type="button" class="btn small" data-tlopen="${esc(c.id)}">${L('Kontratı aç', 'Open lease')}</button><button type="button" class="btn small" data-tlcard="${esc(c.id)}">${L('Listede göster', 'Show in list')}</button></div>`;
}
function tlBind(p, root, items, redraw) {
  const act = o => {
    if (o.type === 'lease') {
      TL.sel = TL.sel === o.c.id ? null : o.c.id;
      return redraw();
    }
    closeTimelineFull();
    if (o.type === 'gap') gapForm(p, o.g);
    else if (o.type === 'stay') stayForm(p, { id: o.s.id });
    else rentForm(p, o.c, o.k);
  };
  $$('[data-tl]', root).forEach(r => (r.onclick = () => act(items[+r.dataset.tl])));
  $$('[data-tlopen]', root).forEach(
    b =>
      (b.onclick = () => {
        closeTimelineFull();
        openLeaseForm(p, { id: b.dataset.tlopen });
      }),
  );
  $$('[data-tlcard]', root).forEach(
    b =>
      (b.onclick = () => {
        closeTimelineFull();
        store('leaseView', 'list');
        render();
        $(`[data-leasecard="${b.dataset.tlcard}"]`)?.scrollIntoView({ block: 'start' });
        window.scrollBy(0, -90);
      }),
  );
}
/** Sözleşmeler sayfasındaki kaydırmalı görünüm */
function timelineView(p, box) {
  const wrap = document.createElement('div');
  wrap.className = 'card tl-card';
  wrap.innerHTML = `<div class="tl-tools"><button type="button" class="btn small" id="tlOut" aria-label="${L('Uzaklaştır', 'Zoom out')}">−</button><button type="button" class="btn small" id="tlIn" aria-label="${L('Yakınlaştır', 'Zoom in')}">+</button><button type="button" class="btn small" id="tlNow">${L('Bugün', 'Today')}</button><span class="grow"></span><button type="button" class="btn small" id="tlFull">⤢ ${L('Yatık tam ekran', 'Full screen')}</button></div><div class="tl-scroll" id="tlScroll"></div><div id="tlInfo" class="tl-info" aria-live="polite"></div>${tlLegend()}`;
  box.append(wrap);
  const sc = $('#tlScroll', wrap),
    min = Math.max(0.12, (sc.clientWidth || 330) / tlSpanDays(p));
  if (!TL.scale) TL.scale = 0.55;
  let cur;
  const draw = () => {
    TL.scale = Math.min(4, Math.max(min, TL.scale));
    cur = timelineSVG(p, TL.scale, false);
    sc.innerHTML = cur.svg;
    $('#tlInfo', wrap).innerHTML = tlInfoHTML(p);
    tlBind(p, wrap, cur.items, () => {
      const l = sc.scrollLeft;
      draw();
      sc.scrollLeft = l;
    });
  };
  const toNow = () => (sc.scrollLeft = cur.x(cur.today) - sc.clientWidth * 0.75);
  /** at: ekrandaki nokta (px); yakınlaşırken yerinde kalır */
  const zoom = (f, at = sc.clientWidth / 2) => {
    const day = (sc.scrollLeft + at) / TL.scale;
    TL.scale *= f;
    draw();
    sc.scrollLeft = TL.left = day * TL.scale - at;
  };
  draw();
  if (TL.left === null || TL.pid !== p.id) toNow();
  else sc.scrollLeft = TL.left;
  TL.pid = p.id;
  sc.onscroll = () => (TL.left = sc.scrollLeft);
  $('#tlIn', wrap).onclick = () => zoom(1.6);
  $('#tlOut', wrap).onclick = () => zoom(1 / 1.6);
  $('#tlNow', wrap).onclick = toNow;
  $('#tlFull', wrap).onclick = () => openTimelineFull(p);
  // İki parmakla yakınlaştırma
  let d0 = 0;
  const dist = e => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
  sc.addEventListener('touchstart', e => e.touches.length === 2 && (d0 = dist(e)), { passive: true });
  sc.addEventListener(
    'touchmove',
    e => {
      if (e.touches.length !== 2 || !d0) return;
      e.preventDefault();
      const d = dist(e),
        f = d / d0;
      if (Math.abs(f - 1) < 0.06) return;
      d0 = d;
      zoom(f, (e.touches[0].clientX + e.touches[1].clientX) / 2 - sc.getBoundingClientRect().left);
    },
    { passive: false },
  );
  sc.addEventListener('touchend', e => e.touches.length < 2 && (d0 = 0), { passive: true });
}
/** Yatık tam ekran: telefon dik dursa da içerik 90° çevrilir (dönüş kilidinden etkilenmez) */
function openTimelineFull(p) {
  closeTimelineFull();
  const el = document.createElement('div');
  el.id = 'tlFullView';
  el.setAttribute('role', 'dialog');
  document.body.append(el);
  document.body.classList.add('tl-open');
  const draw = () => {
    const turn = innerHeight > innerWidth,
      W = turn ? innerHeight : innerWidth,
      H = turn ? innerWidth : innerHeight;
    el.innerHTML = `<div class="tl-stage${turn ? ' turn' : ''}" style="width:${W}px;height:${H}px"><div class="tl-fhead"><button type="button" class="back-btn" id="tlBack">‹ ${L('Geri', 'Back')}</button><b>${esc(p.name)} · ${L('Sözleşme geçmişi', 'Lease history')}</b><span></span></div><div class="tl-fbody"></div><div class="tl-info">${tlInfoHTML(p)}</div>${tlLegend()}</div>`;
    const body = $('.tl-fbody', el),
      cur = timelineSVG(p, body.clientWidth / tlSpanDays(p), true);
    body.innerHTML = cur.svg;
    $('#tlBack', el).onclick = closeTimelineFull;
    tlBind(p, el, cur.items, draw);
  };
  draw();
  TL.full = true;
  TL.onsize = draw;
  addEventListener('resize', draw);
}
function closeTimelineFull() {
  const el = $('#tlFullView');
  if (!el) return false;
  removeEventListener('resize', TL.onsize);
  el.remove();
  document.body.classList.remove('tl-open');
  TL.full = false;
  if ($('#tlInfo')) render();
  return true;
}
