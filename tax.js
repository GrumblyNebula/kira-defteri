'use strict';

const RentalTax = (() => {
  const profiles = {
    AU: { label: 'Avustralya', currency: 'AUD', kind: 'fy', countries: ['US', 'TR', 'AU'] },
    US: { label: 'ABD', currency: 'USD', kind: 'cal', countries: ['US'] },
    TR: { label: 'Türkiye', currency: 'TRY', kind: 'cal', countries: ['TR'] },
  };

  function report(
    properties,
    entries,
    jurisdiction,
    year,
    mode = 'interest',
    onlyVerified = false,
    owner = 'joint',
  ) {
    entries = entries.flatMap(t => {
      if (t.type !== 'out' || t.pending || mode === 'all') return [t];
      if (t.loanId) {
        const parts = [
          { ...t, amount: t.interest, category: 'Kredi Faizi', interestReview: t.interestVerified !== true },
          { ...t, amount: t.principal, category: 'Kredi Anapara' },
        ];
        const selected = mode === 'split' ? parts : [parts[mode === 'interest' ? 0 : 1]];
        return onlyVerified && jurisdiction === 'AU'
          ? selected.filter(x => !x.interestReview && x.amount !== 0)
          : selected.filter(x => x.amount !== 0);
      }
      if (
        mode !== 'split' &&
        ['Kredi', mode === 'interest' ? 'Kredi Anapara' : 'Kredi Faizi'].includes(t.category)
      )
        return [];
      return [t];
    });
    const config = profiles[jurisdiction];
    const period = { kind: config.kind, year };
    const propertyIndex = new Map(
      properties.filter(p => config.countries.includes(Countries.normalize(p.country))).map(p => [p.id, p]),
    );
    const rows = entries
      .filter(
        entry =>
          !entry.pending &&
          Mortgage.valid(entry.date) &&
          propertyIndex.has(entry.propertyId) &&
          KiraExport.inPeriod(entry, period),
      )
      .map(entry => {
        const property = propertyIndex.get(entry.propertyId);
        const currency = entry.currency || property.currency;
        const rate =
          currency === config.currency
            ? 1
            : jurisdiction === 'AU' && !entry.monthOnly && Number.isFinite(entry.rate) && entry.rate > 0
              ? entry.rate
              : null;
        const share = ownershipShare(property, entry.date, owner, jurisdiction);
        const cents = part => Math.round(entry.amount * rate * part * 100);
        // İkinci kişiye kalan yazılır: iki kişinin toplamı ortak toplamla kuruşu kuruşuna tutar
        const whole = owner === 'o2' && share !== null ? ownershipShare(property, entry.date, 'joint', jurisdiction) : null;
        return {
          ...entry,
          property,
          currency,
          share,
          reportingRate: rate,
          interestReview:
            !!entry.interestReview ||
            (entry.loanId && entry.category === 'Kredi' && entry.interestVerified !== true),
          reportingAmount:
            rate === null || share === null
              ? null
              : (whole === null ? cents(share) : cents(whole) - cents(ownershipShare(property, entry.date, 'o1', jurisdiction))) / 100,
        };
      })
      .filter(r => r.share !== 0)
      .sort((a, b) => a.date.localeCompare(b.date));
    return { config, period, rows, jurisdiction, mode, onlyVerified };
  }

  function workbook(data, taxpayer) {
    const { Workbook, S, col } = MiniXLSX;
    const wb = new Workbook();
    const summary = wb.addSheet('ÖZET');
    const detail = wb.addSheet('İŞLEMLER');
    const title = `${data.config.label} · ${KiraExport.periodLabel(data.period)} · ${data.config.currency}`;
    summary.set('A1', title, S.title);
    summary.set('A2', taxpayer, S.text);
    summary.set(
      'A3',
      'Mortgage görünümü: ' +
        data.mode +
        ' · Tahmini faiz/kur ve sahiplik payı işlem sayfasında. Vergi indirimi için banka belgesiyle kontrol edin.',
      S.note,
    );
    const fields = [
      ['in', 'Kira geliri'],
      ['out', 'Gider'],
      ['foreign-tax', 'Yabancı ülkede ödenen vergi'],
    ];
    const countries = [...new Set(data.rows.map(row => row.property.country))];
    [
      'Ülke',
      ...fields.map(([, label]) => label),
      'Kur eksik',
      'İşlem günü eksik',
      'Faiz inceleme',
      'Tahmini kur',
    ].forEach((label, index) => summary.set(`${col(index + 1)}5`, label, S.header));
    countries.forEach((country, index) => {
      const lines = data.rows.filter(row => row.property.country === country);
      const row = 6 + index;
      summary.set(`A${row}`, country, S.text);
      fields.forEach(([type], field) => {
        const values = lines.filter(line => line.type === type && line.reportingAmount !== null);
        summary.set(
          `${col(field + 2)}${row}`,
          values.reduce((sum, line) => sum + Math.round(line.reportingAmount * 100), 0) / 100,
          S.moneyIn,
        );
      });
      summary.set(`E${row}`, lines.filter(line => line.reportingAmount === null).length, S.text);
      summary.set(`F${row}`, lines.filter(line => line.monthOnly).length, S.text);
      summary.set(`G${row}`, lines.filter(x => x.interestReview).length, S.text);
      summary.set(`H${row}`, lines.filter(x => x.rateEst).length, S.text);
    });
    const headers = [
      'Ev',
      'Ülke',
      'Tarih / ay',
      'Tür',
      'Kategori',
      'Beyan satırı (yol gösterici)',
      'Açıklama',
      'Para birimi',
      'Tutar',
      'Kur',
      'Kur tarihi',
      'Kur kaynağı',
      data.config.currency,
      'Ek',
      'Belge',
      'Sahiplik %',
      'Faiz kontrolü',
      'Kur kontrolü',
    ];
    headers.forEach((name, i) => detail.set(`${col(i + 1)}1`, name, S.header));
    data.rows.forEach((line, index) => {
      const row = index + 2;
      const values = [
        line.property.name,
        line.property.country,
        line.monthOnly ? line.date.slice(0, 7) : line.date,
        fields.find(([type]) => type === line.type)?.[1] || line.type,
        line.category,
        line.type === 'foreign-tax' ? '' : Categories.line(line.category, data.jurisdiction, line.type),
        line.desc,
        line.currency,
        line.amount,
        line.reportingRate,
        line.reportingRate === 1 && line.currency === data.config.currency ? '' : line.rateDate,
        line.reportingRate === 1 && line.currency === data.config.currency
          ? 'Aynı para birimi'
          : line.rateSource,
        line.reportingAmount,
        line.ek,
        line.documentPath,
        line.share === null ? 'Eksik' : line.share * 100,
        line.category === 'Kredi Faizi' && line.loanId
          ? line.interestReview
            ? 'Tahmini / incele'
            : 'Banka doğrulamalı'
          : line.interestReview
            ? 'İncele'
            : '',
        line.rateEst ? 'Tahmini' : line.reportingRate == null ? 'Eksik' : 'Kayıtlı',
      ];
      values.forEach((value, colIndex) => {
        if (value !== undefined && value !== null)
          detail.set(`${col(colIndex + 1)}${row}`, value, [8, 12].includes(colIndex) ? S.moneyIn : S.text);
      });
    });
    [19, 18, 20, 32, 15, 22, 20, 20].forEach((width, index) => summary.width(index + 1, width));
    [16, 10, 16, 28, 20, 34, 40, 15, 14, 15, 14, 24, 14, 13, 55, 15, 25, 18].forEach((width, index) =>
      detail.width(index + 1, width),
    );
    // Kategori özeti — muhasebeciye beyan satırına göre gruplanmış toplamlar
    const cats = wb.addSheet('KATEGORİLER');
    cats.set('A1', `${title} · ${I18N.t('Kategori özeti')}`, S.title);
    cats.set('A2', 'Beyan satırları yol göstericidir; nihai sınıflandırmayı muhasebeci yapar.', S.note);
    [
      'Tür',
      'Kategori',
      'Beyan satırı (yol gösterici)',
      `Toplam (${data.config.currency})`,
      'Kayıt sayısı',
      'Kur eksik',
    ].forEach((h, i) => cats.set(`${col(i + 1)}4`, h, S.header));
    const groups = new Map();
    for (const line of data.rows) {
      const k = `${line.type}|${line.category || ''}`;
      if (!groups.has(k))
        groups.set(k, { type: line.type, category: line.category || '', total: 0, count: 0, missing: 0 });
      const g = groups.get(k);
      g.count++;
      if (line.reportingAmount === null) g.missing++;
      else g.total += Math.round(line.reportingAmount * 100);
    }
    const order = { in: 0, out: 1, 'foreign-tax': 2 };
    [...groups.values()]
      .sort((a, b) => order[a.type] - order[b.type] || a.category.localeCompare(b.category, 'tr'))
      .forEach((g, i) => {
        const r = 5 + i;
        cats.set(`A${r}`, fields.find(([type]) => type === g.type)?.[1] || g.type, S.text);
        cats.set(`B${r}`, g.category, S.text);
        cats.set(
          `C${r}`,
          g.type === 'foreign-tax' ? '' : Categories.line(g.category, data.jurisdiction, g.type),
          S.text,
        );
        cats.set(`D${r}`, g.total / 100, S.moneyIn);
        cats.set(`E${r}`, g.count, S.text);
        cats.set(`F${r}`, g.missing, S.text);
      });
    [22, 32, 44, 18, 13, 11].forEach((w, i) => cats.width(i + 1, w));
    return wb;
  }

  return { profiles, report, workbook };
})();
