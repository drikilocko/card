// Service worker de l'espace client : reçoit les alertes Web Push et ouvre la bonne page au toucher.
// Préfixe de l'app (ex. /cartes) déduit de l'adresse du service worker lui-même (BASE + '/sw.js').
const BASE = new URL(self.location.href).pathname.replace(/\/sw\.js$/, '')

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))

self.addEventListener('push', event => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { data = { body: event.data?.text() } }
  const title = data.title || 'Nouveau message'
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    icon: `${BASE}/icons/icon-192.png`,
    badge: `${BASE}/icons/badge-96.png`,
    tag: data.tag || undefined,
    renotify: Boolean(data.tag),
    vibrate: [200, 100, 200],
    data: { url: data.url || `${BASE}/` },
  }))
})

/** Adresse à ouvrir : déjà préfixée par le serveur ; sinon on ajoute le préfixe. */
function targetUrl(raw) {
  let path = raw || `${BASE}/`
  if (BASE && path.startsWith('/') && !path.startsWith(BASE + '/') && path !== BASE) path = BASE + path
  return new URL(path, self.location.origin).href
}

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const url = targetUrl(event.notification.data?.url)
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    // Fenêtre déjà ouverte sur cette page → on la remet au premier plan
    for (const w of wins) if (w.url === url && 'focus' in w) return w.focus()
    for (const w of wins) if (new URL(w.url).pathname.startsWith(`${BASE}/espace/`) && 'navigate' in w) {
      await w.navigate(url).catch(() => {})
      return w.focus()
    }
    return self.clients.openWindow(url)
  })())
})
