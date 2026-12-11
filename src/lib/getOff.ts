// "Get off soon": while riding, the phone's own location (bus GPS lags about 7 minutes, too late for this) is
// watched, and when the rider reaches the stop before theirs, or comes within WAKE_M of it, the phone buzzes,
// beeps and shows a notification. The page has to stay open: the screen is kept on (Wake Lock) while it watches,
// because browsers stop location updates for a page in the background.
import { create } from 'zustand'
import { haversine } from '../../shared/geo'

export interface GetOffStop {
  code: number
  name: string
  lat: number
  lon: number
}

export interface GetOffTarget extends GetOffStop {
  /** The stop before it on the ride: reaching it means "yours is next". */
  before?: { lat: number; lon: number } | null
}

/** Within this of the stop before, the rider is at it. */
export const AT_STOP_M = 150
/** Within this of their own stop, wake them even if no fix came at the stop before. */
export const WAKE_M = 500
/** Stops watching this long after the alarm: they got off (or rode on). */
const AFTER_ALARM_MS = 10 * 60_000

/** Whether a location fix is the moment to wake the rider. */
export function shouldWake(fix: { lat: number; lon: number }, t: GetOffTarget) {
  if (haversine(fix.lat, fix.lon, t.lat, t.lon) <= WAKE_M) return true
  return !!t.before && haversine(fix.lat, fix.lon, t.before.lat, t.before.lon) <= AT_STOP_M
}

type Phase = 'watching' | 'wake' | 'denied'

interface GetOffState {
  target: GetOffTarget | null
  phase: Phase
  /** Metres to the stop at the last fix; null before the first. */
  meters: number | null
  start: (t: GetOffTarget) => void
  stop: () => void
}

let watchId: number | null = null
let wakeLock: { release: () => Promise<void> } | null = null
let audio: AudioContext | null = null
let stopTimer: ReturnType<typeof setTimeout> | null = null

function release() {
  if (watchId != null) navigator.geolocation?.clearWatch(watchId)
  watchId = null
  void wakeLock?.release().catch(() => {})
  wakeLock = null
  if (stopTimer) clearTimeout(stopTimer)
  stopTimer = null
  document.removeEventListener('visibilitychange', relock)
}

/** The screen's wake lock is dropped whenever the page is hidden: take it again when it comes back. */
function relock() {
  if (document.visibilityState === 'visible' && watchId != null) void lockScreen()
}

async function lockScreen() {
  const wl = (navigator as { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } })
    .wakeLock
  wakeLock = (await wl?.request('screen').catch(() => null)) ?? null
}

/** Three short beeps, from an AudioContext opened while the rider pressed (browsers allow sound only then). */
function beep() {
  if (!audio) return
  for (let i = 0; i < 3; i++) {
    const osc = audio.createOscillator()
    const gain = audio.createGain()
    osc.frequency.value = 880
    gain.gain.value = 0.25
    osc.connect(gain).connect(audio.destination)
    const t = audio.currentTime + i * 0.35
    osc.start(t)
    osc.stop(t + 0.2)
  }
}

/** Buzz, beep and notify: called by the notice (components/GetOffNotice.tsx) once, with the title in its language. */
export function alarm(t: GetOffTarget, title: string) {
  navigator.vibrate?.([400, 150, 400, 150, 800])
  beep()
  if ('Notification' in window && Notification.permission === 'granted') {
    // Through the service worker where there is one: Android shows only those.
    const options: NotificationOptions = { body: t.name, tag: 'get-off', requireInteraction: true }
    void navigator.serviceWorker?.getRegistration().then((reg) => {
      if (reg) void reg.showNotification(title, options)
      // oxlint-disable-next-line no-new -- a page notification shows itself; nothing to keep
      else new Notification(title, options)
    })
  }
}

export const useGetOff = create<GetOffState>()((set, get) => ({
  target: null,
  phase: 'watching',
  meters: null,
  start: (t) => {
    release()
    set({ target: t, phase: 'watching', meters: null })
    if (!navigator.geolocation) return set({ phase: 'denied' })
    // Opened inside the press, so sound is allowed later; the notification permission is asked now too.
    const Ctx = window.AudioContext ?? (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    audio ??= Ctx ? new Ctx() : null
    void audio?.resume().catch(() => {})
    if ('Notification' in window && Notification.permission === 'default')
      void Notification.requestPermission().catch(() => {})
    void lockScreen()
    document.addEventListener('visibilitychange', relock)
    watchId = navigator.geolocation.watchPosition(
      ({ coords }) => {
        const s = get()
        if (!s.target) return
        const fix = { lat: coords.latitude, lon: coords.longitude }
        set({ meters: Math.round(haversine(fix.lat, fix.lon, s.target.lat, s.target.lon)) })
        if (s.phase === 'watching' && shouldWake(fix, s.target)) {
          set({ phase: 'wake' })
          stopTimer = setTimeout(() => get().stop(), AFTER_ALARM_MS)
        }
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) set({ phase: 'denied' })
      },
      { enableHighAccuracy: true, maximumAge: 5_000 },
    )
  },
  stop: () => {
    release()
    set({ target: null, phase: 'watching', meters: null })
  },
}))
