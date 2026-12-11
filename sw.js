// BioRhythm service worker. It exists so Android can show a real system notification when
// someone calls you back from a break: from the app itself while it runs, and from a push the
// server sends (server/push.js) when the phone is locked or the app is paused. No offline
// caching: every request goes to the network, so a reload always gets the latest code.
const VERSION = '2026-12-11.1'
const TAG = 'biorhythm-break'

// A call-back, pushed with no text (so nothing to decrypt). The app on screen says so itself; if
// the app has just shown its own notification (it names who called), that one stays, quietly.
self.addEventListener('push', e => {
  e.waitUntil((async () => {
    const tabs = await self.clients.matchAll({type: 'window', includeUncontrolled: true})
    if (tabs.some(c => c.visibilityState === 'visible')) return
    const recent = (await self.registration.getNotifications({tag: TAG})).find(n => Date.now() - (n.data?.at ?? 0) < 120000)
    if (recent) return self.registration.showNotification(recent.title, {body: recent.body, tag: TAG, renotify: false, icon: 'icon.svg', data: recent.data})
    return self.registration.showNotification('BioRhythm', {body: "You're being called back to the table", tag: TAG, renotify: true,
      vibrate: [300, 150, 300, 150, 300], icon: 'icon.svg', data: {url: self.registration.scope, at: Date.now()}})
  })())
})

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
