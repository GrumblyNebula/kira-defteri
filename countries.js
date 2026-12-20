/* Ülke tablosu — tek kaynak. Kodlar: US, TR, AU.
   Eski kayıtlardaki "ABD", "USA", "Türkiye" gibi yazımlar normalize() ile koda çevrilir. */
'use strict';
const Countries = (() => {
  const list = {
    US: { code: 'US', label: 'ABD', name: 'Amerika Birleşik Devletleri', folder: 'ABD', currency: 'USD' },
    TR: { code: 'TR', label: 'Türkiye', name: 'Türkiye', folder: 'TR', currency: 'TRY' },
    AU: { code: 'AU', label: 'Avustralya', name: 'Avustralya', folder: 'AU', currency: 'AUD' },
  };
  const aliases = {
    US: 'US',
    USA: 'US',
    ABD: 'US',
    AMERIKA: 'US',
    AMERİKA: 'US',
    'UNITED STATES': 'US',
    TR: 'TR',
    TUR: 'TR',
    TURKIYE: 'TR',
    TÜRKİYE: 'TR',
    TURKEY: 'TR',
    AU: 'AU',
    AUS: 'AU',
    AVUSTRALYA: 'AU',
    AUSTRALIA: 'AU',
  };
  function normalize(value) {
    if (typeof value !== 'string') return null;
    const key = value.trim().toLocaleUpperCase('tr-TR');
    return aliases[key] || aliases[key.normalize('NFD').replace(/[̀-ͯ]/g, '')] || null;
  }
  const get = code => list[normalize(code) || ''] || null;
  const label = code => get(code)?.label || String(code || '');
  return { list, codes: Object.keys(list), normalize, get, label };
})();
