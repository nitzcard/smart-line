import { create } from 'zustand'

/** Whether a new version of the app has downloaded and waits for the user to switch to it (see UpdatePrompt). */
export const useAppUpdate = create<{ ready: boolean }>()(() => ({ ready: false }))

/** How often an open app looks for a new version: phones keep it open for days. */
const CHECK_EVERY_MS = 30 * 60_000
/** Away from the app this long, what it showed is stale: coming back counts as opening it afresh. */
const AWAY_MS = 10 * 60_000
/** How long after opening the app (or coming back to it) a version that gets ready is switched to unasked. */
const FRESH_MS = 15_000

let waiting: ServiceWorker | null = null

/**
 * Watches a registration for a new version: once it has installed (and an older one runs this page), it waits,
 * and `onReady` is told. A first install (no older version) needs no prompt.
 */
export function watchForUpdates(
  reg: ServiceWorkerRegistration,
  container: ServiceWorkerContainer,
  onReady: (worker: ServiceWorker) => void,
) {
  if (reg.waiting && container.controller) onReady(reg.waiting)
  reg.addEventListener('updatefound', () => {
    const worker = reg.installing
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed' && container.controller) onReady(worker)
    })
  })
}

/**
 * Registers the service worker (public/sw.js) that lets the browser install the app and open it offline, and
 * offers a new version once it is ready. Production only: in dev the modules change on every save, and a cached
 * copy would hide the change.
 * A phone keeps the installed app open for days, so a new version could wait for a tap that never comes. Right after
 * the app opens, or comes back after a while away, nothing on screen is the person's work yet, so a version ready
 * then is switched to unasked. After a short look elsewhere a reload would drop a half-planned trip: the banner asks.
 */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  const container = navigator.serviceWorker
  // Until when a new version is switched to without asking.
  let switchUntil = Date.now() + FRESH_MS
  container
    .register('/sw.js')
    .then((reg) => {
      watchForUpdates(reg, container, (worker) => {
        waiting = worker
        if (Date.now() < switchUntil) applyUpdate()
        else useAppUpdate.setState({ ready: true })
      })
      const check = () => void reg.update().catch(() => {}) // offline: try again next time
      setInterval(check, CHECK_EVERY_MS)
      let hiddenAt = 0
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          hiddenAt = Date.now()
          return
        }
        if (Date.now() - hiddenAt >= AWAY_MS) {
          if (waiting) return applyUpdate()
          switchUntil = Date.now() + FRESH_MS
        }
        check()
      })
    })
    .catch((err: unknown) => console.warn('Service worker not registered', err))
}

let applying = false
/** Switches to the waiting version: it takes over, and the page reloads once on it. */
export function applyUpdate() {
  if (!waiting) return location.reload()
  if (applying) return // asked again (two taps) before the new version took over
  applying = true
  let reloaded = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloaded) return
    reloaded = true
    location.reload()
  })
  // A ServiceWorker's postMessage takes no target origin (the rule is about window.postMessage).
  // eslint-disable-next-line unicorn/require-post-message-target-origin
  waiting.postMessage('update')
}
