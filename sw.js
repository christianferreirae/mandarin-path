/* Mandarin Path – service worker
   - App files + vocab.json: network first (always fresh when online), cache fallback (works offline).
   - jsDelivr (Hanzi Writer library + stroke data): cache first, so strokes work offline once seen. */
const VER = 'mp-1.1.0';
const EXT = 'mp-ext-1';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'data/vocab.json',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VER).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('mp-') && k !== VER && k !== EXT).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    e.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then(res => { if (res && res.ok) { const copy = res.clone(); caches.open(VER).then(c => c.put(req, copy)); } return res; })
        .catch(() => caches.match(req).then(m => m || caches.match('index.html')))
    );
  } else if (url.hostname === 'cdn.jsdelivr.net') {
    e.respondWith(
      caches.open(EXT).then(c => c.match(req).then(hit => hit || fetch(req).then(res => { if (res && (res.ok || res.type === 'opaque')) c.put(req, res.clone()); return res; })))
    );
  }
});
