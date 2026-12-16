/* Ev kartı ikonları — tek renkli çizgi SVG'ler (emoji yerine; her cihazda aynı görünür).
   Eski kayıtlardaki emoji değerleri legacy() ile yeni anahtarlara çevrilir. */
'use strict';
const HomeIcons = (() => {
  const paths = {
    house: ['Ev', 'M3 10.5 12 3l9 7.5M5.5 9v11h13V9M10 20v-5.5h4V20'],
    apartment: ['Apartman', 'M5 21V4h10v17M15 9h4v12M3 21h18M8 7.5h1M11 7.5h1M8 11h1M11 11h1M8 14.5h1M11 14.5h1M9 21v-3h2v3'],
    villa: ['Bahçeli ev', 'M2 11.5 8.5 6l6.5 5.5M4 10v10h9V10M7 20v-4h3v4M15 20h7M18.5 20v-5M18.5 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z'],
    city: ['Şehir', 'M3 21h18M4 21V10h5v11M9 21V5h6v16M15 21v-8h5v8M11.5 8h1M11.5 11h1M11.5 14h1M6 13h1M6 16h1M17 16h1'],
    homes: ['Site', 'M2 12.5 7 8.5l5 4M3.5 11.5V20h7v-8.5M12 12.5l5-4 5 4M13.5 11.5V20h7v-8.5M2 20h20'],
    key: ['Anahtar', 'M11 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM11 12h10M17 12v3M20 12v2.5'],
    palm: ['Palmiye', 'M12 21c0-5 1-9 3-12M15 9c-2-3-6-3-8-1 3-.5 5 .3 8 1ZM15 9c1-3 5-4 7-2-3 0-5 .8-7 2ZM15 9c3 0 6 2 6 5-2-2-4-3-6-5ZM6 21h12'],
    waves: ['Sahil', 'M2 8c2 0 2-1.5 4-1.5S8 8 10 8s2-1.5 4-1.5S16 8 18 8s2-1.5 4-1.5M2 13c2 0 2-1.5 4-1.5S8 13 10 13s2-1.5 4-1.5S16 13 18 13s2-1.5 4-1.5M2 18c2 0 2-1.5 4-1.5S8 18 10 18s2-1.5 4-1.5S16 18 18 18s2-1.5 4-1.5'],
    leaf: ['Bahçe', 'M5 19c0-8 5-14 15-15 0 10-6 15-14 15ZM5 19l8-8'],
    mountain: ['Dağ', 'M2 20 9 7l4 7 2-3 7 9ZM7.5 10.5 9 12l1.5-1.5'],
    shared: ['Ortak', 'M4 8h14l-3.5-3.5M20 16H6l3.5 3.5'],
  };
  const legacyMap = { '🏠': 'house', '🏢': 'apartment', '🏡': 'villa', '🏙️': 'city', '🏙': 'city', '🏘️': 'homes', '🏘': 'homes',
    '🔑': 'key', '🌴': 'palm', '🌊': 'waves', '🌿': 'leaf', '⛰️': 'mountain', '⛰': 'mountain', '🇦🇺': 'house', '🇹🇷': 'house', '🇺🇸': 'house' };
  const legacy = (value) => (paths[value] ? value : legacyMap[value] || 'house');
  const svg = (id, cls = 'hi') => {
    const [label, d] = paths[legacy(id)];
    return `<svg class="${cls}" viewBox="0 0 24 24" role="img" aria-label="${label}"><path d="${d}"/></svg>`;
  };
  const choices = Object.entries(paths).filter(([id]) => id !== 'shared').map(([id, [label]]) => ({ id, label }));
  return { svg, legacy, choices };
})();
