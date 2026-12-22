// SolarShield Dispatch service worker: shows push notifications and opens the right screen.
// No offline caching (the admin always needs live data).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let msg = {};
  try { msg = e.data ? e.data.json() : {}; } catch { msg = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(msg.title || 'SolarShield Dispatch', {
    body: msg.body || '',
    icon: '/images/ss-dispatch-icon-192.png',
    badge: '/icon-192.png',
    tag: msg.tag || undefined,
    data: { url: msg.url || '/admin/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/admin/', self.location.origin);
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/admin')) return;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).pathname.startsWith('/admin')) { await w.navigate(url.href).catch(() => {}); return w.focus(); }
    }
    return self.clients.openWindow(url.href);
  })());
});
