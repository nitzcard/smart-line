import type { FeatureCollection } from 'geojson'
import { create } from 'zustand'
import type { Messages } from './i18n/messages'
import { mapApi } from './map/mapApi'
import type { Basis, LatLon, Route, Stop, Vehicle } from './types'

// UI state only. Server data lives in TanStack Query (lib/queries.ts); the current screen lives in the URL (router.tsx).

/** A trip end: the device location, or a fixed point. `label: null` means "a point on the map". */
export type Point = { me: true } | (LatLon & { me?: false; label: string | null })
export type End = 'from' | 'to'
/** What the search overlay is for: a trip end, or looking up a line (or stop) on its own. */
export type SearchFor = End | 'line'
export type Snap = 'min' | 'half' | 'full'

export interface VehicleGroup {
  route: Pick<Route, 'mode' | 'short_name'> & { operator_ref?: number }
  vehicles: Vehicle[]
}

export const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }

interface Overlay {
  route: FeatureCollection
  routeStops: FeatureCollection
  /** Slow and jammed stretches of the drawn rides, painted over the ride line (Waze style). */
  jams: FeatureCollection
  vehicles: VehicleGroup[]
}

export const NO_OVERLAY: Overlay = { route: EMPTY, routeStops: EMPTY, jams: EMPTY, vehicles: [] }

export interface State {
  me: LatLon | null
  from: Point | null
  to: Point | null
  /** Which end the next plain map tap sets. */
  pickFor: End | null
  /** What the search overlay is choosing; null when closed. */
  searchFor: SearchFor | null
  /** `at` is Israel wall-clock time, `YYYY-MM-DDTHH:mm`, whatever the device's timezone. */
  when: { mode: 'now' | 'at'; at: string }
  snap: Snap
  /** Itineraries ticked for comparison (at most two). */
  selected: string[]
  /** The itinerary drawn on the map. */
  activeItin: string | null
  basis: Basis
  cmpTab: 'live' | 'past'
  toast: { id: number; text: (m: Messages) => string } | null
  /** The map is too far out to draw stops (the map sets this on zoom). */
  zoomedOut: boolean
  overlay: Overlay
  selectedStopId: number
}

interface Actions {
  /** Highlight a stop on the map and bring it into view. */
  focusStop: (stop: Stop) => void
  setPoint: (end: End, p: Point | null) => void
  swap: () => void
  openSearch: (what: SearchFor) => void
  closeSearch: () => void
  pickOnMap: () => void
  /** Sets the end being picked, if any. Returns true when both ends are now known (time to plan). */
  pickAt: (p: LatLon) => boolean
  setWhen: (when: State['when']) => void
  toggleSelect: (id: string) => void
  setActiveItin: (id: string) => void
  setBasis: (basis: Basis) => void
  setCmpTab: (tab: State['cmpTab']) => void
  /** `startup`: the automatic first fix — recenters only while the home screen is showing. */
  locate: (center: boolean, startup?: boolean) => void
  showToast: (text: (m: Messages) => string) => void
  setSnap: (snap: Snap) => void
  setOverlay: (patch: Partial<Overlay>) => void
}

export const resolvePoint = (p: Point | null, me: LatLon | null): LatLon | null => (p?.me ? me : p)

/** Both trip ends as coordinates, or null while one is missing (or "my location" isn't known yet). */
export function resolvedEnds(s: Pick<State, 'from' | 'to' | 'me'>) {
  const from = resolvePoint(s.from, s.me)
  const to = resolvePoint(s.to, s.me)
  return from && to ? { from, to } : null
}

let toastSeq = 0

export const useStore = create<State & Actions>()((set, get) => ({
  me: null,
  from: { me: true },
  to: null,
  pickFor: null,
  searchFor: null,
  when: { mode: 'now', at: '' },
  snap: 'half',
  selected: [],
  activeItin: null,
  basis: 'weekday',
  cmpTab: 'live',
  toast: null,
  zoomedOut: false,
  overlay: NO_OVERLAY,
  selectedStopId: -1,

  focusStop: (stop) => {
    set({ selectedStopId: stop.id })
    mapApi.ease([stop.lon, stop.lat], Math.max(mapApi.zoom(), 16))
  },
  setPoint: (end, p) => set({ [end]: p } as Pick<State, End>),
  swap: () => set((s) => ({ from: s.to, to: s.from })),
  openSearch: (what) => set({ searchFor: what }),
  closeSearch: () => set({ searchFor: null }),
  pickOnMap: () => {
    set((s) => ({ pickFor: s.searchFor === 'line' ? null : s.searchFor, searchFor: null }))
    get().showToast((m) => m.pickOnMapToast)
  },
  pickAt: (p) => {
    const end = get().pickFor
    if (!end) return false
    set({ [end]: { ...p, label: null }, pickFor: null } as Pick<State, End | 'pickFor'>)
    return !!resolvedEnds(get())
  },
  setWhen: (when) => set({ when }),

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
  setCmpTab: (cmpTab) => set({ cmpTab }),

  locate: (center, startup = false) => {
    if (!navigator.geolocation) return
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const me = { lat: p.coords.latitude, lon: p.coords.longitude }
        set({ me })
        if (center && (!startup || window.location.pathname === '/')) mapApi.ease([me.lon, me.lat], 16, 600)
      },
      () => center && get().showToast((m) => m.locationDenied),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
    )
  },

  showToast: (text) => set({ toast: { id: ++toastSeq, text } }),
  setSnap: (snap) => set({ snap }),
  setOverlay: (patch) => set((s) => ({ overlay: { ...s.overlay, ...patch } })),
}))
