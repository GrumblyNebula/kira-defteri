'use strict';
/*
 * Uygulama ikonu seçimi: 5 çizim × 8 arka plan rengi.
 * iOS ikonu ana ekrana eklendiği anda alır; seçim, Safari'de "Ana Ekrana Ekle" denmeden önce
 * <link rel="apple-touch-icon"> adresini hazır PNG'ye çevirir (icons/app/[çizim]-[renk].png).
 */
const AppIcons = {
  designs: {
    key: 'Anahtar-ev|Key house',
    book: 'Çatılı defter|Roofed ledger',
    roofs: 'Üç çatı|Three roofs',
    growth: 'Değer artışı|Value growth',
    pin: 'Konumlu ev|Pinned house',
  },
  colors: {
    navy: ['#14325C', 'Lacivert|Navy'],
    teal: ['#0F6E6A', 'Petrol|Teal'],
    night: ['#1E1E2A', 'Gece|Night'],
    green: ['#1F7A4D', 'Yeşil|Green'],
    purple: ['#5B3FA8', 'Mor|Purple'],
    red: ['#B3202E', 'Kırmızı|Red'],
    blue: ['#1F5FAD', 'Mavi|Blue'],
    amber: ['#B8641A', 'Kehribar|Amber'],
  },
  current() {
    const v = store('appIcon') || {};
    return {
      d: this.designs[v.d] ? v.d : 'book',
      c: this.colors[v.c] ? v.c : 'navy',
    };
  },
  /** Kare SVG (viewBox 0 0 96 96). round=false: köşesiz (iOS kendisi yuvarlar). */
  svg(d, c, round = true) {
    const bg = (this.colors[c] || this.colors.navy)[0],
      W = '#FFFFFF',
      G = '#F2C14E',
      body = {
        key: `<circle cx="36" cy="48" r="16" fill="none" stroke="${G}" stroke-width="7"/><path d="M28 48 L36 41 L44 48 L44 55 L28 55 Z" fill="${G}"/><rect x="51" y="45" width="30" height="7" rx="2" fill="${G}"/><rect x="70" y="52" width="6" height="9" rx="1" fill="${G}"/><rect x="60" y="52" width="5" height="7" rx="1" fill="${G}"/>`,
        book: `<path d="M18 40 L48 20 L78 40" fill="none" stroke="${W}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><path d="M22 46 Q35 41 46 46 L46 76 Q35 71 22 76 Z" fill="${W}"/><path d="M50 46 Q61 41 74 46 L74 76 Q61 71 50 76 Z" fill="${W}" fill-opacity="0.85"/><rect x="27" y="53" width="14" height="3" rx="1.5" fill="${bg}"/><rect x="27" y="60" width="11" height="3" rx="1.5" fill="${bg}"/><rect x="55" y="53" width="14" height="3" rx="1.5" fill="${bg}"/><rect x="55" y="60" width="9" height="3" rx="1.5" fill="${bg}"/>`,
        roofs: `<path d="M10 74 L26 56 L42 74 Z" fill="${W}" fill-opacity="0.7"/><rect x="15" y="74" width="22" height="8" fill="${W}" fill-opacity="0.7"/><path d="M54 74 L70 56 L86 74 Z" fill="${W}" fill-opacity="0.7"/><rect x="59" y="74" width="22" height="8" fill="${W}" fill-opacity="0.7"/><path d="M28 62 L48 38 L68 62 Z" fill="${G}"/><rect x="34" y="62" width="28" height="20" fill="${G}"/><rect x="44" y="70" width="8" height="12" fill="${bg}"/>`,
        growth: `<path d="M18 44 L48 20 L78 44 L78 80 L18 80 Z" fill="none" stroke="${W}" stroke-width="5" stroke-linejoin="round"/><rect x="29" y="62" width="9" height="12" rx="1.5" fill="${W}" fill-opacity="0.65"/><rect x="43" y="54" width="9" height="20" rx="1.5" fill="${W}" fill-opacity="0.8"/><rect x="57" y="45" width="9" height="29" rx="1.5" fill="${G}"/>`,
        pin: `<path d="M48 84 C34 66 22 54 22 40 A26 26 0 0 1 74 40 C74 54 62 66 48 84 Z" fill="${W}"/><path d="M35 42 L48 31 L61 42 L61 55 L35 55 Z" fill="${bg}"/><rect x="44" y="46" width="8" height="9" fill="${W}"/>`,
      }[d] || '';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" ${round ? 'rx="22"' : ''} fill="${bg}"/>${body}</svg>`;
  },
  png(d, c) {
    return `icons/app/${d}-${c}.png`;
  },
  /** Sayfadaki ikon bağlantılarını seçime göre ayarla (ana ekrana eklemeden önce çağrılır). */
  apply() {
    const { d, c } = this.current();
    let link = document.querySelector('link[rel="apple-touch-icon"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'apple-touch-icon';
      document.head.append(link);
    }
    link.href = this.png(d, c);
    const fav = document.querySelector('link[rel="icon"]');
    if (fav) fav.href = this.png(d, c);
    const brand = document.querySelector('.brand img');
    if (brand) brand.src = this.png(d, c);
  },
  standalone() {
    return navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  },
  /** Ayarlar > Uygulama ikonu bölümü */
  settingsHTML() {
    const { d, c } = this.current();
    return `<div class="card app-icon-card"><h3>${L('Uygulama ikonu', 'App icon')}</h3>
      <div class="icon-preview" aria-hidden="true">${this.svg(d, c)}</div>
      <div class="icon-designs" role="radiogroup" aria-label="${L('Çizim', 'Design')}">${Object.entries(this.designs)
        .map(
          ([k, label]) =>
            `<button type="button" class="icon-opt ${k === d ? 'on' : ''}" data-icond="${k}" role="radio" aria-checked="${k === d}" aria-label="${esc(mt(label))}">${this.svg(k, c)}</button>`,
        )
        .join('')}</div>
      <div class="icon-colors" role="radiogroup" aria-label="${L('Arka plan rengi', 'Background colour')}">${Object.entries(this.colors)
        .map(
          ([k, [hex, label]]) =>
            `<button type="button" class="icon-color ${k === c ? 'on' : ''}" data-iconc="${k}" style="background:${hex}" role="radio" aria-checked="${k === c}" aria-label="${esc(mt(label))}"></button>`,
        )
        .join('')}</div>
      <p class="small muted">${
        this.standalone()
          ? L(
              'Ana ekrandaki ikon, uygulama eklendiği andaki ikondur. Yeni ikon için: önce Eşitle (veya yedek al), sonra uygulamayı ana ekrandan sil ve Safari’den tekrar ekle. Silmek telefondaki veriyi de siler; eşitledikten sonra pCloud’dan geri gelir.',
              'The home screen icon is fixed when the app is added. To change it: sync (or back up) first, remove the app from the home screen and add it again from Safari. Removing deletes the on-device data; it returns from pCloud after syncing.',
            )
          : L(
              'Seçimi yaptıktan sonra Safari’de Paylaş › Ana Ekrana Ekle deyin; uygulama bu ikonla eklenir. (Windows’ta yüklü uygulama varsayılan ikonu kullanır.)',
              'After choosing, tap Share › Add to Home Screen in Safari; the app is added with this icon. (Installed Windows apps use the default icon.)',
            )
      }</p></div>`;
  },
  bind(root = document) {
    root.querySelectorAll('[data-icond],[data-iconc]').forEach(
      b =>
        (b.onclick = () => {
          const cur = this.current();
          store('appIcon', { d: b.dataset.icond || cur.d, c: b.dataset.iconc || cur.c });
          this.apply();
          render();
        }),
    );
  },
  /** Safari'de, ana ekrana eklenmemişken bir kerelik: "önce ikonunu seç" kartı */
  firstRunHTML() {
    if (this.standalone() || store('appIconIntroDone') || !/iPhone|iPad/.test(navigator.userAgent)) return '';
    return `<div class="card icon-intro"><div class="spread"><strong>${L('Ana ekrana eklemeden önce ikonunu seç', 'Pick your icon before adding to Home Screen')}</strong><button class="link" id="iconIntroClose">${L('Kapat', 'Close')}</button></div>${this.settingsHTML()}</div>`;
  },
  bindFirstRun() {
    const close = document.getElementById('iconIntroClose');
    if (close)
      close.onclick = () => {
        store('appIconIntroDone', true);
        render();
      };
    this.bind(document.querySelector('.icon-intro') || document);
  },
};
