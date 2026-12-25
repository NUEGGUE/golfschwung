// Liefert gespeicherte Dateien aus. Gespeichert und aktualisiert wird in offline.js.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Die Dateiliste und das Nachladen (no-store) gehen immer ans Netz
  if (e.request.method !== 'GET' || url.origin !== location.origin || e.request.cache === 'no-store') return;
  e.respondWith((async () => {
    const cache = await caches.open('golf'), scope = self.registration.scope;
    const key = url.href.split(/[?#]/)[0];
    return (await cache.match(key === scope ? `${scope}index.html` : key)) ?? fetch(e.request);
  })());
});
