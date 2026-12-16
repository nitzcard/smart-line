import type { FeatureCollection } from 'geojson'
import { create } from 'zustand'
import type { Messages } from './i18n/messages'
import { mapApi } from './map/mapApi'
import type { Basis, LatLon, Route, Stop, Vehicle } from './types'
import type { PlannedStop } from './lib/vehicles'
import { readWeights, WEIGHTS_KEY, type Weights } from '../shared/ranking'

// UI state only. Server data lives in TanStack Query (lib/queries.ts); the current screen lives in the URL (router.tsx).

/** A trip end: the device location, or a fixed point. `label: null` means "a point on the map". */
export type Point = { me: true } | (LatLon & { me?: false; label: string | null })
export type End = 'from' | 'to'
/** What the search overlay is for: a trip end, or looking up a line (or stop) on its own. */
export type SearchFor = End | 'line'
export type Snap = 'min' | 'half' | 'full'
export type Theme = 'system' | 'light' | 'dark'

interface VehicleGroup {
  route: Pick<Route, 'mode' | 'short_name'> & { operator_ref?: number }
  vehicles: Vehicle[]
  /** The line's timetable, as minutes from its first stop: the bus's popup compares it with where the bus is. */
  plan?: PlannedStop[]
  /** The bus the line screen's stop list follows: marked on the map. */
  followed?: string
}

export const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }

interface Overlay {
  route: FeatureCollection
  routeStops: FeatureCollection
  /** Slow and jammed stretches of the drawn rides, painted over the ride line (Waze style). */
  jams: FeatureCollection
  vehicles: VehicleGroup[]
  /** Live vehicles asked for and not come yet (Stride can take half a minute): a small pill on the map says so. */
  vehiclesLoading: boolean
}

export const NO_OVERLAY: Overlay = {
  route: EMPTY,
  routeStops: EMPTY,
  jams: EMPTY,
  vehicles: [],
  vehiclesLoading: false,
}

export interface State {
  me: LatLon | null
  /** A location fix asked for and not come yet (the locate button pulses; a trip from here waits for it). */
  locating: boolean
  /** The last location fix failed (denied, or no fix in time): a trip from here can't be planned. */
  meFailed: boolean
  from: Point | null
  to: Point | null
  /** Which end the next plain map tap sets. */
  pickFor: End | null
  /** What the search overlay is choosing; null when closed. */
  searchFor: SearchFor | null
  /** Phones: the trip panel (start, destination, time) is open over the map. */
  tripOpen: boolean
  /**
   * Bumped by every change the person makes to the trip (an end, a swap, the time). Once both ends are known,
   * App plans the trip `delay` ms after the last bump: there is no search button.
   */
  planReq: { n: number; delay: number; keepTrip?: boolean }
  theme: Theme
  /** `at` is Israel wall-clock time, `YYYY-MM-DDTHH:mm`, whatever the device's timezone. */
  when: { mode: 'now' | 'at'; at: string }
  snap: Snap
  /** Itineraries ticked for comparison (at most two). */
  selected: string[]
  /** The itinerary drawn on the map. */
  activeItin: string | null
  basis: Basis
  /** The ranking's weights (shared/ranking.ts), as adjusted in the list's calculator dialog; kept in the browser. */
  weights: Weights
  cmpTab: 'live' | 'past'
  /** `ok`: a confirmation (shows a check mark). */
  toast: { id: number; text: (m: Messages) => string; ok?: boolean } | null
  /** The map is too far out to draw stops (the map sets this on zoom). */
  zoomedOut: boolean
  overlay: Overlay
  selectedStopId: number
  /**
   * A tap on the map on one of the open line's stops (by its code; `n` makes each tap new). The line screen opens
   * that stop in its list instead of leaving the line: the path stays on the map.
   */
  lineStopTap: { code: number; n: number } | null
  /** A bus tapped on the map: the line screen's stop list follows it. */
  vehicleTap: { ref: string; n: number } | null
}

interface Actions {
  /** Highlight a stop on the map and bring it into view. */
  focusStop: (stop: Stop) => void
  setPoint: (end: End, p: Point | null) => void
  swap: () => void
  openSearch: (what: SearchFor) => void
  closeSearch: () => void
  /** Back to the start: no destination, starting from here, leaving now, nothing open or picked. */
  resetTrip: () => void
  setTripOpen: (open: boolean) => void
  setTheme: (theme: Theme) => void
  pickOnMap: () => void
  /** Sets the end being picked, if any. Returns true when both ends are now chosen (time to plan). */
  pickAt: (p: LatLon) => boolean
  /** `delay`: plan only once the time has stayed put that long (a picker still turning). */
  setWhen: (when: State['when'], delay?: number) => void
  toggleSelect: (id: string) => void
  setActiveItin: (id: string) => void
  setBasis: (basis: Basis) => void
  /** null: back to the defaults. */
  setWeights: (weights: Weights | null) => void
  setCmpTab: (tab: State['cmpTab']) => void
  /**
   * `startup`: the automatic fix when the app opens (or comes back after a long while): recenters only while the home
   * screen is showing and the map wasn't moved by hand meanwhile.
   */
  locate: (center: boolean, startup?: boolean) => void
  showToast: (text: (m: Messages) => string, ok?: boolean) => void
  setSnap: (snap: Snap) => void
  setOverlay: (patch: Partial<Overlay>) => void
}

export const resolvePoint = (p: Point | null, me: LatLon | null): LatLon | null => (p?.me ? me : p)

/**
 * Both ends chosen, though "my location" may not be known yet: enough to open the plan screen, which waits there
 * for the fix (a tap gets its screen at once, not after the GPS takes its time).
 */
export const endsChosen = (s: Pick<State, 'from' | 'to'>) => !!s.from && !!s.to && !(s.from.me && s.to.me)

let toastSeq = 0

/** A fix less sure than this (metres) came from Wi-Fi or the IP address, not GPS: often another neighbourhood or city. */
const ROUGH_FIX_M = 2000

const LAST_ME_KEY = 'lastMe'
/** Where the device last was: the map opens there, before this visit's fix comes (#30). */
export function lastMe(): LatLon | null {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_ME_KEY) ?? 'null') as LatLon | null
    return v && Number.isFinite(v.lat) && Number.isFinite(v.lon) ? v : null
  } catch {
    return null
  }
}
function saveLastMe(me: LatLon) {
  try {
    localStorage.setItem(LAST_ME_KEY, JSON.stringify({ lat: +me.lat.toFixed(4), lon: +me.lon.toFixed(4) }))
  } catch {
    // private mode: the map opens on the default view
  }
}

let watchId: number | null = null
/** One watch on the device's location for the whole visit, started by the first fix asked for. */
function watchMe(onFix: PositionCallback, onDenied: () => void) {
  if (watchId != null) return
  watchId = navigator.geolocation.watchPosition(
    onFix,
    (e) => {
      // Denied: nothing will come. A timeout or a lost signal: the watch carries on by itself.
      if (e.code !== e.PERMISSION_DENIED || watchId == null) return
      navigator.geolocation.clearWatch(watchId)
      watchId = null
      onDenied()
    },
    // A fresh GPS fix each time (no cached one), as often as the device has one.
    { enableHighAccuracy: true, maximumAge: 0 },
  )
}

const THEME_KEY = 'theme'
function savedWeights(): Weights {
  try {
    return readWeights(localStorage.getItem(WEIGHTS_KEY))
  } catch {
    return readWeights(null)
  }
}
function savedTheme(): Theme {
  try {
    const t = localStorage.getItem(THEME_KEY)
    return t === 'light' || t === 'dark' ? t : 'system'
  } catch {
    return 'system'
  }
}
/**
 * A trip change: plan again after `delay` ms. Choosing an end or a time closes the trip panel to show the routes;
 * a swap (`keepTrip`) plans behind it, so editing goes on.
 */
const bump = (s: State, delay = 0, keepTrip = false): Pick<State, 'planReq'> => ({
  planReq: { n: s.planReq.n + 1, delay, keepTrip },
})

export const useStore = create<State & Actions>()((set, get) => ({
  me: null,
  locating: false,
  meFailed: false,
  from: { me: true },
  to: null,
  pickFor: null,
  searchFor: null,
  tripOpen: false,
  planReq: { n: 0, delay: 0 },
  theme: savedTheme(),
  when: { mode: 'now', at: '' },
  snap: 'half',
  selected: [],
  activeItin: null,
  basis: 'weekday',
  weights: savedWeights(),
  cmpTab: 'live',
  toast: null,
  zoomedOut: false,
  overlay: NO_OVERLAY,
  selectedStopId: -1,
  lineStopTap: null,
  vehicleTap: null,

  focusStop: (stop) => {
    set({ selectedStopId: stop.id })
    mapApi.ease([stop.lon, stop.lat], Math.max(mapApi.zoom(), 16))
  },
  setPoint: (end, p) => set((s) => ({ [end]: p, ...bump(s) }) as Pick<State, End | 'planReq'>),
  swap: () => set((s) => ({ from: s.to, to: s.from, ...bump(s, 0, true) })),
  openSearch: (what) => set({ searchFor: what }),
  closeSearch: () => set({ searchFor: null }),
  // No plan request: with no destination there is nothing to plan.
  resetTrip: () =>
    set((s) => ({
      from: { me: true },
      to: null,
      when: { mode: 'now', at: s.when.at },
      searchFor: null,
      tripOpen: false,
      pickFor: null,
      selected: [],
      activeItin: null,
    })),
  setTripOpen: (tripOpen) => set({ tripOpen }),
  setTheme: (theme) => {
    try {
      if (theme === 'system') localStorage.removeItem(THEME_KEY)
      else localStorage.setItem(THEME_KEY, theme)
    } catch {
      // private window: the choice lasts until the page closes
    }
    set({ theme })
  },
  pickOnMap: () => {
    // The trip panel closes too: the map has to show to be tapped.
    set((s) => ({ pickFor: s.searchFor === 'line' ? null : s.searchFor, searchFor: null, tripOpen: false }))
    get().showToast((m) => m.pickOnMapToast)
  },
  pickAt: (p) => {
    const end = get().pickFor
    if (!end) return false
    set(
      (s) => ({ [end]: { ...p, label: null }, pickFor: null, ...bump(s) }) as Pick<State, End | 'pickFor' | 'planReq'>,
    )
    return endsChosen(get())
  },
  // A time is set with its own OK (or by choosing "now"): plan at once and show the routes.
  setWhen: (when, delay = 0) => set((s) => ({ when, ...bump(s, delay) })),

  toggleSelect: (id) =>
    // Compare takes exactly two: a third pick is refused (the other cards' buttons are disabled) instead of
    // silently dropping the first one.
    set((s) => ({
      selected: s.selected.includes(id)
        ? s.selected.filter((x) => x !== id)
        : s.selected.length >= 2
          ? s.selected
          : [...s.selected, id],
    })),
  setActiveItin: (id) => set({ activeItin: id }),
  setBasis: (basis) => set({ basis }),
  setWeights: (weights) => {
    try {
      if (weights) localStorage.setItem(WEIGHTS_KEY, JSON.stringify(weights))
      else localStorage.removeItem(WEIGHTS_KEY)
    } catch {
      // private window: the weights last until the page closes
    }
    set({ weights: weights ?? readWeights(null) })
  },
  setCmpTab: (cmpTab) => set({ cmpTab }),

  locate: (center, startup = false) => {
    if (!navigator.geolocation) return set({ meFailed: true })
    // The watch already keeps the dot on the device: the button centres on it at once (no wait for another fix)
    // and from then on the map follows it.
    const known = get().me
    if (center && !startup && known && watchId != null) {
      mapApi.ease([known.lon, known.lat], Math.max(mapApi.zoom(), 16), 600)
      mapApi.follow(true)
      return
    }
    set({ locating: true })
    // 'rough': centred on a quick Wi-Fi or IP guess, which the precise fix still moves on from.
    let centred: false | 'rough' | 'precise' = false
    let warned = false
    const handMoves = mapApi.handMoves()
    const show = (me: LatLon, rough: boolean) => {
      // A desktop without GPS places you by Wi-Fi or by IP address, which can be another city: say so, and offer
      // the long-press instead of trusting it.
      if (rough && center && !warned) {
        warned = true
        get().showToast((m) => m.locationRough)
      }
      if (!center || centred === 'precise' || (rough && centred)) return
      // At start the app opens on where you are, but a link to a stop, a line or a plan wins, and so does the map
      // once it was moved by hand while the fix was on its way.
      if (startup && (window.location.pathname !== '/' || mapApi.handMoves() !== handMoves)) return
      centred = rough ? 'rough' : 'precise'
      mapApi.ease([me.lon, me.lat], rough ? 12 : 16, 600)
      // The button (not the automatic first fix): the map then follows the device as it moves.
      if (!startup && !rough) mapApi.follow(true)
    }
    const fix = (p: GeolocationPosition) => ({
      me: { lat: p.coords.latitude, lon: p.coords.longitude },
      rough: !(p.coords.accuracy <= ROUGH_FIX_M),
    })
    // At startup a precise fix can take many seconds on a phone indoors: a quick rough one shows where you are first
    // (#30), and the precise one then takes over the dot.
    if (startup)
      navigator.geolocation.getCurrentPosition(
        (p) => {
          const { me, rough } = fix(p)
          if (!get().me) set({ me })
          // A guess by IP is not kept: the map would open in the wrong city on every visit.
          if (!rough) saveLastMe(me)
          show(me, rough)
        },
        () => {},
        { enableHighAccuracy: false, timeout: 5000, maximumAge: 10 * 60_000 },
      )
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const { me, rough } = fix(p)
        set({ me, locating: false, meFailed: false })
        if (!rough) saveLastMe(me)
        show(me, rough)
      },
      () => {
        set({ locating: false, meFailed: true })
        if (center) get().showToast((m) => m.locationDenied)
      },
      // No cached fix: the startup's rough one (or an old IP guess) would come back as if it were precise.
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 },
    )    // Then keep the dot on the device as it moves: every new GPS fix, not only the one asked for on a tap.
    watchMe(
      (p) => {
        const { me, rough } = fix(p)
        // A Wi-Fi or IP guess never moves a dot that a GPS fix placed.
        if (rough && get().me) return
        set({ me, locating: false, meFailed: false })
        if (!rough) mapApi.followTo([me.lon, me.lat])
      },
      () => set({ locating: false, meFailed: true }),
    )
  },

  showToast: (text, ok) => set({ toast: { id: ++toastSeq, text, ok } }),
  setSnap: (snap) => set({ snap }),
  setOverlay: (patch) => set((s) => ({ overlay: { ...s.overlay, ...patch } })),
}))
