/* Piyasa ekranları (v0.44): ev özellikleri, Değer sayfasındaki piyasa kirası kartı, benzer ilanlar, mahalle tablosu,
   RentCast (ABD), Güney Avustralya suburb kira ve fiyatları, oturma dönemleri ve peşinat kaynakları. */
'use strict';
const mkRound = v => (v >= 10000 ? Math.round(v / 100) * 100 : v >= 1000 ? Math.round(v / 10) * 10 : Math.round(v));
const mkMoney = (v, cur) => pjMoney(mkRound(v), cur);
const isWeekly = p => Countries.normalize(p.country) === 'AU';
/** Kirayı evin alışılmış birimiyle yaz: Avustralya'da haftalık */
const rentText = (p, v) => (isWeekly(p) ? `${mkMoney(v / WEEKS_PER_MONTH, p.currency)} / ${L('hafta', 'week')}` : `${mkMoney(v, p.currency)} / ${L('ay', 'month')}`);

/* ---------- Mülk bilgileri: ev özellikleri ---------- */
function specFieldsHTML(p) {
  const s = specOf(p),
    inp = (k, label, type = 'num', ph = '') => `<label class="fld" data-speck="${k}"><span>${label}</span><input class="inp" data-spec="${k}" ${type === 'num' ? 'inputmode="decimal"' : type === 'zip' ? 'inputmode="numeric"' : ''} autocomplete="off" maxlength="80" placeholder="${esc(ph)}" value="${esc(s[k] == null ? '' : type === 'num' ? inTxt(s[k]) : s[k])}"></label>`,
    sel = (k, label, opts) => `<label class="fld" data-speck="${k}"><span>${label}</span><select class="sel" data-spec="${k}"><option value="">${L('Belirtilmedi', 'Unspecified')}</option>${opts.map(([v, t]) => `<option value="${esc(v)}" ${s[k] === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  return `<details class="more" id="pSpec" ${Object.values(s).some(Boolean) ? 'open' : ''}><summary>${L('Ev özellikleri ve konum', 'Home details and location')}</summary>
    <p class="small muted">${L('Piyasa kirasını ve benzer ilanları bulmak için. Hiçbiri zorunlu değil.', 'Used for market rent and comparable listings. All optional.')}</p>
    <div class="fields2">${inp('beds', L('Yatak odası', 'Bedrooms'))}${inp('baths', L('Banyo', 'Bathrooms'))}</div>
    <div class="fields2">${inp('wcs', L('Tuvalet', 'Toilets'))}${sel('furn', L('Eşya', 'Furnishing'), [['no', L('Eşyasız', 'Unfurnished')], ['yes', L('Eşyalı', 'Furnished')]])}</div>
    <div class="fields2">${inp('garage', L('Garaj (araç)', 'Garage (cars)'))}${inp('carport', L('Carport (araç)', 'Carport (cars)'))}</div>
    <div class="fields2">${inp('m2net', L('Net m²', 'Internal m²'))}${inp('m2gross', L('Brüt m²', 'Gross m²'))}</div>
    <div class="fields2">${sel('city', L('İl', 'Province'), trCities().map(c => [c, c]))}${inp('district', L('İlçe', 'District'), 'text')}</div>
    <div class="fields2">${inp('hood', L('Mahalle', 'Neighbourhood'), 'text')}${inp('zip', L('ZIP kodu', 'ZIP code'), 'zip')}</div></details>`;
}
/** Ülkeye ve kullanıma göre görünen kutular */
function specToggle(el, country, use) {
  const box = $('#pSpec', el);
  if (!box) return;
  box.hidden = use === 'land';
  const co = Countries.normalize(country),
    show = { city: co === 'TR', district: co === 'TR', zip: co === 'US', hood: co !== 'US' };
  for (const [k, v] of Object.entries(show)) $(`[data-speck="${k}"]`, box).hidden = !v;
  $('[data-speck="hood"] span', box).textContent = co === 'AU' ? 'Suburb' : L('Mahalle', 'Neighbourhood');
}
function readSpec(el, old = {}) {
  const out = { ...old };
  for (const i of $$('[data-spec]', el)) {
    const k = i.dataset.spec,
      v = i.value.trim().replace(/\s+/g, ' ');
    if (['beds', 'baths', 'wcs', 'garage', 'carport', 'm2net', 'm2gross'].includes(k)) {
      const n = v ? parseAmount(v) : null;
      if (v && !(n >= 0 && n <= (k.startsWith('m2') ? 100000 : 50))) {
        i.focus();
        throw Error(L('Oda, otopark ve m² rakamlarını kontrol et.', 'Check the room, parking and m² figures.'));
      }
      out[k] = n;
    } else out[k] = v;
    if (out[k] === null || out[k] === '') delete out[k];
  }
  return out;
}
/** Kayıtlı evin yalnız piyasa alanını değiştir */
async function marketSave(p, patch) {
  const fresh = propById(p.id),
    m = marketOf(fresh);
  await save('props', { ...fresh, market: { ...m, ...patch } });
  render();
}

/* ---------- Değer sayfası: piyasa kirası kartı ---------- */
function marketCompare(p) {
  const A = Market.rentAnchors(p);
  if (!A.list.length) return null;
  const today = todayISO(p),
    now = Market.rent(p, today, A),
    live = leasesOf(p).filter(c => leaseState(p, c) === 'active').at(-1),
    rent = live?.rents?.filter(r => r.date <= today).at(-1)?.amount || live?.rents?.[0]?.amount || 0,
    first = live && leasesOf(p).find(c => c.tenantId === live.tenantId);
  return { A, now, live, rent, diff: rent && now.v && A.src === 'market' ? (rent / now.v - 1) * 100 : null, old: !!(first && live && daysBetween(first.from, today) > 365) };
}
/** "Piyasanın %8 altında" satırı */
function marketDiffHTML(p, x = marketCompare(p)) {
  if (!x || x.diff === null) return '';
  const d = Math.round(x.diff),
    near = Math.abs(d) <= 5;
  return `<p class="small ${near ? 'pos' : d < 0 ? 'late' : ''}">${near ? L('Kiran piyasa düzeyinde', 'Your rent is at market level') : d < 0 ? L(`Kiran piyasanın %${-d} altında`, `Your rent is ${-d}% below market`) : L(`Kiran piyasanın %${d} üstünde`, `Your rent is ${d}% above market`)} (${rentText(p, x.rent)}).</p>${d < -5 && x.old && p.currency === 'TRY' ? `<p class="small muted">${L('Eski kiracıda normaldir: zam yasal tavanla sınırlı.', 'Normal for a long-standing tenant: raises are capped by law.')}</p>` : ''}`;
}
function marketCardHTML(p) {
  if (useOf(p) === 'land') return '';
  Market._c.size > 400 && Market._c.clear();
  const co = Countries.normalize(p.country),
    m = marketOf(p),
    x = marketCompare(p),
    ln = Market.lines(p, 'rent'),
    last = x?.A.list.filter(a => a.m <= mPos(todayISO(p))).at(-1) || x?.A.list[0],
    n = Object.keys(m.idx.rent).length + Object.keys(m.idx.sale).length,
    how = !x
      ? ''
      : x.A.src === 'lease'
        ? L(`${fmtDate(last.date)} tarihli yeni kiracı sözleşmenden yürütüldü. Benzer ilan girersen gerçek piyasayla kıyaslanır.`, `Carried from your new-tenant lease of ${fmtDate(last.date)}. Add comparable listings to compare with the market.`)
        : last.src === 'comps'
          ? L(`${last.n} benzer ilanın ortancası (${fmtDate(last.date)})${m.cut ? `, %${inTxt(m.cut)} pazarlık payı düşüldü` : ''}.`, `Median of ${last.n} listings (${fmtDate(last.date)})${m.cut ? `, less ${m.cut}% for negotiation` : ''}.`)
          : `${esc(last.note || L('Elle girilen rakam', 'Typed-in figure'))} (${fmtDate(last.date)}).`,
    past = ln.mine && ln.reg ? L('mahalle tablon ile bölge endeksinin ortalaması', 'average of your neighbourhood table and the regional index') : ln.mine ? L('mahalle tablon', 'your neighbourhood table') : ln.reg ? L('bölge endeksi (Merkez Bankası)', 'regional index (central bank)') : L('ülke geneli kira endeksi, tahmini', 'nationwide rent index, estimate'),
    bt = Market.backtest(p).filter(b => b.est);
  return `<div class="spread section-title"><h3>${L('Piyasa kirası', 'Market rent')}</h3></div><div class="card" id="mkCard">
    ${x ? `<h2 class="big-number">≈ ${rentText(p, x.now.v)}</h2>${marketDiffHTML(p, x)}<p class="small muted">${how}<br>${L('Geçmiş yıllar', 'Past years')}: ${past}.</p>` : `<p class="small muted">${L('Henüz dayanak yok. Benzer evlerin bugünkü kirasını ekle; geçmiş yıllar endeksle kendiliğinden hesaplanır.', 'Nothing to go on yet. Add today’s rent of similar homes; past years are worked out from the index.')}</p>`}
    ${
      bt.length
        ? `<details class="more"><summary>${L('Kendi sözleşmelerinle sınama', 'Checked against your own leases')}: ${L(`ortalama %${Math.round(bt.reduce((s, b) => s + Math.abs(b.est / b.v - 1), 0) / bt.length * 100)} sapma`, `${Math.round(bt.reduce((s, b) => s + Math.abs(b.est / b.v - 1), 0) / bt.length * 100)}% average gap`)}</summary>${bt.map(b => `<div class="spread small"><span>${fmtDate(b.date)}</span><span>${L('gerçek', 'actual')} ${pjMoney(b.v, p.currency)} · ${L('tahmin', 'estimate')} ${mkMoney(b.est, p.currency)}</span></div>`).join('')}<p class="small muted">${L('Yalnız yeni kiracıyla yapılan sözleşmeler; yenilemelerde zam sınırlı olduğu için sayılmaz.', 'New-tenant leases only; renewals are left out because raises are capped.')}</p></details>`
        : ''
    }
    <div class="row mk-acts"><button type="button" class="btn small" id="mkComps">${co === 'TR' ? L('Benzer ilanlar', 'Listings') : L('Benzer evlerin kirası', 'Similar rents')}${m.comps.length ? ` · ${m.comps.length}` : ''}</button><button type="button" class="btn small" id="mkIdx">${L('Mahalle tablosu', 'Area table')}${n ? ` · ${n}` : ''}</button>${co === 'US' ? '<button type="button" class="btn small" id="mkRC">RentCast</button>' : co === 'AU' ? (Market.saRents(p).length ? `<button type="button" class="btn small" id="mkSA">${L('Evimin farkı', 'My home vs suburb')}${m.adj ? ` · %${inTxt(m.adj)}` : ''}</button>` : '') : ''}</div>
    ${co === 'AU' && specOf(p).hood && Market.sa?.rent && !Market.saRents(p).length ? `<p class="small late">${specOf(p).beds > 0 ? L('SA kira raporunda bu suburb ve oda sayısı için rakam yok. Yazımı ve yapı türünü kontrol et.', 'The SA rent report has no figure for this suburb and size. Check the spelling and property type.') : L('Kiranın gelmesi için yatak odası sayısı gerekli.', 'Bedrooms are needed to load the rent.')}</p>` : ''}
    ${co === 'TR' && !regionOf(specOf(p).city) ? `<p class="small late">${L('Mülk bilgilerinden ili seçersen bölge endeksi de kullanılır.', 'Pick the province in Property details to use the regional index.')}</p>` : ''}
    <p class="small muted">${L('Yalnız kıyas içindir; gelir, gider ve vergi hesabına girmez.', 'For comparison only; never part of income, expenses or tax.')}</p></div>`;
}
function bindMarketCard(p) {
  if (!$('#mkCard')) return;
  $('#mkComps').onclick = () => compsForm(p);
  $('#mkIdx').onclick = () => idxForm(p);
  if ($('#mkRC')) $('#mkRC').onclick = () => rentCastForm(p);
  if ($('#saSpec')) $('#saSpec').onclick = () => propForm(p);
  if ($('#saCost')) $('#saCost').onclick = () => purchaseForm(p);
  if ($('#mkSA')) $('#mkSA').onclick = () => saRentForm(p);
}

/* ---------- Benzer ilanlar ---------- */
function compsForm(p) {
  const m = marketOf(p),
    w = isWeekly(p),
    s = specOf(p),
    rowHTML = (x = {}) => `<div class="mk-row" data-id="${esc(x.id || '')}"><input class="inp" data-f="date" type="date" value="${esc(x.date || todayISO(p))}" aria-label="${L('Tarih', 'Date')}"><input class="inp" data-f="amount" inputmode="decimal" autocomplete="off" placeholder="${w ? L('Haftalık kira', 'Weekly rent') : L('Aylık kira', 'Monthly rent')}" value="${x.amount == null ? '' : esc(inTxt(x.amount))}"><button type="button" class="btn small" data-mkdel aria-label="${L('Satırı sil', 'Remove row')}">×</button><input class="inp mk-note" data-f="note" autocomplete="off" maxlength="200" placeholder="${L('Not: m², eşya, site… (isteğe bağlı)', 'Note: size, furnishing… (optional)')}" value="${esc(x.note || '')}"></div>`,
    like = [s.hood || s.city || s.zip, s.beds != null ? (Countries.normalize(p.country) === 'TR' ? `${inTxt(s.beds)}+1` : L(`${inTxt(s.beds)} yatak odası`, `${s.beds} bedrooms`)) : '', s.m2net ? `${inTxt(s.m2net)} m²` : '', s.garage ? L(`${inTxt(s.garage)} araçlık garaj`, `${s.garage}-car garage`) : '', s.carport ? L(`${inTxt(s.carport)} araçlık carport`, `${s.carport}-car carport`) : '', s.furn ? (s.furn === 'yes' ? L('eşyalı', 'furnished') : L('eşyasız', 'unfurnished')) : ''].filter(Boolean).join(', ');
  openModal(
    `<h3>${w ? L('Benzer evlerin kirası', 'Similar rents') : L('Benzer ilanlar', 'Comparable listings')} · ${esc(p.name)}</h3><div class="mlform">
    <p class="small muted">${L(`Aynı mahalleden, evine en çok benzeyen 3–5 ilanın <b>toplam</b> ${w ? 'haftalık' : 'aylık'} kirası. Ortancası alınır.`, `The <b>total</b> ${w ? 'weekly' : 'monthly'} rent of 3–5 listings most like yours. The median is used.`)}${like ? ` ${L('Aranan', 'Look for')}: <b>${esc(like)}</b>.` : ''} ${L('Eski tarihli rakam da girebilirsin; o yıllar daha doğru çıkar.', 'Older figures are welcome too; they improve those years.')}</p>
    <div id="mkRows">${(m.comps.length ? [...m.comps].sort((a, b) => b.date.localeCompare(a.date)) : [{}, {}, {}]).map(rowHTML).join('')}</div>
    <button type="button" class="btn small" id="mkAdd">+ ${L('Satır', 'Row')}</button>
    ${field('mkCut', 'Pazarlık payı (%): ilan fiyatından düşülür|Negotiation (%): taken off asking rents', m.cut ? inTxt(m.cut) : '0')}
    <div class="mlpreview" id="mkSum"></div>
    <div class="row formfoot">${mb('exit', 'Vazgeç|Cancel') + mb('mkOk', 'Kaydet|Save', 'primary')}</div></div>`,
    root => {
      const read = () =>
          $$('.mk-row', root).map(r => ({
            id: r.dataset.id || uid(),
            date: $('[data-f="date"]', r).value,
            amount: $('[data-f="amount"]', r).value.trim() ? parseAmount($('[data-f="amount"]', r).value) : null,
            per: w ? 'w' : 'm',
            note: $('[data-f="note"]', r).value.trim(),
          })),
        sum = () => {
          const a = read().filter(x => x.amount > 0).map(x => x.amount),
            c = Math.min(50, Math.max(0, mn('mkCut') || 0));
          $('#mkSum', root).innerHTML = a.length ? ms('Ortanca|Median', `${pjMoney(medianOf(a) * (1 - c / 100), p.currency)} · ${L(`${a.length} ilan`, `${a.length} rows`)}`) : '';
        },
        bind = () => $$('[data-mkdel]', root).forEach(b => (b.onclick = () => (b.closest('.mk-row').remove(), ($('#modalBody').dataset.dirty = '1'), sum())));
      bind();
      sum();
      $('.mlform', root).addEventListener('input', sum);
      $('#mkAdd', root).onclick = () => {
        $('#mkRows', root).insertAdjacentHTML('beforeend', rowHTML());
        bind();
      };
      mc('exit', requestCloseModal);
      mc('mkOk', async () => {
        const list = read().filter(x => x.amount !== null),
          cut = mn('mkCut');
        if (list.some(x => !(x.amount > 0))) throw Error(L('Kira tutarlarını kontrol et.', 'Check the rent amounts.'));
        if (list.some(x => !isoOK(x.date) || x.date > todayISO(p))) throw Error(L('Tarihleri kontrol et; ileri tarih olamaz.', 'Check the dates; they cannot be in the future.'));
        if (!(cut >= 0 && cut <= 50)) throw Error(L('Pazarlık payı 0 ile 50 arasında olmalı.', 'Negotiation must be between 0 and 50.'));
        closeModal();
        await marketSave(p, { comps: list, cut });
        toast(L('Kaydedildi', 'Saved'));
      });
    },
  );
}

/* ---------- Mahalle tablosu (Sahibinden Emlak Endeksi vb.) ---------- */
/** Yapıştırılan metin: her satır "2024-11, satılık, kiralık" (virgül, noktalı virgül ya da sekme); başlık satırı varsa sütunlar oradan bulunur */
function parseIdxText(text, order = ['sale', 'rent']) {
  const out = { sale: {}, rent: {} },
    bad = [];
  let cols = null;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',',
      c = line.split(sep).map(x => x.trim()),
      d = /^(\d{4})[-/.](\d{1,2})$/.exec(c[0]) || (x => x && [0, x[2], x[1]])(/^(\d{1,2})[-/.](\d{4})$/.exec(c[0]));
    if (!d) {
      if (!cols && c.length > 1) cols = c.slice(1).map(h => (/sat|sale/i.test(h) ? 'sale' : /kira|rent/i.test(h) ? 'rent' : ''));
      else bad.push(line.slice(0, 30));
      continue;
    }
    const k = `${d[1]}-${pad(+d[2])}`;
    if (+d[2] < 1 || +d[2] > 12) {
      bad.push(line.slice(0, 30));
      continue;
    }
    c.slice(1).forEach((v, i) => {
      const g = (cols || order)[i];
      if (!g || !v || /^(null|-|—|yok)$/i.test(v)) return;
      const n = parseAmount(v.replace(/[^\d.,]/g, ''));
      if (n > 0) out[g][k] = n;
      else bad.push(line.slice(0, 30));
    });
  }
  return { out, bad, cols };
}
function idxForm(p, year, keep) {
  const m = marketOf(p),
    st = keep || { rent: { ...m.idx.rent }, sale: { ...m.idx.sale }, src: m.idxSrc ?? '' },
    now = todayISO(p),
    last = +now.slice(0, 4);
  year = year || last;
  const years = [],
    first = Math.min(2010, +(acqOf(p).date || now).slice(0, 4));
  for (let y = last; y >= first; y--) years.push(y);
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${pad(i + 1)}`).filter(k => k <= now.slice(0, 7)),
    cnt = y => [...new Set([...Object.keys(st.rent), ...Object.keys(st.sale)])].filter(k => k.startsWith(y + '-')).length,
    u = `${CURS[p.currency].sym}/m²`;
  openModal(
    `<h3>${L('Mahalle tablosu', 'Area table')} · ${esc(p.name)}</h3><div class="mlform">
    <p class="small muted">${L('Sahibinden Emlak Endeksi gibi bir yerden mahallenin aylık rakamları. Yılda bir ay yazman da yeter, boş hücre atlanır. Rakamın kendisi değil, <b>yıldan yıla artışı</b> kullanılır; bu yüzden hep aynı kaynaktan ve aynı birimle gir.', 'Monthly figures for your area from one source. One month a year is enough; blanks are skipped. Only the <b>change over time</b> is used, so keep the same source and unit.')}</p>
    ${field('idxSrc', 'Kaynak|Source', st.src || (Countries.normalize(p.country) === 'TR' ? 'Sahibinden Emlak Endeksi' : ''), 'text')}
    <label class="fld"><span>${L('Yıl', 'Year')}</span><select class="sel" id="ixYear">${years.map(y => `<option value="${y}" ${y === year ? 'selected' : ''}>${y}${cnt(y) ? ` · ${cnt(y)} ${L('ay', 'mo')}` : ''}</option>`).join('')}</select></label>
    <div class="cpi-wrap"><table class="cpi-table inf-table"><thead><tr><th>${L('Ay', 'Month')}</th><th>${L('Satılık', 'Sale')} ${u}</th><th>${L('Kiralık', 'Rent')} ${u}</th></tr></thead><tbody>${months.map(k => `<tr><th>${monthLabel(k)}</th>${['sale', 'rent'].map(g => `<td><input class="inp" data-ix="${g}|${k}" inputmode="decimal" autocomplete="off" value="${st[g][k] != null ? inTxt(st[g][k]) : ''}" aria-label="${monthLabel(k)} ${g}"></td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <details class="more"><summary>${L('Toplu yapıştır', 'Paste many')}</summary><p class="small muted">${L('Her satır: ay, satılık, kiralık. Örnek: 2024-11, 36428.60, 263.64. Yoksa boş bırak ya da null yaz.', 'Each line: month, sale, rent. E.g. 2024-11, 36428.60, 263.64. Leave blank or write null if missing.')}</p><textarea class="inp" id="ixText" rows="5" spellcheck="false" autocapitalize="off"></textarea><div class="row"><button type="button" class="btn small" id="ixPaste">${L('Tabloya aktar', 'Fill the table')}</button></div><p class="small" id="ixMsg"></p></details>
    <div class="row formfoot">${Object.keys(st.rent).length + Object.keys(st.sale).length ? mb('ixClear', 'Tabloyu boşalt|Clear table', 'danger') : ''}${mb('exit', 'Vazgeç|Cancel') + mb('ixOk', 'Kaydet|Save', 'primary')}</div></div>`,
    root => {
      const pull = () => {
        st.src = mv('idxSrc').trim();
        for (const i of $$('[data-ix]', root)) {
          const [g, k] = i.dataset.ix.split('|'),
            v = i.value.trim();
          if (!v) {
            delete st[g][k];
            continue;
          }
          const n = parseAmount(v);
          if (!(n > 0)) {
            i.focus();
            throw Error(L(`${monthLabel(k)}: rakamı kontrol et.`, `${monthLabel(k)}: check the number.`));
          }
          st[g][k] = n;
        }
      };
      if (keep) $('#modalBody').dataset.dirty = '1';
      $('#ixYear', root).onchange = e => {
        const y = +e.target.value;
        try {
          pull();
          idxForm(p, y, st);
        } catch (err) {
          e.target.value = year;
          toast(err.message);
        }
      };
      $('#ixPaste', root).onclick = () => {
        const { out, bad } = parseIdxText($('#ixText', root).value),
          a = Object.keys(out.sale),
          b = Object.keys(out.rent),
          fut = [...a, ...b].filter(k => k > now.slice(0, 7));
        if (!a.length && !b.length) return void ($('#ixMsg', root).textContent = L('Okunabilen satır yok.', 'No readable lines.'));
        try {
          pull();
        } catch (err) {
          return toast(err.message);
        }
        for (const k of fut) (delete out.sale[k], delete out.rent[k]);
        Object.assign(st.sale, out.sale);
        Object.assign(st.rent, out.rent);
        idxForm(p, +[...Object.keys(out.sale), ...Object.keys(out.rent), String(year)].sort().at(-1).slice(0, 4), st);
        toast(L(`${Object.keys(out.sale).length} satılık, ${Object.keys(out.rent).length} kiralık ay aktarıldı${bad.length ? `; ${bad.length} satır okunamadı (${bad[0]})` : ''}. Kaydet'e bas.`, `${Object.keys(out.sale).length} sale and ${Object.keys(out.rent).length} rent months filled${bad.length ? `; ${bad.length} lines unreadable (${bad[0]})` : ''}. Press Save.`), 5000);
      };
      if (ml('ixClear'))
        mc('ixClear', async () => {
          if (!window.confirm(L('Bu evin mahalle tablosu silinsin mi?', 'Clear this table?'))) return;
          closeModal();
          await marketSave(p, { idx: { rent: {}, sale: {} } });
        });
      mc('exit', requestCloseModal);
      mc('ixOk', async () => {
        pull();
        closeModal();
        await marketSave(p, { idx: { rent: st.rent, sale: st.sale }, idxSrc: st.src });
        toast(L('Kaydedildi', 'Saved'));
      });
    },
  );
}

/* ---------- ABD: RentCast ---------- */
const RC_TYPE = { house: 'Single Family', condo: 'Condo', townhouse: 'Townhouse', apartment: 'Apartment', unit: 'Apartment', studio: 'Apartment', duplex: 'Multi-Family', villa: 'Single Family' };
function rentCastForm(p) {
  const s = specOf(p);
  openModal(
    `<h3>RentCast · ${esc(p.name)}</h3><div class="mlform"><p class="small muted">${L('Adresin ve oda bilgilerin rentcast.io’ya gider, karşılığında piyasa kirası ve ZIP’in geçmiş kiraları gelir. Anahtar rentcast.io’dan ücretsiz alınır (ayda 50 istek; her basış 2 istek). Anahtar yalnız bu cihazda durur.', 'Your address and room details go to rentcast.io, which returns the market rent and past rents for the ZIP. The free key comes from rentcast.io (50 requests a month; each press uses 2). The key stays on this device.')}</p>
    <label class="fld"><span>${L('API anahtarı', 'API key')}</span><input class="inp" id="ml_rcKey" type="password" autocomplete="off" value="${esc(store('rentcastKey') || '')}"></label>
    ${field('rcAddr', 'Adres (sokak, şehir, eyalet, ZIP)|Address (street, city, state, ZIP)', s.addr || '', 'text')}
    <div class="mlpreview" id="rcOut"></div>
    <div class="row formfoot">${mb('exit', 'Kapat|Close') + mb('rcGet', 'Getir|Fetch', 'primary')}</div></div>`,
    root => {
      mc('exit', requestCloseModal);
      mc('rcGet', async () => {
        const key = mv('rcKey').trim(),
          addr = mv('rcAddr').trim(),
          out = $('#rcOut', root);
        if (!key || !addr) throw Error(L('Anahtar ve adres gerekli.', 'Key and address are required.'));
        store('rentcastKey', key);
        out.textContent = L('Soruluyor…', 'Asking…');
        const get = async (path, q) => {
          let r;
          try {
            r = await fetch(`https://api.rentcast.io/v1/${path}?${new URLSearchParams(q)}`, { headers: { 'X-Api-Key': key, Accept: 'application/json' }, referrerPolicy: 'no-referrer', cache: 'no-store', signal: rateTimeout() });
          } catch {
            throw Error(L('RentCast tarayıcıdan cevap vermedi. Kirayı sitelerinden bakıp "Benzer evlerin kirası"na yazabilirsin.', 'RentCast did not answer the browser. You can look the rent up on their site and type it in "Similar rents".'));
          }
          if (!r.ok) throw Error(r.status === 401 || r.status === 403 ? L('RentCast anahtarı kabul etmedi.', 'RentCast rejected the key.') : r.status === 404 ? L('RentCast bu adresi bulamadı.', 'RentCast could not find this address.') : `RentCast: HTTP ${r.status}`);
          return r.json();
        };
        try {
          const q = { address: addr, propertyType: RC_TYPE[p.propertyType] || 'Single Family' };
          if (s.beds != null) q.bedrooms = s.beds;
          if (s.baths != null) q.bathrooms = s.baths;
          if (s.m2net) q.squareFootage = Math.round(s.m2net * 10.7639);
          const a = await get('avm/rent/long-term', q);
          if (!(a?.rent > 0)) throw Error(L('RentCast kira vermedi.', 'RentCast returned no rent.'));
          const zip = String(s.zip || a.subjectProperty?.zipCode || (/\b(\d{5})(-\d{4})?$/.exec(addr) || [])[1] || ''),
            hist = {};
          let note = '';
          try {
            if (/^\d{5}$/.test(zip)) {
              const z = await get('markets', { zipCode: zip, dataType: 'Rental', historyRange: 60 });
              for (const [k, v] of Object.entries(z?.rentalData?.history || {})) {
                const b = (v.dataByBedrooms || []).find(x => x.bedrooms === s.beds),
                  n = b?.medianRent || v.medianRent || b?.averageRent || v.averageRent;
                if (/^\d{4}-\d{2}$/.test(k) && n > 0) hist[k] = n;
              }
            }
          } catch (e) {
            note = e.message;
          }
          const n = Object.keys(hist).length,
            fresh = propById(p.id),
            m = marketOf(fresh),
            today = todayISO(p);
          await save('props', {
            ...fresh,
            spec: { ...specOf(fresh), addr, ...(zip ? { zip } : {}) },
            market: { ...m, est: [...m.est.filter(e => !(e.src === 'RentCast' && e.date === today)), { id: uid(), date: today, amount: a.rent, per: 'm', src: 'RentCast' }], ...(n > 6 ? { idx: { ...m.idx, rent: { ...m.idx.rent, ...hist } }, idxSrc: m.idxSrc || `RentCast ${zip}` } : {}) },
          });
          $('#modalBody').dataset.dirty = '';
          out.innerHTML = ms('Piyasa kirası|Market rent', `${pjMoney(a.rent, p.currency)} (${pjMoney(a.rentRangeLow || a.rent, p.currency)} – ${pjMoney(a.rentRangeHigh || a.rent, p.currency)})`) + ms('ZIP geçmişi|ZIP history', n > 6 ? L(`${n} ay geldi`, `${n} months received`) : L('gelmedi', 'none')) + (note ? `<p class="small late">${esc(note)}</p>` : '') + `<p class="small pos">${L('Kaydedildi.', 'Saved.')}</p>`;
        } catch (e) {
          out.textContent = '';
          throw e;
        }
      });
    },
  );
}

/* ---------- Avustralya: Güney Avustralya özel kira raporu ---------- */
function saRentForm(p) {
  const s = specOf(p),
    m = marketOf(p),
    z = Market.saRents(p).at(-1),
    week = v => `${pjMoney(v, p.currency)} / ${L('hafta', 'week')}`;
  openModal(
    `<h3>${L('Evimin farkı', 'My home vs the suburb')} · ${esc(p.name)}</h3><div class="mlform"><p class="small muted">${L('Rapor yalnız suburb, ev tipi ve yatak odası sayısına göre ayrılır. Garaj, bahçe, yenilenmiş mutfak gibi şeyler için farkı sen verirsin.', 'The report only splits by suburb, home type and bedrooms. Allow for a garage, garden or renovated kitchen here.')}</p>
    ${ms('Suburb ortancası|Suburb median', `${week(z.w)} · ${esc(s.hood)}, ${inTxt(s.beds)} ${L('yatak odası', 'bed')} · ${fmtDate(z.date)}`)}
    ${field('saAdj', 'Evim ortancadan yüzde kaç farklı? (daha iyiyse +)|How much does my home differ, in %? (+ if better)', m.adj ? inTxt(m.adj) : '0', 'text')}
    <div class="mlpreview" id="saOut"></div>
    <div class="row formfoot">${mb('exit', 'Vazgeç|Cancel') + mb('saOk', 'Kaydet|Save', 'primary')}</div></div>`,
    root => {
      const adjOf = () => (mv('saAdj').trim() ? mn('saAdj') : 0),
        show = () => {
          const a = adjOf();
          $('#saOut', root).innerHTML = a > -60 && a < 200 ? ms('Evin için|For your home', week(z.w * (1 + a / 100))) : '';
        };
      ml('saAdj').addEventListener('input', show);
      show();
      mc('exit', requestCloseModal);
      mc('saOk', async () => {
        const adj = adjOf();
        if (!(adj > -60 && adj < 200)) throw Error(L('Fark yüzdesini kontrol et.', 'Check the percentage.'));
        closeModal();
        await marketSave(p, { adj });
        toast(L('Kaydedildi', 'Saved'));
      });
    },
  );
}
/** Güney Avustralya evi: suburb rakamlarının durumu ve evin tahmini değeri */
function saValueHTML(p) {
  if (Countries.normalize(p.country) !== 'AU' || useOf(p) === 'land') return '';
  const s = specOf(p),
    z = Market.saSale(p),
    A = Market.valueAnchors(p),
    today = todayISO(p),
    head = `<div class="spread section-title"><h3>${L('Tahmini değer', 'Estimated value')}</h3></div><div class="card" id="saVal">`;
  if (!s.hood) return `${head}<p class="small muted">${L('Mülk bilgilerine suburb ve yatak odası sayısını yaz; bölgenin ev fiyatı ve kirası kendiliğinden gelir.', 'Enter the suburb and bedrooms in Property details; local prices and rents then load by themselves.')}</p><button type="button" class="btn small" id="saSpec">${L('Mülk bilgileri', 'Property details')}</button></div>`;
  const w = A.length ? Market.value(p, today, A) : null,
    last = A.filter(x => x.m <= mPos(today)).at(-1) || A[0],
    quarter = z ? L(`${z.q.slice(0, 4)} ${z.q.slice(5)}. çeyrek`, `Q${z.q.slice(5)} ${z.q.slice(0, 4)}`) : '';
  return `${head}${
    w
      ? `<h2 class="big-number">≈ ${mkMoney(w.v, p.currency)}</h2><p class="small muted">${last.src === 'cost' ? L(`${fmtDate(last.date)} alış bedelinden`, `Carried from the purchase price of ${fmtDate(last.date)}`) : L(`${fmtDate(last.date)} değerlemenden`, `Carried from your valuation of ${fmtDate(last.date)}`)} ${z ? L('suburb’ünün fiyat artışıyla yürütüldü.', 'using price growth in your suburb.') : L('ülke geneli fiyat artışıyla yürütüldü.', 'using nationwide price growth.')}</p>`
      : `<p class="small">${L('Alış bedelini ya da bildiğin bir değeri girersen evinin tahmini değeri burada çıkar.', 'Enter the purchase price or a known valuation to see an estimate for your home.')} <button type="button" class="link" id="saCost">${L('Alış bilgileri', 'Purchase details')}</button></p>`
  }${
    z
      ? ms('Suburb’ünde tipik müstakil ev|Typical house in your suburb', `≈ ${mkMoney(z.now, p.currency)}`) + `<p class="small muted">${L(`${quarter}; son 4 çeyrekte ${z.sold} satış, yumuşatılmış ortanca.`, `${quarter}; ${z.sold} sales in the last 4 quarters, smoothed median.`)}${z.sold < 12 ? ` ${L('Satış az, rakam kaba.', 'Few sales, so this is rough.')}` : ''}</p>`
      : `<p class="small muted">${isFlat(p) ? L('Suburb fiyat tablosu yalnız müstakil evler için; daire ve unit’te ülke geneli kullanılır.', 'The suburb price table covers houses only; flats and units use the nationwide index.') : Market.sa?.sale ? L('Suburb fiyat tablosunda bu ad yok ya da satış çok az. Yazımı kontrol et; tablo yalnız Adelaide ve çevresini kapsar.', 'This suburb is not in the price table or has too few sales. Check the spelling; the table covers metropolitan Adelaide only.') : L('Suburb fiyat tablosu henüz inmedi.', 'The suburb price table has not loaded yet.')}</p>`
  }<p class="small muted">${L('Tahmindir, banka değerlemesi değildir. Değerleme geçmişine kendiliğinden yazılmaz.', 'An estimate, not a bank valuation. It is never added to your valuation history.')}</p></div>`;
}

/* ---------- Oturma dönemleri ---------- */
function stayForm(p, init = {}) {
  const old = staysOf(p).find(s => s.id === init.id),
    x = old || { kind: 'self', from: init.from || '', to: init.to || '', note: '' };
  openModal(
    `<h3>${old ? L('Oturma dönemini düzenle', 'Edit occupancy') : L('Oturma dönemi', 'Occupancy period')} · ${esc(p.name)}</h3><div class="mlform"><p class="small muted">${L('Evde kira almadan oturulan dönem. Boş sayılmaz, kira beklenmez, gelir kaydı oluşmaz.', 'A period when someone lived here without paying rent. It is not vacant, no rent is expected and no income is recorded.')}</p>
    <div class="seg" id="stKind">${Object.entries(STAY_KINDS).map(([k, v]) => `<button type="button" data-v="${k}" class="${x.kind === k ? 'on' : ''}">${mt(v)}</button>`).join('')}</div>
    <p class="small muted" id="stHint"></p>
    <div class="fields2">${field('stFrom', 'Başlangıç|From', x.from, 'date') + field('stTo', 'Bitiş (boşsa sürüyor)|Until (blank if ongoing)', x.to || '', 'date')}</div>
    ${field('stNote', 'Not · isteğe bağlı|Note · optional', x.note || '', 'text')}
    <div class="row formfoot">${old ? mb('stDel', 'Sil|Delete', 'danger') : ''}${mb('exit', 'Vazgeç|Cancel') + mb('stOk', 'Kaydet|Save', 'primary')}</div></div>`,
    root => {
      let kind = x.kind;
      const hint = () => {
        $$('#stKind button', root).forEach(b => b.classList.toggle('on', b.dataset.v === kind));
        $('#stHint', root).textContent = kind === 'rel' ? L('Amortisman sayfasında vazgeçilen piyasa kirası ayrıca gösterilir.', 'The market rent you gave up is shown separately on the payback page.') : L('Fırsat maliyeti hesaplanmaz.', 'No opportunity cost is worked out.');
      };
      $$('#stKind button', root).forEach(b => (b.onclick = () => ((kind = b.dataset.v), ($('#modalBody').dataset.dirty = '1'), hint())));
      hint();
      mc('exit', requestCloseModal);
      const write = async list => {
        await save('props', { ...propById(p.id), stays: list });
        closeModal();
        render();
      };
      if (old)
        mc('stDel', async () => {
          if (window.confirm(L('Bu dönem silinsin mi?', 'Delete this period?'))) await write(staysOf(propById(p.id)).filter(s => s.id !== old.id));
        });
      mc('stOk', async () => {
        const from = mv('stFrom'),
          to = mv('stTo'),
          today = todayISO(p),
          fresh = propById(p.id),
          rest = staysOf(fresh).filter(s => s.id !== old?.id),
          end = to || '9999-12-31';
        if (!isoOK(from) || from > today) throw Error(L('Başlangıç tarihini kontrol et.', 'Check the start date.'));
        if (to && (!isoOK(to) || to < from)) throw Error(L('Bitiş, başlangıçtan önce olamaz.', 'The end cannot be before the start.'));
        if (rest.some(s => s.from <= end && (s.to || '9999-12-31') >= from)) throw Error(L('Başka bir oturma dönemiyle çakışıyor.', 'Overlaps another occupancy period.'));
        const hit = leasesOf(fresh).find(c => c.from <= end && leaseEnd(c) >= from);
        if (hit) throw Error(L(`${fmtDate(hit.from)} tarihli kira sözleşmesiyle çakışıyor.`, `Overlaps the lease starting ${fmtDate(hit.from)}.`));
        const bought = acqOf(fresh).date;
        if (bought && from < bought) throw Error(L(`Alış tarihinden (${fmtDate(bought)}) önce başlayamaz.`, `Cannot start before the purchase date (${fmtDate(bought)}).`));
        await write([...rest, { id: old?.id || uid(), kind, from, to, note: mv('stNote').trim() }]);
        toast(L('Kaydedildi', 'Saved'));
      });
    },
  );
}
/** Sözleşmeler sayfasındaki kısa liste */
function staysHTML(p) {
  const list = staysOf(p);
  return list.length
    ? `<div class="card history-list mk-stays">${list
        .map(s => `<button class="history-row" data-stay="${esc(s.id)}"><div class="spread"><strong>${esc(mt(STAY_KINDS[s.kind]))}</strong><span class="small muted">${pjSpan((daysBetween(s.from, s.to || todayISO(p)) + 1) / 30.44)}</span></div><p class="small muted">${fmtDate(s.from)} – ${s.to ? fmtDate(s.to) : L('sürüyor', 'ongoing')}${s.note ? ' · ' + esc(s.note) : ''}</p></button>`)
        .join('')}</div>`
    : '';
}
function bindStays(p) {
  $$('[data-stay]').forEach(b => (b.onclick = () => stayForm(p, { id: b.dataset.stay })));
  if ($('#stayAdd')) $('#stayAdd').onclick = () => stayForm(p, {});
}

/* ---------- Alış formu: peşinat kaynakları ---------- */
function fundRowHTML(x = {}) {
  return `<div class="mk-fund" data-id="${esc(x.id || '')}"><select class="sel" data-f="kind" aria-label="${L('Kaynak', 'Source')}">${Object.entries(FUND_KINDS).map(([k, v]) => `<option value="${k}" ${k === (x.kind || 'gold') ? 'selected' : ''}>${esc(mt(v))}</option>`).join('')}</select><input class="inp" data-f="amount" inputmode="decimal" autocomplete="off" placeholder="${L('Tutar', 'Amount')}" value="${x.amount == null ? '' : esc(inTxt(x.amount))}"><input class="inp" data-f="pct" inputmode="text" autocomplete="off" placeholder="%" aria-label="%" value="${x.pct == null ? '' : esc(inTxt(x.pct))}"><button type="button" class="btn small" data-funddel aria-label="${L('Satırı sil', 'Remove row')}">×</button></div>`;
}
const fundsHTML = p => `<section class="formgroup" id="aFunds"><h4>${L('Bu para nereden geldi? · isteğe bağlı', 'Where did this money come from? · optional')}</h4>
    <p class="small muted">${L('Cebimizden ödenenin kaynağı. Amortisman sayfasında "orada kalsaydı bugün ne ederdi" diye gösterilir; kayıt oluşturmaz.', 'Source of the money paid from our pocket. The payback page shows what it would be worth today had it stayed there; no entries are created.')}</p>
    <div id="fundRows">${(p.acq?.funds || []).map(fundRowHTML).join('')}</div><button type="button" class="btn small" id="fundAdd">+ ${L('Kaynak', 'Source')}</button></section>`;
function bindFunds(root) {
  const show = () =>
    $$('.mk-fund', root).forEach(r => {
      const need = ['infl', 'other'].includes($('[data-f="kind"]', r).value);
      $('[data-f="pct"]', r).hidden = !need;
      r.classList.toggle('pct', need);
      $('[data-f="kind"]', r).onchange = show;
      $('[data-funddel]', r).onclick = () => (r.remove(), ($('#modalBody').dataset.dirty = '1'));
    });
  show();
  $('#fundAdd', root).onclick = () => {
    $('#fundRows', root).insertAdjacentHTML('beforeend', fundRowHTML());
    show();
  };
}
function readFunds(root) {
  return $$('.mk-fund', root)
    .map(r => {
      const g = f => $(`[data-f="${f}"]`, r).value.trim(),
        kind = g('kind'),
        x = { id: r.dataset.id || uid(), kind, amount: g('amount') ? parseAmount(g('amount')) : null };
      if (['infl', 'other'].includes(kind)) x.pct = g('pct') ? parseAmount(g('pct')) : 0;
      return x;
    })
    .filter(x => x.amount !== null)
    .map(x => {
      if (!(x.amount > 0)) throw Error(L('Para kaynağındaki tutarı kontrol et.', 'Check the source amount.'));
      if (x.pct !== undefined && !(x.pct > -100 && x.pct <= 1000)) throw Error(L('Para kaynağındaki yüzdeyi kontrol et.', 'Check the source percentage.'));
      return x;
    });
}
/** Ayarlar › Enflasyon ve kur altındaki durum satırı */
function marketStatusHTML() {
  const f = Market.feed || {},
    n = Object.keys(f.rent || {}).length;
  return `${L('Kira ve ev fiyatı endeksleri', 'Rent and house price indices')}: ${n ? L(`güncel dosya, ${n} bölge`, `current file, ${n} regions`) + (f.at ? ` (${esc(fmtDate(f.at.slice(0, 10)))})` : '') : `${L('uygulamadaki tablo', 'built-in table')} (${fmtDate(MARKET_BASE.at)})`}${Object.entries(f.status || {})
    .filter(([, x]) => x && x.ok === false)
    .map(([k, x]) => `<br><span class="late">${esc(String(k).slice(0, 40))}: ${esc(String(x.msg || '').slice(0, 120))}</span>`)
    .join('')}`;
}
