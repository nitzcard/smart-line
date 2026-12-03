import { useSyncExternalStore } from 'react'

interface InstallPromptEvent extends Event {
  prompt: () => Promise<unknown>
  userChoice?: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const INSTALLED_KEY = 'fb.installed'

let deferred: InstallPromptEvent | null = null
let installed = false
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

function markInstalled() {
  installed = true
  try {
    localStorage.setItem(INSTALLED_KEY, '1')
  } catch {}
  emit()
}

/** Opened from the home screen (Android, desktop) or as an iOS web clip: the app is installed. */
export function runsAsApp(): boolean {
  const app = ['standalone', 'minimal-ui', 'fullscreen', 'window-controls-overlay'].some(
    (mode) => window.matchMedia?.(`(display-mode: ${mode})`).matches,
  )
  return app || (navigator as { standalone?: boolean }).standalone === true
}

/**
 * Keeps the browser's "install app" prompt for a button of our own (the service worker: lib/pwa.ts).
 * Some browsers offer installing again although the app is on the home screen (a home-screen shortcut rather than
 * a WebAPK, or another browser), and installing again makes a duplicate icon. So once we know the app is installed
 * (it was opened as the app, it said it installed, or the browser lists it) we never offer it again. The app and
 * the browser share this origin's storage, so opening the app once is enough.
 * Removing the app from the phone does not clear that storage, so the prompt is still kept: the banner stays away,
 * but the "Install" button in the info dialog (asked for by the user) still offers it.
 */
export function keepInstallPrompt() {
  try {
    installed = localStorage.getItem(INSTALLED_KEY) === '1'
  } catch {}
  if (runsAsApp()) markInstalled()
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    deferred = e as InstallPromptEvent
    emit()
  })
  window.addEventListener('appinstalled', markInstalled)
  // Chromium: lists this web app when it is installed (manifest `related_applications`).
  const nav = navigator as { getInstalledRelatedApps?: () => Promise<unknown[]> }
  nav
    .getInstalledRelatedApps?.()
    .then((apps) => {
      if (apps.length > 0) markInstalled()
    })
    .catch(() => {})
}

/**
 * A function that opens the install prompt, or null when there is nothing to offer (installed, unsupported).
 * `again`: offer it although the app was installed once (it may have been removed since); asked for by the user.
 */
export function useInstall(again = false): (() => void) | null {
  const ev = useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => (installed && !again ? null : deferred),
  )
  return ev
    ? () => {
        void ev.prompt()
        void ev.userChoice?.then((c) => {
          if (c.outcome === 'accepted') markInstalled()
        })
        deferred = null
        emit()
      }
    : null
}
