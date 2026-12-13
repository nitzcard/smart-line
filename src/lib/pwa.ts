import { alertWatching } from './alarm'

/** How often an open app looks for a new version: phones keep it open for days. */
const CHECK_EVERY_MS = 30 * 60_000
/** Away from the app this long, what it showed is stale: coming back counts as opening it afresh. */
const AWAY_MS = 10 * 60_000
/** Set just before switching to a new version, so the page it reloads into says it has updated. */
const UPDATED_KEY = 'sl-updated'

let waiting: ServiceWorker | null = null
let registration: ServiceWorkerRegistration | null = null
/**
 * Nothing on screen is the person's work yet: the app has just opened (or come back after a while away) and has not
 * been touched since. A version that gets ready now is switched to at once, however long its download took.
 */
let untouched = true

/**
 * Watches a registration for a new version: once it has installed (and an older one runs this page), it waits,
 * and `onReady` is told. A first install (no older version) has nothing to replace.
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
 * switches to a new version by itself, like a web page does, never asking. Production only: in dev the modules change
 * on every save, and a cached copy would hide the change.
 * A switch reloads the page, which would drop a half-planned trip in front of the person, so it waits for a moment
 * nothing on screen is their work: after the app opens or comes back after a while away and before it is touched
 * (switched at once), or else the next time they leave the app (it reloads while out of sight). Never while an alert
 * (get off soon, bus coming) watches: a reload would stop it without the rider knowing. The page it reloads into says
 * it updated.
 */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  const container = navigator.serviceWorker
  const touch = () => (untouched = false)
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, touch, { capture: true, passive: true })
  sayIfUpdated()
  container
    .register('/sw.js')
    .then((reg) => {
      registration = reg
      watchForUpdates(reg, container, (worker) => {
        waiting = worker
        if (untouched && !alertWatching()) applyUpdate()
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
          // Out of sight, a reload disturbs nothing: the person comes back to the new version.
          if (waiting && !alertWatching()) applyUpdate()
          return
        }
        if (Date.now() - hiddenAt >= AWAY_MS) {
          untouched = true
          if (waiting && !alertWatching()) return applyUpdate()
        }
        check()
      })
    })
    .catch((err: unknown) => console.warn('Service worker not registered', err))
}

let applying = false
/** Switches to the waiting version: it takes over, and the page reloads once on it. */
function applyUpdate() {
  if (!waiting) return location.reload()
  if (applying) return // asked again (two taps) before the new version took over
  applying = true
  try {
    sessionStorage.setItem(UPDATED_KEY, '1')
  } catch {} // storage blocked: the switch still happens, just without the toast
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

/** A page that a switch reloaded into says so, once the person can see it. */
function sayIfUpdated() {
  try {
    if (!sessionStorage.getItem(UPDATED_KEY)) return
    sessionStorage.removeItem(UPDATED_KEY)
  } catch {
    return
  }
  const say = async () => {
    const { useStore } = await import('../store')
    useStore.getState().showToast((m) => m.appUpdate.updated, true)
  }
  if (document.visibilityState === 'visible') return void say()
  const onVisible = () => {
    if (document.visibilityState !== 'visible') return
    document.removeEventListener('visibilitychange', onVisible)
    void say()
  }
  document.addEventListener('visibilitychange', onVisible)
}

type UpdateCheck = 'ready' | 'latest' | 'offline'

/** "Check for updates", pressed in the info dialog or from the app icon: a ready version is switched to at once. */
export async function checkAndUpdate() {
  const result = await checkForUpdate()
  if (result === 'ready') return applyUpdate()
  // Loaded here, not at the top: the store pulls in the map, and this module is also loaded without one (tests).
  const { useStore } = await import('../store')
  useStore.getState().showToast((m) => m.appUpdate[result], result === 'latest')
}

/**
 * Looks for a new version now ("Check for updates"): 'ready' once it has downloaded (the switch follows),
 * 'latest' when this is the newest, 'offline' when the check could not run.
 */
async function checkForUpdate(): Promise<UpdateCheck> {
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
  // A pressed check is a request to switch: checkAndUpdate switches once it is there.
  await new Promise<void>((done) => {
    if (next.state !== 'installing') return done()
    next.addEventListener('statechange', () => next.state !== 'installing' && done())
  })
  if (next.state === 'installed') waiting ??= next
  return next.state === 'redundant' ? 'offline' : 'ready'
}
