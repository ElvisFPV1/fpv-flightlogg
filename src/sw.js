/*
 * Offline support. vite.config.ts fills in the list of built files and writes this to the site root as sw.js.
 * Only the app's own files are stored: logs and videos never pass through here, and map tiles always need network.
 */
const FILES = __FILES__;
// The files are the same whoever asks, whatever the server's Vary header says
const ANY = { ignoreVary: true };
const APP = 'app-__VERSION__';
const CESIUM = 'cesium-__CESIUM__';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP).then((c) => c.addAll([new Request('./', { cache: 'reload' }), ...FILES])));
});

// No skipWaiting: tabs that are open keep the files they were loaded with until they are closed
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== APP && k !== CESIUM).map((k) => caches.delete(k))))
      // On the first visit the open page starts using it at once, so what it loads of Cesium is stored
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return;
  if (e.request.mode === 'navigate') {
    // Newest version when there is network, the stored one otherwise
    e.respondWith(fetch(e.request).catch(async () => (await caches.match('./', ANY)) ?? Response.error()));
    return;
  }
  e.respondWith(
    caches.match(e.request, ANY).then(async (hit) => {
      if (hit) return hit;
      const res = await fetch(e.request);
      // Cesium's workers and assets are many and only partly used, so they are stored as they are needed
      if (res.ok && url.pathname.includes('/cesium/')) {
        const copy = res.clone();
        e.waitUntil(caches.open(CESIUM).then((c) => c.put(e.request, copy)));
      }
      return res;
    }),
  );
});
