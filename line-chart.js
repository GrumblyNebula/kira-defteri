/* Ortak çizgi grafik (v0.49.0): x ekseninde aylar, y ekseninde tutarlar, dokununca o ayın rakamları.
   Enflasyon ekranı ve "Kirada olsaydım" kullanır. Dış kütüphane yok. */
'use strict';
/** o: {label, from: ilk ayın sırası (mIdx), series: [{name, color, vals: [sayı|null], dash, w, end}],
 *      fmt: kutudaki rakam, short: eksendeki rakam, pick: seçili sıra, now: "bugün" çizgisinin sırası, title(i), extra(i), height, nowText}. Seri: skip = kutuda yazılmayacak sıra (tahminin bugüne değdiği nokta) */
function lineChart(box, o) {
  const n = Math.max(...o.series.map(s => s.vals.length)),
    all = o.series.flatMap(s => s.vals).filter(Number.isFinite);
  if (n < 2 || !all.length) return void (box.innerHTML = `<p class="small muted">${L('Grafik için yeterli veri yok.', 'Not enough data for a chart.')}</p>`);
  const step = (span, count) => {
      const raw = span / count,
        e = 10 ** Math.floor(Math.log10(raw));
      return [1, 2, 2.5, 5, 10].map(x => x * e).find(x => x >= raw * 0.999);
    },
    lo0 = Math.min(0, ...all),
    hi0 = Math.max(0, ...all),
    dy = step(hi0 - lo0 || 1, 4),
    // Sıfırın biraz altına inen çizgi için koca bir basamak açılmaz
    lo = lo0 < 0 && lo0 > -0.35 * dy ? lo0 : Math.floor(lo0 / dy + 1e-9) * dy,
    t0 = Math.ceil(lo / dy - 1e-9) * dy,
    hi = Math.max(lo + dy, Math.ceil(hi0 / dy - 1e-9) * dy),
    ticks = Array.from({ length: Math.round((hi - t0) / dy) + 1 }, (_, i) => t0 + i * dy),
    title = o.title || (i => monthLabel(mKey(o.from + i)));
  box.innerHTML = `<div class="lc" data-no-i18n><div class="lc-read" aria-live="polite"></div><div class="lc-plot" role="slider" tabindex="0" aria-label="${esc(o.label)}" aria-valuemin="1" aria-valuemax="${n}"></div>
    <details class="lc-table"><summary>${L('Bütün rakamlar', 'All figures')}</summary><div></div></details></div>`;
  const read = $('.lc-read', box),
    plot = $('.lc-plot', box),
    has = i => o.series.some(s => Number.isFinite(s.vals[i]));
  let cur = Math.min(n - 1, Math.max(0, o.pick ?? n - 1)),
    X = () => 0,
    left = 0,
    inner = 1,
    lastW = 0;
  const show = () => {
    const rows = o.series.filter(s => Number.isFinite(s.vals[cur]) && s.skip !== cur);
    read.innerHTML = `<b class="lc-when">${esc(title(cur))}</b><div class="lc-vals">${rows.map(s => `<span><i class="${s.dash ? 'dash' : ''}" style="--c:${s.color}"></i>${esc(s.name)} <b>${esc(o.fmt(s.vals[cur]))}</b></span>`).join('')}</div>${o.extra ? `<small class="muted">${o.extra(cur)}</small>` : ''}`;
    plot.setAttribute('aria-valuenow', cur + 1);
    plot.setAttribute('aria-valuetext', `${title(cur)}: ${rows.map(s => `${s.name} ${o.fmt(s.vals[cur])}`).join(', ')}`);
    const g = $('.lc-cur', plot);
    if (g) g.innerHTML = `<line x1="${X(cur)}" x2="${X(cur)}" y1="${g.dataset.t}" y2="${g.dataset.b}" stroke="currentColor" opacity=".35"/>${rows.map(s => `<circle cx="${X(cur)}" cy="${plot.Y(s.vals[cur])}" r="5" fill="${s.color}" stroke="var(--card)" stroke-width="2"/>`).join('')}`;
  };
  const draw = () => {
    const W = Math.round(plot.clientWidth);
    if (!W || W === lastW) return;
    lastW = W;
    const labels = ticks.map(t => o.short(t)),
      H = o.height || 210,
      pt = o.series.some(s => s.end) ? 24 : 12,
      pb = 24,
      pr = 12;
    left = Math.max(...labels.map(t => t.length)) * 7 + 10;
    inner = W - left - pr;
    X = i => +(left + (inner * i) / (n - 1)).toFixed(1);
    const Y = (plot.Y = v => +(pt + ((H - pt - pb) * (hi - v)) / (hi - lo)).toFixed(1)),
      // Ay adları sığacak sıklıkta; bir yıldan uzunsa ocaklarda yıl yazar
      each = [1, 2, 3, 6, 12, 24, 60, 120, 240].find(k => (inner * k) / (n - 1) >= (k >= 12 ? 40 : 54)) || 240,
      xs = Array.from({ length: n }, (_, i) => i).filter(i => (each < 12 ? i % each === 0 : (o.from + i) % each === 0)),
      line = s => {
        let d = '',
          pen = false;
        s.vals.forEach((v, i) => {
          if (!Number.isFinite(v)) return void (pen = false);
          d += `${pen ? 'L' : 'M'}${X(i)},${Y(v)}`;
          pen = true;
        });
        return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.w || 2.5}" stroke-linejoin="round" stroke-linecap="round" ${s.dash ? 'stroke-dasharray="5 5"' : ''}/>`;
      },
      ends = o.series.filter(s => s.end).map(s => ({ s, y: Y(s.vals.findLast(Number.isFinite)) })).sort((a, b) => a.y - b.y),
      // Adın kapladığı yerde çizginin en üst ve en alt noktası
      near = s => s.vals.map((v, i) => (Number.isFinite(v) && X(i) > W - pr - 95 ? Y(v) : null)).filter(y => y !== null),
      // Uçtaki adlar çizgilerin dış tarafına yazılır; yer yoksa yazılmaz, üstteki kutuda zaten var
      names = ends.length === 2 && ends[1].y - ends[0].y > 14 && n > 3 ? ends.map((e, i) => { const y = i ? Math.max(e.y, ...near(e.s)) + 17 : Math.min(e.y, ...near(e.s)) - 9; return y > 10 && y < H - pb - 3 ? `<text x="${W - pr}" y="${y}" text-anchor="end" font-size="12" font-weight="600" fill="currentColor" class="lc-name">${esc(e.s.name)}</text>` : ''; }).join('') : '';
    plot.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">
      ${ticks.map((t, i) => `<line x1="${left}" x2="${W - pr}" y1="${Y(t)}" y2="${Y(t)}" stroke="currentColor" opacity="${Math.abs(t) < dy / 1e6 ? 0.45 : 0.12}"/><text x="${left - 6}" y="${Y(t) + 4}" text-anchor="end" font-size="11" fill="currentColor" opacity=".75">${esc(labels[i])}</text>`).join('')}
      ${xs.map(i => `<line x1="${X(i)}" x2="${X(i)}" y1="${H - pb}" y2="${H - pb + 4}" stroke="currentColor" opacity=".45"/><text x="${Math.min(W - 20, Math.max(left + (each < 12 ? 8 : 4), X(i)))}" y="${H - 6}" text-anchor="middle" font-size="11" fill="currentColor" opacity=".75">${each >= 12 ? Math.floor((o.from + i) / 12) : esc(monthLabel(mKey(o.from + i)).replace(/ \d\d(\d\d)$/, ' $1'))}</text>`).join('')}
      ${o.now != null && o.now < n - 1 ? `<line x1="${X(o.now)}" x2="${X(o.now)}" y1="${pt}" y2="${H - pb}" stroke="currentColor" opacity=".3" stroke-dasharray="2 3"/><text x="${X(o.now) + 5}" y="${pt + 9}" font-size="11" fill="currentColor" opacity=".75">${esc(o.nowText || L('bugün', 'today'))}</text>` : ''}
      ${o.series.map(line).join('')}${names}<g class="lc-cur" data-t="${pt}" data-b="${H - pb}"></g></svg>`;
    show();
  };
  const go = i => {
    i = Math.min(n - 1, Math.max(0, i));
    const d = i < cur ? -1 : 1;
    while (i > 0 && i < n - 1 && !has(i)) i += d;
    if (i === cur || !has(i)) return;
    cur = i;
    show();
  };
  plot.onpointerdown = plot.onpointermove = e => {
    if (e.type === 'pointermove' && e.pointerType !== 'mouse' && !e.buttons) return;
    go(Math.round(((e.clientX - plot.getBoundingClientRect().left - left) * (n - 1)) / inner));
  };
  plot.onkeydown = e => {
    const i = { ArrowRight: cur + 1, ArrowUp: cur + 1, ArrowLeft: cur - 1, ArrowDown: cur - 1, Home: 0, End: n - 1 }[e.key];
    if (i === undefined) return;
    e.preventDefault();
    go(i);
  };
  $('.lc-table', box).ontoggle = e => {
    const el = $('div', e.target);
    if (!e.target.open || el.firstChild) return;
    // Uzun aralıkta yılda bir satır yeter; son satır her zaman yazılır
    const rows = Array.from({ length: n }, (_, i) => i).filter(i => has(i) && (n <= 40 || (o.from + i) % 12 === 11 || i === n - 1 || i === o.now));
    el.innerHTML = `<table class="ledger"><thead><tr><th>${L('Ay', 'Month')}</th>${o.series.map(s => `<th class="num">${esc(s.name)}</th>`).join('')}</tr></thead><tbody>${rows.map(i => `<tr><td>${esc(monthLabel(mKey(o.from + i)))}</td>${o.series.map(s => `<td class="num">${Number.isFinite(s.vals[i]) ? esc(o.fmt(s.vals[i])) : '—'}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  };
  draw();
  show();
  // Kapalı başlığın içindeyken genişlik 0'dır; açılınca ya da ekran dönünce yeniden çizilir
  new ResizeObserver(draw).observe(plot);
}
