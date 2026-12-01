// Smart Line's service worker. Its job is only to let browsers offer "install" (Chrome, Edge, Android).
// It caches nothing: every request goes to the network, so live ETAs and timetables are never stale.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (event) => event.respondWith(fetch(event.request)))
