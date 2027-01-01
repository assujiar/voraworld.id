/* Service worker of the VORA portal (scope /admin): shows push notifications and opens the record they are about. It caches nothing, so the portal is never stale. */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('push', (e) => {
  let m = {}
  try { m = e.data ? e.data.json() : {} } catch { /* shown with the defaults: a push without a visible notification makes browsers withdraw the permission */ }
  e.waitUntil((async () => {
    await self.registration.showNotification(m.title || 'VORA Admin', {
      body: m.body || 'There is something new in the portal.', icon: '/icon-192.png', badge: '/icon-badge-96.png',
      tag: m.tag || 'vora', renotify: true, data: { url: m.url || '/admin' },
    })
    if (self.navigator.setAppBadge) await self.navigator.setAppBadge((await self.registration.getNotifications()).length || 1).catch(() => {})
  })())
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const url = new URL((e.notification.data && e.notification.data.url) || '/admin', self.location.origin)
  const target = url.origin === self.location.origin && /^\/admin(\/|$)/.test(url.pathname) ? url.href : self.location.origin + '/admin'
  e.waitUntil((async () => {
    // A window already on that page is brought forward. Another portal window is left alone: it may hold a half-written form.
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find((c) => c.url === target)
    return open ? open.focus() : self.clients.openWindow(target)
  })())
})
