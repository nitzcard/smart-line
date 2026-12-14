// Smart Line's service worker. It makes the app installable and lets it open offline.
//   - The app shell (HTML, JS, CSS, icons, manifest) is precached at install and served from the cache first.
//   - Navigations go to the network and fall back to the cached shell, so client-side routes work offline.
//   - /data/ (the timetable) and /changelog.json (what a waiting version changed) are network-first, with the last good copy kept for offline use.
//   - /api/ and cross-origin requests (live ETAs, geocoding, map tiles) are never cached: they go straight to the network.
// A new version waits until the page says so (the "update" message, sent when the person presses "Install update";
// see src/lib/pwa.ts): the open page keeps running the version it started with, whose files stay cached till then.
// The build (vite.config.ts, precacheServiceWorker) replaces the two constants below. Without a build this
// file is inert: VERSION 'dev' and an empty list.
const VERSION = 'dev'
const PRECACHE_URLS = []

const SHELL = `smart-line-shell-${VERSION}`
const DATA = 'smart-line-data'
// A server's `Vary: Origin` (sent by some hosts and by `vp preview`) makes a cached file miss for module scripts,
// which send an Origin header the precache request did not. The URL is the only key the app needs.
const MATCH = { ignoreVary: true }

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL).then((cache) => cache.addAll(PRECACHE_URLS.map((url) => new Request(url, { cache: 'reload' })))),
  )
  // The first install has no page to disturb: take over at once. A new version waits for the page (below).
  if (!self.registration.active) self.skipWaiting()
})

self.addEventListener('message', (event) => {
  if (event.data === 'update') self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith('smart-line-') && name !== SHELL && name !== DATA)
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return

  if (request.mode === 'navigate') event.respondWith(networkThenShell(request))
  else if (url.pathname.startsWith('/data/') || url.pathname === '/changelog.json')
    event.respondWith(networkThenData(request))
  else event.respondWith(shellFirst(request))
})

async function networkThenShell(request) {
  try {
    return await fetch(request)
  } catch {
    return (await caches.match('/index.html', MATCH)) ?? Response.error()
  }
}

async function networkThenData(request) {
  const cache = await caches.open(DATA)
  try {
    const res = await fetch(request)
    if (res.ok) cache.put(request, res.clone())
    return res
  } catch {
    return (await cache.match(request, MATCH)) ?? Response.error()
  }
}

async function shellFirst(request) {
  return (await caches.match(request, MATCH)) ?? fetch(request)
}
