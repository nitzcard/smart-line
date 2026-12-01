/**
 * Registers the service worker (public/sw.js) that lets the browser install the app to the home screen.
 * Production only: in dev the modules change on every save, and a cached copy would hide the change.
 */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  navigator.serviceWorker.register('/sw.js').catch((err: unknown) => console.warn('Service worker not registered', err))
}
