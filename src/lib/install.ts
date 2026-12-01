import { useSyncExternalStore } from 'react'

interface InstallPromptEvent extends Event {
  prompt: () => Promise<unknown>
}

let deferred: InstallPromptEvent | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

/** Keeps the browser's "install app" prompt for a button of our own (the service worker: lib/pwa.ts). */
export function keepInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    deferred = e as InstallPromptEvent
    emit()
  })
  window.addEventListener('appinstalled', () => {
    deferred = null
    emit()
  })
}

/** A function that opens the install prompt, or null when the browser offers none (installed, unsupported). */
export function useInstall(): (() => void) | null {
  const ev = useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => deferred,
  )
  return ev
    ? () => {
        void ev.prompt()
        deferred = null
        emit()
      }
    : null
}
