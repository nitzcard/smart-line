// "Get off soon": while riding, the phone's own location (bus GPS lags about 7 minutes, too late for this) is
// watched, and when the rider reaches the stop before theirs, or comes within WAKE_M of it, the phone buzzes,
// beeps and shows a notification. The page has to stay open: the screen is kept on (Wake Lock) while it watches,
// because browsers stop location updates for a page in the background.
import { create } from 'zustand'
import { haversine } from '../../shared/geo'
import { keepScreenOn, prepareAlarm } from './alarm'

export interface GetOffStop {
  code: number
  name: string
  lat: number
  lon: number
}

interface GetOffTarget extends GetOffStop {
  /** The stop before it on the ride: reaching it means "yours is next". */
  before?: { lat: number; lon: number } | null
}

/** Within this of the stop before, the rider is at it. */
const AT_STOP_M = 150
/** Within this of their own stop, wake them even if no fix came at the stop before. */
const WAKE_M = 500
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
let stopTimer: ReturnType<typeof setTimeout> | null = null

function release() {
  if (watchId != null) navigator.geolocation?.clearWatch(watchId)
  watchId = null
  keepScreenOn('get-off', false)
  if (stopTimer) clearTimeout(stopTimer)
  stopTimer = null
}

export const useGetOff = create<GetOffState>()((set, get) => ({
  target: null,
  phase: 'watching',
  meters: null,
  start: (t) => {
    release()
    set({ target: t, phase: 'watching', meters: null })
    if (!navigator.geolocation) return set({ phase: 'denied' })
    prepareAlarm()
    keepScreenOn('get-off', true)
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
