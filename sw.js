// BioRhythm service worker. It exists so Android can show a real system notification when
// someone calls you back from a break. No offline caching: every request goes to the network,
// so a reload always gets the latest code.
const VERSION = '2026-12-09.2'

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))

// Tapping the notification brings the BioRhythm tab back (or opens it)
self.addEventListener('notificationclick', e => {
  e.notification.close()
  const url = e.notification.data?.url || self.registration.scope
  e.waitUntil((async () => {
    const tabs = await self.clients.matchAll({type: 'window', includeUncontrolled: true})
    const tab = tabs.find(c => c.url.startsWith(self.registration.scope))
    if (tab) return tab.focus()
    return self.clients.openWindow(url)
  })())
})

// Always check with the server for app files, so a reload never shows yesterday's code
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return
  e.respondWith(fetch(e.request, {cache: 'no-cache'}).catch(() => fetch(e.request)))
})

self.addEventListener('message', e => { if (e.data === 'version') e.source?.postMessage(VERSION) })
