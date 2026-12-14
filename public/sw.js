// Сначала сеть, кэш — только если интернета нет. Данные (/api) не кэшируются.
const CACHE = 'shashlik-v1';
self.addEventListener('install', (e) => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
));
self.addEventListener('fetch', (e) => {
  const r = e.request;
  const u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith(
    fetch(r).then((res) => {
      if (res.ok && (r.mode === 'navigate' || /\.(css|js|png|webmanifest)$/.test(u.pathname))) {
        const copy = res.clone(); caches.open(CACHE).then((c) => c.put(r.mode === 'navigate' ? '/' : r, copy));
      }
      return res;
    }).catch(() => caches.match(r.mode === 'navigate' ? '/' : r).then((m) => m || Response.error()))
  );
});
