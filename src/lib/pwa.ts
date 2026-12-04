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
let registration: ServiceWorkerRegistration | null = null
/** Until when a new version is switched to without asking. */
let switchUntil = 0

/**
 * Watches a registration for a new version: once it has installed (and an older one runs this page), it waits,
 * and `onReady` is told. A first install (no older version) needs no prompt.
 */
export function watchForUpdates(
  reg: ServiceWorkerRegistration,
  container: ServiceWorkerContainer,
  onReady: (worker: ServiceWorker) => void,
) {
  const follow = (worker: ServiceWorker | null) =>
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed' && container.controller) onReady(worker)
    })
  if (reg.waiting && container.controller) onReady(reg.waiting)
  // Opening the app makes the browser look for a new version itself, so one is often already installing by the
  // time we watch: its 'updatefound' has gone by (the installed app opens cold, so it missed the banner every time).
  follow(reg.installing)
  reg.addEventListener('updatefound', () => follow(reg.installing))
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
  switchUntil = Date.now() + FRESH_MS
  container
    .register('/sw.js')
    .then((reg) => {
      registration = reg
      watchForUpdates(reg, container, (worker) => {
        waiting = worker
        if (Date.now() < switchUntil) applyUpdate()
        else useAppUpdate.setState({ ready: true })
      })
      // The app icon's "Check for updates" shortcut (manifest.webmanifest) opens /?update.
      const url = new URL(location.href)
      if (url.searchParams.has('update')) {
        url.searchParams.delete('update')
        history.replaceState(history.state, '', url)
        void checkAndUpdate()
      }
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

export type UpdateCheck = 'ready' | 'latest' | 'offline'

/** "Check for updates", pressed in the info dialog or from the app icon: a ready version is switched to at once. */
export async function checkAndUpdate() {
  const result = await checkForUpdate()
  if (result === 'ready') return applyUpdate()
  // Loaded here, not at the top: the store pulls in the map, and this module is also loaded without one (tests).
  const { useStore } = await import('../store')
  useStore.getState().showToast((m) => m.appUpdate[result], result === 'latest')
}

/**
 * Looks for a new version now ("Check for updates"): 'ready' once it has downloaded (the switch follows, or the
 * banner, as for any new version), 'latest' when this is the newest, 'offline' when the check could not run.
 */
export async function checkForUpdate(): Promise<UpdateCheck> {
  const reg = registration
  if (!reg) return import.meta.env.PROD ? 'offline' : 'latest'
  if (waiting) return 'ready'
  try {
    await reg.update()
  } catch {
    return 'offline'
  }
  const next = reg.installing ?? reg.waiting
  if (!next) return 'latest'
  // A pressed check is a request to switch: no need to ask again once it is there.
  const before = switchUntil
  switchUntil = Infinity
  await new Promise<void>((done) => {
    if (next.state !== 'installing') return done()
    next.addEventListener('statechange', () => next.state !== 'installing' && done())
  })
  switchUntil = before
  return next.state === 'redundant' ? 'offline' : 'ready'
}
