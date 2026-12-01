import { create } from 'zustand'

/** Whether a new version of the app has downloaded and waits for the user to switch to it (see UpdatePrompt). */
export const useAppUpdate = create<{ ready: boolean }>()(() => ({ ready: false }))

/** How often an open app looks for a new version: phones keep it open for days. */
const CHECK_EVERY_MS = 30 * 60_000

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
 * prompts for a new version when one is ready. Production only: in dev the modules change on every save, and a
 * cached copy would hide the change.
 */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  const container = navigator.serviceWorker
  container
    .register('/sw.js')
    .then((reg) => {
      watchForUpdates(reg, container, (worker) => {
        waiting = worker
        useAppUpdate.setState({ ready: true })
      })
      const check = () => void reg.update().catch(() => {}) // offline: try again next time
      setInterval(check, CHECK_EVERY_MS)
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check()
      })
    })
    .catch((err: unknown) => console.warn('Service worker not registered', err))
}

/** Switches to the waiting version: it takes over, and the page reloads once on it. */
export function applyUpdate() {
  if (!waiting) return location.reload()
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
