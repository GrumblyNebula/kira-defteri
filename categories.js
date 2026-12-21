/* Gelir/gider kategorileri — tek liste, her ülkenin beyan satırına eşlenir.
   "key" kayıtlarda saklanan değerdir (eski sürümlerle uyumlu Türkçe ad).
   Eşlemeler yol göstericidir; hangi kalemin nasıl düşüleceğine muhasebeci karar verir. */
'use strict';
const Categories = (() => {
  const R = ['rental'],
    RO = ['rental', 'own'],
    ALL = ['rental', 'own', 'land'];
  const list = [
    // ---- Gelir ----
    {
      key: 'Kira',
      type: 'in',
      en: 'Rent',
      uses: R,
      au: 'Gross rent',
      us: 'Line 3 · Rents received',
      tr: 'Kira geliri',
    },
    {
      key: 'Diğer kira geliri',
      type: 'in',
      en: 'Other rental income',
      uses: R,
      au: 'Other rental-related income',
      us: 'Line 3 · Rents received',
      tr: 'Kira geliri',
    },
    {
      key: 'Sigorta tazminatı',
      type: 'in',
      en: 'Insurance payout',
      uses: ALL,
      au: 'Other rental-related income',
      us: 'Line 3 / other income',
      tr: '—',
    },
    {
      key: 'Diğer',
      type: 'in',
      en: 'Other',
      uses: ALL,
      au: 'Other rental-related income',
      us: 'Line 3 · Rents received',
      tr: '—',
    },
    // ---- Gider ----
    {
      key: 'Kredi Faizi',
      type: 'out',
      en: 'Loan interest',
      uses: ALL,
      au: 'Interest on loans',
      us: 'Line 12 · Mortgage interest',
      tr: 'Faiz (konutta indirilmeyebilir, teyit et)',
    },
    {
      key: 'Kredi',
      type: 'out',
      en: 'Loan repayment (principal + interest)',
      uses: ALL,
      au: 'Interest on loans (interest part only)',
      us: 'Line 12 (interest part only)',
      tr: 'Faiz kısmı (teyit et)',
    },
    {
      key: 'Kredi Anapara',
      type: 'out',
      en: 'Loan principal',
      uses: ALL,
      au: 'Not deductible',
      us: 'Not deductible',
      tr: 'İndirilemez',
    },
    {
      key: 'Kredi Açılış Masrafı',
      type: 'out',
      en: 'Borrowing costs',
      uses: ALL,
      au: 'Borrowing expenses (over 5 years)',
      us: 'Amortised over loan term',
      tr: '—',
    },
    {
      key: 'Emlak Vergisi',
      type: 'out',
      group: 'tax',
      en: 'Property tax / council rates',
      uses: ALL,
      au: 'Council rates / Land tax',
      us: 'Line 16 · Taxes',
      tr: 'Emlak vergisi',
    },
    {
      key: 'Gelir vergisi',
      type: 'out',
      en: 'Income tax (this property)',
      uses: R,
      group: 'tax',
      au: 'Not a rental deduction (personal income tax)',
      us: 'Not deductible on Schedule E',
      tr: 'Kira geliri beyannamesiyle ödenen vergi',
    },
    {
      key: 'Aidat/HOA',
      type: 'out',
      en: 'HOA / strata / body corporate',
      uses: RO,
      au: 'Body corporate fees',
      us: 'Line 19 · Other (HOA)',
      tr: 'Aidat',
    },
    {
      key: 'Yönetim Ücreti',
      type: 'out',
      en: 'Property management fee',
      uses: R,
      au: 'Property agent fees and commissions',
      us: 'Line 11 · Management fees',
      tr: '—',
    },
    {
      key: 'İlan ve Kiracı Bulma',
      type: 'out',
      en: 'Advertising & leasing',
      uses: R,
      au: 'Advertising for tenants',
      us: 'Line 5 · Advertising / Line 8 · Commissions',
      tr: '—',
    },
    {
      key: 'Sigorta',
      type: 'out',
      en: 'Insurance',
      uses: ALL,
      au: 'Insurance',
      us: 'Line 9 · Insurance',
      tr: 'Sigorta',
    },
    {
      key: 'Tamir/Bakım',
      type: 'out',
      en: 'Repairs & maintenance',
      uses: RO,
      au: 'Repairs and maintenance',
      us: 'Line 14 · Repairs',
      tr: 'Onarım ve bakım',
    },
    {
      key: 'Temizlik/Bahçe/Haşere',
      type: 'out',
      en: 'Cleaning, garden & pest control',
      uses: ALL,
      au: 'Gardening / pest control / cleaning',
      us: 'Line 7 · Cleaning and maintenance',
      tr: '—',
    },
    {
      key: 'Faturalar',
      type: 'out',
      en: 'Utilities (paid by owner)',
      uses: RO,
      au: 'Water charges / utilities',
      us: 'Line 17 · Utilities',
      tr: 'Aydınlatma, ısıtma, su, asansör',
    },
    {
      key: 'Muhasebe',
      type: 'out',
      en: 'Accounting',
      uses: ALL,
      au: 'Bookkeeping / tax agent fees',
      us: 'Line 10 · Legal and professional fees',
      tr: '—',
    },
    {
      key: 'Hukuk',
      type: 'out',
      en: 'Legal',
      uses: ALL,
      au: 'Legal expenses',
      us: 'Line 10 · Legal and professional fees',
      tr: '—',
    },
    {
      key: 'Banka ve Transfer Ücretleri',
      type: 'out',
      en: 'Bank & transfer fees',
      uses: ALL,
      au: 'Sundry rental expenses',
      us: 'Line 19 · Other',
      tr: '—',
    },
    {
      key: 'Seyahat',
      type: 'out',
      en: 'Travel',
      uses: R,
      au: 'Not deductible (residential rental)',
      us: 'Line 6 · Auto and travel',
      tr: '—',
    },
    {
      key: 'Eşya Alımı',
      type: 'out',
      en: 'Furniture & appliances',
      uses: RO,
      au: 'Decline in value (capital allowances)',
      us: 'Line 18 · Depreciation',
      tr: 'Amortisman',
    },
    {
      key: 'Tadilat/İyileştirme',
      type: 'out',
      en: 'Renovation / improvement',
      uses: RO,
      au: 'Capital works deductions',
      us: 'Line 18 · Depreciation',
      tr: 'Maliyete eklenir / amortisman',
    },
    {
      key: 'Alış Ödemesi',
      type: 'out',
      en: 'Purchase payment (deposit / price)',
      uses: ALL,
      group: 'acq',
      au: 'Capital cost (CGT cost base)',
      us: 'Basis (not deductible)',
      tr: 'Maliyete eklenir',
    },
    {
      key: 'Alış Masrafı',
      type: 'out',
      en: 'Purchase cost (stamp duty, legal, conveyancer…)',
      uses: ALL,
      group: 'acq',
      au: 'Capital cost (CGT cost base)',
      us: 'Basis (not deductible)',
      tr: 'Maliyete eklenir',
    },
    {
      key: 'Tapu ve Harita',
      type: 'out',
      group: 'acq',
      en: 'Title deed & survey',
      uses: ['own', 'land'],
      au: 'Capital cost (not deductible)',
      us: 'Capital cost (not deductible)',
      tr: 'Maliyete eklenir',
    },
    {
      key: 'Diğer',
      type: 'out',
      en: 'Other',
      uses: ALL,
      au: 'Sundry rental expenses',
      us: 'Line 19 · Other',
      tr: 'Diğer',
    },
  ];
  const find = (key, type) =>
    list.find(c => c.key === key && (!type || c.type === type)) || list.find(c => c.key === key);
  /** Bu tür ve mülk kullanımı için kategori anahtarları (seçili eski değer listede yoksa sona eklenir) */
  function keys(type, use = 'rental', current) {
    const out = list.filter(c => c.type === type && c.uses.includes(use)).map(c => c.key);
    if (current && !out.includes(current)) out.push(current);
    return out;
  }
  const label = (key, lang = 'tr', type) => (lang === 'en' ? find(key, type)?.en || key : key);
  /** jurisdiction: AU | US | TR */
  const line = (key, jurisdiction, type) => {
    const c = find(key, type);
    if (!c) return '';
    return { AU: c.au, US: c.us, TR: c.tr }[jurisdiction] || '';
  };
  /** Kategori türü: income | opex (işletme gideri) | tax (vergi) | acq (alış) | loan (kredi) */
  const LOAN = ['Kredi', 'Kredi Faizi', 'Kredi Anapara', 'Kredi Açılış Masrafı'];
  const group = (key, type) => {
    const c = find(key, type);
    if (c?.group) return c.group;
    if (type === 'in' || c?.type === 'in') return 'income';
    if (LOAN.includes(key)) return 'loan';
    return 'opex';
  };
  /** Alış kaydı mı (yıllık gelir-gider toplamlarına girmez, ayrı gösterilir) */
  const isAcq = t => !!t && t.type === 'out' && (t.acqPart || group(t.category, 'out') === 'acq');
  return { list, keys, label, line, group, isAcq };
})();
