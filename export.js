/* Excel export — onaylanan örnek formatın birebir aynısı.
   Takvim yılı (Ocak–Aralık) ve AU mali yılı (Temmuz–Haziran) destekler. */
(function (global) {
  'use strict';
  const { Workbook, S, col } = global.MiniXLSX;
  const AYLAR = global.I18N
    ? global.I18N.months()
    : [
        'Ocak',
        'Şubat',
        'Mart',
        'Nisan',
        'Mayıs',
        'Haziran',
        'Temmuz',
        'Ağustos',
        'Eylül',
        'Ekim',
        'Kasım',
        'Aralık',
      ];
  const T = s => (global.I18N ? global.I18N.t(s) : s);
  const LOC = () => (global.I18N ? global.I18N.locale() : 'tr-TR');
  const PB = { TRY: 'TL', USD: 'USD', AUD: 'AUD' };
  const SLOTS = 10,
    FIRST = 4;
  const HDR = ['TARİH', 'KATEGORİ', 'AÇIKLAMA', 'MEBLAĞ', 'KUR', 'AUD', 'BELGE'];
  const WIDTHS = [11, 15, 44, 15, 15, 12, 8];

  /** period: {kind:'cal', year} | {kind:'fy', year}  (fy year = bitiş yılı: FY2025-26 → 2026) */
  function periodMonths(p) {
    if (p.kind === 'cal') return AYLAR.map((n, i) => ({ y: p.year, m: i + 1, name: n }));
    const out = [];
    for (let i = 0; i < 12; i++) {
      const m = ((6 + i) % 12) + 1,
        y = m >= 7 ? p.year - 1 : p.year;
      out.push({ y, m, name: AYLAR[m - 1] });
    }
    return out;
  }
  function periodLabel(p) {
    return p.kind === 'cal' ? String(p.year) : `FY${p.year - 1}-${String(p.year).slice(2)}`;
  }
  const ym = t => t.date.slice(0, 7);
  const key = (y, m) => `${y}-${String(m).padStart(2, '0')}`;

  function sortTx(a, b) {
    return (
      a.date.localeCompare(b.date) ||
      (a.ek || 'zz').localeCompare(b.ek || 'zz') ||
      (a.desc || '').localeCompare(b.desc || '')
    );
  }

  function block(ws, c0, title, hs, pb, rows) {
    const L = i => col(c0 + i);
    ws.merge(`${L(0)}2:${L(6)}2`);
    ws.set(`${L(0)}2`, title, hs);
    ws.style(`${L(0)}2:${L(6)}2`, hs);
    HDR.forEach((h, i) => {
      let v = h;
      if (h === 'MEBLAĞ') v = `MEBLAĞ (${pb})`;
      if (h === 'KUR') v = `KUR ${pb}→AUD`;
      ws.set(`${L(i)}3`, v, S.header);
    });
    const n = Math.max(SLOTS, rows.length);
    for (let k = 0; k < n; k++) {
      const r = FIRST + k,
        t = rows[k];
      if (t) {
        ws.set(`${L(0)}${r}`, { date: t.date }, S.dateIn);
        ws.set(`${L(1)}${r}`, t.category || '', S.text);
        const category = T((t.category || '').trim());
        const description = (t.desc || '').trim();
        const label =
          category && description && category.localeCompare(description, 'tr', { sensitivity: 'base' }) !== 0
            ? `${category} - ${description}`
            : description || category;
        ws.set(`${L(2)}${r}`, label, S.text);
        if (t.amount === null || t.amount === undefined || t.amount === '')
          ws.set(`${L(3)}${r}`, null, S.todo);
        else ws.set(`${L(3)}${r}`, Number(t.amount), S.moneyIn);
        if (t.currency === 'AUD' || t.rate > 0) ws.set(`${L(4)}${r}`, t.currency === 'AUD' ? 1 : Number(t.rate), S.rateIn);
        else ws.set(`${L(4)}${r}`, null, S.rateIn);
        ws.set(`${L(6)}${r}`, t.ek || '', S.center);
      } else {
        [0, 1, 2].forEach(i => ws.set(`${L(i)}${r}`, null, S.text));
        ws.set(`${L(3)}${r}`, null, S.money);
        ws.set(`${L(4)}${r}`, null, S.rateIn);
        ws.set(`${L(6)}${r}`, null, S.center);
      }
      ws.set(
        `${L(5)}${r}`,
        { f: `IF(OR(${L(3)}${r}="",${L(4)}${r}=""),"",ROUND(${L(3)}${r}*${L(4)}${r},2))` },
        S.money,
      );
    }
    const tot = FIRST + n;
    ws.merge(`${L(0)}${tot}:${L(2)}${tot}`);
    ws.set(`${L(0)}${tot}`, 'TOPLAM', S.totalLabel);
    ws.style(`${L(1)}${tot}:${L(2)}${tot}`, S.totalLabel);
    ws.set(`${L(3)}${tot}`, { f: `SUM(${L(3)}${FIRST}:${L(3)}${tot - 1})` }, S.totalMoney);
    ws.set(`${L(4)}${tot}`, null, S.totalLabel);
    ws.set(`${L(5)}${tot}`, { f: `SUM(${L(5)}${FIRST}:${L(5)}${tot - 1})` }, S.totalMoney);
    ws.set(`${L(6)}${tot}`, null, S.totalLabel);
    return tot;
  }

  function sourcesNote(txs) {
    const src = [...new Set(txs.filter(t => t.rateSource).map(t => t.rateSource))];
    return src.length ? 'Kur kaynakları: ' + src.join(', ') + ' (paranın yattığı gün).' : '';
  }

  // Keep purchase records visible but separate from operating cash flow.
  function purchaseSheet(wb, txs, props, period) {
    const rows = txs.filter(t => !t.pending && inPeriod(t,period) && Categories.isAcq(t)).sort(sortTx);
    if (!rows.length) return;
    const en = global.I18N?.lang === 'en';
    const ws = wb.addSheet(en ? 'PURCHASES' : 'ALIŞ');
    ws.freeze = 'A4';
    ws.merge('A1:I1');
    ws.set('A1',en ? 'Purchase payments and costs excluded from operating totals' : 'İşletme toplamı dışında tutulan alış ödemeleri ve masrafları', S.title);
    ['TARİH','EV','KATEGORİ','AÇIKLAMA','PARA BİRİMİ','MEBLAĞ','KUR','AUD','BELGE'].forEach((h,i)=>{
      ws.set(col(i+1)+'3',h,S.header);
      ws.width(i+1,[14,24,22,40,17,18,15,18,14][i]);
    });
    rows.forEach((t,i)=>{
      const r=i+4, home=props.find(p=>p.id===t.propertyId), cur=t.currency || home?.currency;
      ws.set('A'+r,{date:t.date},S.dateIn);
      ws.set('B'+r,home?.name || '',S.text);
      ws.set('C'+r,t.category,S.text);
      ws.set('D'+r,t.desc,S.text);
      ws.set('E'+r,cur,S.center);
      ws.set('F'+r,t.amount,S.moneyIn);
      ws.set('G'+r,cur==='AUD'?1:t.rate || null,S.rateIn);
      ws.set('H'+r,{f:`IF(OR(F${r}="",G${r}=""),"",ROUND(F${r}*G${r},2))`},S.money);
      ws.set('I'+r,t.ek,S.center);
    });
  }

  /** Bir evin dosyası. txs: o evin tüm aktif kayıtları */
  function houseWorkbook(prop, period, txs, plan, planNote) {
    txs = txs.filter(t => !t.pending); // onay bekleyenler TAHMİN sayfasında
    const pb = PB[prop.currency] || prop.currency;
    const months = periodMonths(period);
    const label = periodLabel(period);
    const wb = new Workbook();
    const totals = [];
    for (const mo of months) {
      const ws = wb.addSheet(mo.name);
      ws.landscape = true;
      ws.freeze = 'A4';
      ws.merge('A1:O1');
      ws.set('A1', `${mo.name.toLocaleUpperCase(LOC())} ${mo.y} – ${prop.name}`, S.title);
      const k = key(mo.y, mo.m);
      const mine = txs.filter(t => ym(t) === k).sort(sortTx);
      const t1 = block(
        ws,
        1,
        'GELİR',
        S.inHeader,
        pb,
        mine.filter(t => t.type === 'in'),
      );
      const t2 = block(
        ws,
        9,
        'GİDER',
        S.outHeader,
        pb,
        mine.filter(t => t.type === 'out' && !Categories.isAcq(t)),
      );
      totals.push({ name: mo.name, t1, t2 });
      WIDTHS.forEach((w, i) => {
        ws.width(1 + i, w);
        ws.width(9 + i, w);
      });
      ws.width(8, 3);
      const note = Math.max(t1, t2) + 2;
      ws.set(
        `A${note}`,
        'Mavi = girilen değer · Siyah = formül · Sarı = eksik bilgi. ' + sourcesNote(mine),
        S.note,
      );
    }
    // YILLIK
    const ws = wb.addSheet('YILLIK');
    ws.merge('A1:G1');
    ws.set(
      'A1',
      `${label} – ${prop.name} – ${T(period.kind === 'cal' ? 'YILLIK ÖZET' : 'AU MALİ YIL ÖZETİ')}`,
      S.title,
    );
    [
      'AY',
      `GELİR (${pb})`,
      `GİDER (${pb})`,
      `NET (${pb})`,
      'GELİR (AUD)',
      'GİDER (AUD)',
      'NET (AUD)',
    ].forEach((h, i) => ws.set(`${col(1 + i)}3`, h, S.header));
    totals.forEach((t, i) => {
      const r = 4 + i,
        ref = `'${t.name}'!`;
      ws.set(`A${r}`, `${months[i].name} ${months[i].y}`, S.text);
      ws.set(`B${r}`, { f: `${ref}D${t.t1}` }, S.link);
      ws.set(`C${r}`, { f: `${ref}L${t.t2}` }, S.link);
      ws.set(`D${r}`, { f: `B${r}-C${r}` }, S.money);
      ws.set(`E${r}`, { f: `${ref}F${t.t1}` }, S.link);
      ws.set(`F${r}`, { f: `${ref}N${t.t2}` }, S.link);
      ws.set(`G${r}`, { f: `E${r}-F${r}` }, S.money);
    });
    ws.set('A16', 'TOPLAM', S.totalLabel);
    'BCDEFG'.split('').forEach(c => ws.set(`${c}16`, { f: `SUM(${c}4:${c}15)` }, S.totalMoney));
    [14, 15, 15, 15, 15, 15, 15].forEach((w, i) => ws.width(1 + i, w));
    ws.set('A18', 'Yeşil = aylık sayfalardan gelen bağlantı.', S.note);
    purchaseSheet(wb,txs,[prop],period);
    if (plan && plan.length) planSheet(wb, `${label} – ${prop.name}`, pb, plan, planNote);
    return { wb, filename: T(`${label} - ${prop.name} Gelir Gider.xlsx`) };
  }

  /** TAHMİN: henüz onaylanmamış tekrarlayan kalemler, tahmini kurla. Aylık sayfalara ve YILLIK'a girmez. */
  function planSheet(wb, title, pb, plan, planNote) {
    const ws = wb.addSheet('TAHMİN');
    ws.freeze = 'A5';
    ws.merge('A1:H1');
    ws.set('A1', `${title} – ${T('TAHMİN (onaylanmamış kalemler)')}`, S.title);
    ws.set('A2', planNote || T('≈ tahmini kur'), S.note);
    ['VADE', 'TÜR', 'KATEGORİ', 'AÇIKLAMA', `MEBLAĞ (${pb})`, `≈ KUR ${pb}→AUD`, '≈ AUD', 'DURUM'].forEach(
      (h, i) => ws.set(`${col(1 + i)}4`, h, S.header),
    );
    let r = 5;
    for (const x of plan) {
      ws.set(`A${r}`, { date: x.dueDate }, S.estDate);
      ws.set(`B${r}`, x.type === 'in' ? 'Gelir' : 'Gider', S.estText);
      ws.set(`C${r}`, x.category || '', S.estText);
      ws.set(`D${r}`, x.desc || '', S.estText);
      ws.set(`E${r}`, x.type === 'in' ? Number(x.amount) : -Number(x.amount), S.estMoney);
      ws.set(`F${r}`, x.rate ? Number(x.rate) : null, S.estRate);
      ws.set(`G${r}`, { f: `IF(F${r}="","",ROUND(E${r}*F${r},2))` }, S.estMoney);
      ws.set(`H${r}`, x.state || 'planlı', S.estText);
      r++;
    }
    const last = r - 1;
    ws.set(`A${r}`, 'TOPLAM', S.totalLabel);
    ['B', 'C', 'D', 'F', 'H'].forEach(c => ws.set(`${c}${r}`, null, S.totalLabel));
    ws.set(`E${r}`, { f: `SUM(E5:E${last})` }, S.estTotal);
    ws.set(`G${r}`, { f: `SUM(G5:G${last})` }, S.estTotal);
    ws.set(
      `A${r + 2}`,
      'Gri = tahmin. Gelir artı, gider eksi yazılır. Onaylanınca gerçek kayıt olur ve gerçek günün kuruyla aylık sayfaya geçer.',
      S.note,
    );
    [12, 8, 18, 36, 16, 16, 14, 10].forEach((w, i) => ws.width(1 + i, w));
  }

  function inPeriod(t, period) {
    const ks = new Set(periodMonths(period).map(m => key(m.y, m.m)));
    return ks.has(ym(t));
  }

  function summarize(prop, txs, period) {
    const months = periodMonths(period);
    const s = { gelir: 0, gider: 0, gelirA: 0, giderA: 0, netA: months.map(() => 0) };
    for (const t of txs) {
      if (Categories.isAcq(t) || t.amount === null || t.amount === undefined || t.amount === '') continue;
      const i = months.findIndex(m => key(m.y, m.m) === ym(t));
      if (i < 0) continue;
      const a = Number(t.amount),
        aud = t.currency === 'AUD' ? a : t.rate > 0 ? Money.round(a * t.rate) : 0;
      if (t.type === 'in') {
        s.gelir = Money.add(s.gelir, a);
        s.gelirA = Money.add(s.gelirA, aud);
        s.netA[i] = Money.add(s.netA[i], aud);
      } else {
        s.gider = Money.add(s.gider, a);
        s.giderA = Money.add(s.giderA, aud);
        s.netA[i] = Money.add(s.netA[i], -aud);
      }
    }
    return s;
  }
  const r2 = x => Math.round(x * 100) / 100;

  /** Tüm mülkler ÖZET dosyası */
  function summaryWorkbook(props, allTx, period, plans, planNote) {
    allTx = allTx.filter(t => !t.pending);
    const label = periodLabel(period);
    const months = periodMonths(period);
    const wb = new Workbook();
    const ws = wb.addSheet('ÖZET');
    ws.freeze = 'A4';
    const est = !!plans;
    ws.merge(est ? 'A1:K1' : 'A1:I1');
    ws.set('A1', `${label} – TÜM MÜLKLER ÖZETİ`, S.title);
    [
      'EV',
      'ÜLKE',
      'PARA BİRİMİ',
      'GELİR',
      'GİDER',
      'NET',
      'GELİR (AUD)',
      'GİDER (AUD)',
      'NET (AUD)',
      ...(est ? ['≈ BEKLENEN NET (AUD)', '≈ YIL SONU NET (AUD)'] : []),
    ].forEach((h, i) => ws.set(`${col(1 + i)}3`, h, S.header));
    let r = 4;
    const sums = props.map(p =>
      summarize(
        p,
        allTx.filter(t => t.propertyId === p.id),
        period,
      ),
    );
    props.forEach((p, i) => {
      const s = sums[i];
      ws.set(`A${r}`, p.name, S.text);
      ws.set(`B${r}`, p.country, S.center);
      ws.set(`C${r}`, PB[p.currency], S.center);
      ws.set(`D${r}`, r2(s.gelir), S.moneyIn);
      ws.set(`E${r}`, r2(s.gider), S.moneyIn);
      ws.set(`F${r}`, { f: `D${r}-E${r}` }, S.money);
      ws.set(`G${r}`, r2(s.gelirA), S.moneyIn);
      ws.set(`H${r}`, r2(s.giderA), S.moneyIn);
      ws.set(`I${r}`, { f: `G${r}-H${r}` }, S.money);
      if (est) {
        const pl = plans[p.id] || [];
        ws.set(
          `J${r}`,
          Money.sum(pl, x => x.rate ? (x.type === 'in' ? 1 : -1) * x.amount * x.rate : 0),
          S.estMoney,
        );
        ws.set(`K${r}`, { f: `I${r}+J${r}` }, S.estMoney);
      }
      r++;
    });
    const last = r - 1;
    r++;
    for (const cur of [...new Set(props.map(p => p.currency))]) {
      const pb = PB[cur];
      ws.set(`A${r}`, `TOPLAM ${pb}`, S.totalLabel);
      ws.set(`B${r}`, null, S.totalLabel);
      ws.set(`C${r}`, pb, S.totalLabel);
      (est ? 'DEFGHIJK' : 'DEFGHI')
        .split('')
        .forEach(c =>
          ws.set(
            `${c}${r}`,
            { f: `SUMIF($C$4:$C$${last},"${pb}",${c}4:${c}${last})` },
            'JK'.includes(c) ? S.estTotal : S.totalMoney,
          ),
        );
      r++;
    }
    ws.set(`A${r}`, 'GENEL TOPLAM (AUD)', S.grandLabel);
    'BCDEF'.split('').forEach(c => ws.set(`${c}${r}`, null, S.grandLabel));
    'GHI'.split('').forEach(c => ws.set(`${c}${r}`, { f: `SUM(${c}4:${c}${last})` }, S.grandMoney));
    if (est) 'JK'.split('').forEach(c => ws.set(`${c}${r}`, { f: `SUM(${c}4:${c}${last})` }, S.estTotal));
    ws.set(
      `A${r + 2}`,
      "Mavi değerler her evin dosyasındaki toplamlardır. TL ve USD birbiriyle toplanmaz; ortak para birimi AUD'dir.",
      S.note,
    );
    if (est)
      ws.set(
        `A${r + 3}`,
        'Gri sütunlar tahmindir (onaylanmamış tekrarlayan kalemler). ' + (planNote || ''),
        S.note,
      );
    [22, 8, 12, 15, 15, 15, 15, 15, 15, 18, 18].slice(0, est ? 11 : 9).forEach((w, i) => ws.width(1 + i, w));

    // AYLIK NET (AUD)
    const w2 = wb.addSheet('AYLIK NET (AUD)');
    w2.merge('A1:N1');
    w2.set('A1', `${label} – ${T('AYLIK NET (AUD)')}`, S.title);
    ['EV', ...months.map(m => m.name.slice(0, 3)), 'TOPLAM'].forEach((h, i) =>
      w2.set(`${col(1 + i)}3`, h, S.header),
    );
    r = 4;
    props.forEach((p, i) => {
      w2.set(`A${r}`, p.name, S.text);
      sums[i].netA.forEach((v, m) => w2.set(`${col(2 + m)}${r}`, r2(v), S.moneyIn));
      w2.set(`N${r}`, { f: `SUM(B${r}:M${r})` }, S.totalMoney);
      r++;
    });
    w2.set(`A${r}`, 'TOPLAM', S.totalLabel);
    for (let m = 0; m < 13; m++) {
      const c = col(2 + m);
      w2.set(`${c}${r}`, { f: `SUM(${c}4:${c}${r - 1})` }, S.totalMoney);
    }
    w2.width(1, 12);
    for (let m = 0; m < 13; m++) w2.width(2 + m, 11);

    purchaseSheet(wb,allTx,props,period);
    // ORTAK GİDERLER
    const w3 = wb.addSheet('ORTAK GİDERLER');
    w3.merge('A1:F1');
    w3.set('A1', `${label} – ORTAK GİDERLER`, S.title);
    ['TARİH', 'AÇIKLAMA', 'TOPLAM', 'PARA BİRİMİ', 'EV', 'PAY'].forEach((h, i) =>
      w3.set(`${col(1 + i)}3`, h, S.header),
    );
    const shared = allTx.filter(t => t.sharedId && inPeriod(t, period)).sort(sortTx);
    r = 4;
    for (const t of shared) {
      const p = props.find(x => x.id === t.propertyId);
      w3.set(`A${r}`, { date: t.date }, S.dateIn);
      w3.set(`B${r}`, t.sharedDesc || t.desc, S.text);
      w3.set(`C${r}`, Number(t.sharedTotal || 0), S.moneyIn);
      w3.set(`D${r}`, PB[t.currency], S.center);
      w3.set(`E${r}`, p ? p.name : '?', S.text);
      w3.set(`F${r}`, Number(t.amount), S.moneyIn);
      r++;
    }
    if (!shared.length) {
      w3.set('A4', 'Bu dönemde ortak gider yok.', S.note);
    }
    [12, 38, 12, 12, 10, 12].forEach((w, i) => w3.width(1 + i, w));
    return { wb, filename: T(`${label} - ÖZET Tüm Mülkler.xlsx`) };
  }

  function sharedGroups(transactions, period) {
    const groups = new Map();
    for (const tx of transactions.filter(t => t.sharedId && !t.pending && inPeriod(t, period)).sort(sortTx)) {
      if (!groups.has(tx.sharedId)) groups.set(tx.sharedId, []);
      groups.get(tx.sharedId).push(tx);
    }
    return Array.from(groups.values());
  }

  function sharedWorkbook(properties, transactions, period) {
    const wb = new Workbook();
    const ws = wb.addSheet('ORTAK KAYITLAR');
    const label = periodLabel(period);
    ws.merge('A1:I1');
    ws.set('A1', `${label} · Ortak gelir ve giderler`, S.title);
    ['Tarih', 'Açıklama', 'Ortak kayıt ID', 'Para birimi', 'Toplam', 'Ev', 'Evin payı', 'Ek', 'Tür'].forEach(
      (header, index) => ws.set(`${col(index + 1)}3`, header, S.header),
    );
    let row = 4;
    for (const parts of sharedGroups(transactions, period)) {
      for (const [index, tx] of parts.entries()) {
        ws.set(`A${row}`, { date: tx.date }, S.dateIn);
        ws.set(`B${row}`, tx.sharedDesc || tx.desc, S.text);
        ws.set(`C${row}`, tx.sharedId, S.text);
        ws.set(`D${row}`, tx.currency, S.center);
        if (index === 0) ws.set(`E${row}`, Number(tx.sharedTotal), S.moneyIn);
        ws.set(`F${row}`, properties.find(p => p.id === tx.propertyId)?.name || '?', S.text);
        ws.set(`G${row}`, Number(tx.amount), S.moneyIn);
        if (tx.ek) ws.set(`H${row}`, tx.ek, S.text);
        ws.set(`I${row}`, tx.type === 'in' ? 'Gelir' : 'Gider', S.text);
        row++;
      }
    }
    if (row === 4) ws.set('A4', 'Bu dönemde ortak kayıt yok.', S.note);
    [14, 36, 39, 15, 17, 20, 16, 12, 10].forEach((width, index) => ws.width(index + 1, width));
    return { wb, filename: T(`${label} - Ortak Giderler.xlsx`) };
  }

  global.KiraExport = {
    houseWorkbook,
    summaryWorkbook,
    sharedGroups,
    sharedWorkbook,
    periodMonths,
    periodLabel,
    inPeriod,
    AYLAR,
    PB,
  };
})(typeof window !== 'undefined' ? window : globalThis);
