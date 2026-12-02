/* Çevrimdışı çalışma: uygulama dosyalarını önbellekte tutar.
   Sürüm değişince CACHE adını artır. Kur ve pCloud istekleri önbelleğe alınmaz. */
const CACHE = 'kira-defteri-v0.2.0';
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'xlsx.js', 'export.js', 'pcloud.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // dış istekler doğrudan ağa
  // Ağ öncelikli: güncel sürüm gelsin, çevrimdışıysa önbellek
  e.respondWith(
    fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request).then((m) => m || caches.match('index.html')))
  );
});
