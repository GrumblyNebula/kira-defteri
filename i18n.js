/* Dil desteği (TR / EN).
   Kaynak dil Türkçe. EN seçiliyse ekrandaki metinler sözlükle çevrilir:
   - birebir eşleşme ("Kaydet" → "Save")
   - kalıp: "{0} kayıt içe aktarıldı" → "{0} records imported"
   Kullanıcı verisi (ev adı, açıklama) sözlükte olmadığı için değişmez;
   data-no-i18n işaretli alanlara hiç dokunulmaz. Dil değişince sayfa yeniden yüklenir. */
'use strict';
const I18N = (() => {
  const KEY = 'mulk-defteri.lang';
  let lang = 'tr';
  try {
    if (localStorage.getItem(KEY) === 'en') lang = 'en';
  } catch {}
  document.documentElement.lang = lang;

  const MONTHS = {
    tr: [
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
    ],
    en: [
      'January',
      'February',
      'March',
      'April',
      'May',
      'June',
      'July',
      'August',
      'September',
      'October',
      'November',
      'December',
    ],
  };

  const exact = new Map();
  const patterns = [];
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  /** Sözlük ekle: anahtarlarda {0}, {1}… yer tutucu olabilir */
  function add(dict) {
    for (const [tr, en] of Object.entries(dict)) {
      if (/\{\d\}/.test(tr)) {
        const order = [];
        const re = new RegExp(
          '^' +
            esc(tr).replace(/\\\{(\d)\\\}/g, (_, i) => {
              order.push(+i);
              return '([\\s\\S]+?)';
            }) +
            '$',
        );
        patterns.push([re, order, en]);
      } else exact.set(tr, en);
    }
  }

  function tCore(core) {
    if (exact.has(core)) return exact.get(core);
    for (const [re, order, en] of patterns) {
      const m = re.exec(core);
      if (m)
        return en.replace(/\{(\d)\}/g, (_, i) => {
          const v = m[order.indexOf(+i) + 1] ?? '';
          const tv = v.trim() && v.trim() !== core ? tCore(v.trim()) : null;
          return tv ?? v;
        });
    }
    return null;
  }
  /** Metni çevir (EN değilse olduğu gibi döner). Baştaki/sondaki boşluklar korunur; çok satırlı metin satır satır çevrilir. */
  function t(s) {
    if (lang !== 'en' || typeof s !== 'string' || !s.trim()) return s;
    if (s.includes('\n')) return s.split('\n').map(t).join('\n');
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
    const out = tCore(m[2]);
    return out === null ? s : m[1] + out + m[3];
  }

  // ---- DOM çevirisi ----
  const ATTRS = ['placeholder', 'title', 'aria-label', 'label'];
  const skip = el => !el || el.closest?.('[data-no-i18n], code, script, style, textarea');
  function translateText(node) {
    const p = node.parentElement;
    if (skip(p)) return;
    const v = node.nodeValue;
    const out = t(v);
    if (out !== v) node.nodeValue = out;
  }
  function translateEl(el) {
    if (skip(el)) return;
    for (const a of ATTRS)
      if (el.hasAttribute && el.hasAttribute(a)) {
        const v = el.getAttribute(a);
        const out = t(v);
        if (out !== v) el.setAttribute(a, out);
      }
  }
  function translateTree(root) {
    if (lang !== 'en' || !root) return;
    if (root.nodeType === 3) return translateText(root);
    if (root.nodeType !== 1) return;
    translateEl(root);
    root.querySelectorAll('*').forEach(translateEl);
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) translateText(n);
  }
  function start() {
    if (lang !== 'en') return;
    document.title = t(document.title);
    translateTree(document.body);
    new MutationObserver(list => {
      for (const m of list) {
        if (m.type === 'characterData') translateText(m.target);
        else if (m.type === 'attributes') translateEl(m.target);
        else m.addedNodes.forEach(translateTree);
      }
    }).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ATTRS,
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();

  return {
    get lang() {
      return lang;
    },
    add,
    t,
    translateTree,
    months: () => MONTHS[lang].slice(),
    locale: () => (lang === 'en' ? 'en-AU' : 'tr-TR'),
    setLang(l) {
      if (l !== 'tr' && l !== 'en') return;
      try {
        localStorage.setItem(KEY, l);
      } catch {}
      location.reload();
    },
  };
})();
window.I18N = I18N;
