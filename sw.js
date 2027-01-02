/* Çevrimdışı çalışma: uygulama dosyalarını önbellekte tutar.
   Sürüm değişince CACHE adını artır. Kur ve pCloud istekleri önbelleğe alınmaz. */
const CACHE = 'kira-defteri-v0.51.0';
const FILES = [
  './',
  'index.html',
  'styles.css',
  'studio.css',
  'terrace.svg',
  'insights.js',
  'theme.js',
  'i18n.js',
  'i18n-en.js',
  'mortgage.js',
  'loans.js',
  'loan-match.js',
  'app-icons.js',
  'finance.js',
  'property-ledger.js',
  'app.js',
  'simple.js',
  'fx.js',
  'property-delete.js',
  'infl-data.js',
  'inflation.js',
  'line-chart.js',
  'inflation-view.js',
  'world.js',
  'world-view.js',
  'assets.js',
  'assets-view.js',
  'invest.js',
  'project.js',
  'market-data.js',
  'market.js',
  'market-ui.js',
  'rentcast.js',
  'values.js',
  'help.js',
  'years.js',
  'notes.js',
  'calendar.js',
  'leases.js',
  'rent-status.js',
  'timeline.js',
  'year-view.js',
  'xlsx.js',
  'export.js',
  'pcloud.js',
  'cloud-documents.js',
  'import-xlsx.js',
  'countries.js',
  'categories.js',
  'tax.js',
  'icons.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
];
// User-chosen home-screen icons must also work after an offline restart.
const ICONS = ['key','book','roofs','growth','pin'].flatMap(d =>
  ['navy','teal','night','green','purple','red','blue','amber'].map(c => `icons/app/${d}-${c}.png`));
FILES.push(...ICONS);
const SHELL = new Set(FILES.map(file => new URL(file, self.registration.scope).href));

self.addEventListener('install', e => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then(c => c.addAll(FILES))
      .then(() => self.skipWaiting()),
  );
});
self.addEventListener('activate', e => {
  e.waitUntil(
    caches
      .keys()
      .then(ks =>
        Promise.all(ks.filter(k => k.startsWith('kira-defteri-') && k !== CACHE).map(k => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !SHELL.has(e.request.url)) return;
  // Ağ öncelikli: güncel sürüm gelsin, çevrimdışıysa önbellek
  e.respondWith(
    fetch(e.request)
      .then(r => {
        // Giriş kodu isteniyorsa kapı sayfası gösterilir; dosyaların yerine hata metni konmaz
        if (r.status >= 500 || ((r.status === 401 || r.status === 429) && e.request.mode !== 'navigate')) return caches.match(e.request).then(m => m || r);
        if (r.ok && !r.redirected) {
          const copy = r.clone();
          e.waitUntil(
            caches
              .open(CACHE)
              .then(c => c.put(e.request, copy))
              .catch(() => {}),
          );
        }
        return r;
      })
      .catch(() => caches.match(e.request).then(m => m || Response.error())),
  );
});
