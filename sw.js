// Service worker: push notifications, and the app shell when offline.
// Network first, so a new version always wins; only this site's own files are
// cached (never data, which core.js keeps on the device itself).
const SHELL = 'today-shell-v1';

self.addEventListener('fetch', e => {
  const { request: r } = e;
  if (r.method !== 'GET' || !r.url.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    try {
      const res = await fetch(r, { cache: 'no-cache' }); // ask the server, or a new version hides for 10 minutes
      if (res.ok) e.waitUntil(cache.put(r, res.clone()));
      return res;
    } catch (err) {
      const hit = await cache.match(r, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(data.title || 'Today', {
    body: data.body || '',
    icon: 'icon-180.png',
    badge: 'icon-180.png',
    tag: data.tag || 'habits-reminder',
    data: { url: data.url || './' },
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './', self.registration.scope).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (w.url.startsWith(self.registration.scope)) { await w.focus(); return; }
    }
    await self.clients.openWindow(url);
  })());
});
