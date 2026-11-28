import { create } from 'zustand'
import type { LatLon } from '../types'

// Destinations the user planned trips to, counted per place. Kept in this browser only (localStorage).

export interface Destination extends LatLon {
  label: string
  count: number
  /** Last time it was planned to, ms since epoch. */
  last: number
}

const STORAGE_KEY = 'future-bus:destinations'
const MAX_KEPT = 30

/** Two picks of the same place (~100 m apart, e.g. a stop vs. its address) count as one. */
const placeKey = (p: LatLon) => `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`

function load(): Destination[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(raw)
      ? raw.filter(
          (d): d is Destination => typeof d?.label === 'string' && Number.isFinite(d.lat) && Number.isFinite(d.lon),
        )
      : []
  } catch {
    return []
  }
}

function save(list: Destination[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
  } catch {
    // Private mode or storage full: history just isn't remembered.
  }
}

/** Most planned first; ties go to the most recent. */
export const byFrequency = (a: Destination, b: Destination) => b.count - a.count || b.last - a.last

/** Adds one trip to `p`; the newest label wins. Exported for tests. */
export function addDestination(list: Destination[], p: LatLon & { label: string }, now: number): Destination[] {
  const key = placeKey(p)
  const hit = list.find((d) => placeKey(d) === key)
  const next = hit
    ? list.map((d) => (d === hit ? { ...d, label: p.label, count: d.count + 1, last: now } : d))
    : [...list, { lat: p.lat, lon: p.lon, label: p.label, count: 1, last: now }]
  // When full, forget the least used.
  return next.toSorted(byFrequency).slice(0, MAX_KEPT)
}

interface HistoryState {
  destinations: Destination[]
  record: (p: LatLon & { label: string }) => void
  forget: (p: LatLon) => void
}

export const useHistory = create<HistoryState>()((set, get) => ({
  destinations: load(),
  record: (p) => {
    const destinations = addDestination(get().destinations, p, Date.now())
    save(destinations)
    set({ destinations })
  },
  forget: (p) => {
    const destinations = get().destinations.filter((d) => placeKey(d) !== placeKey(p))
    save(destinations)
    set({ destinations })
  },
}))

/** The `n` most frequent destinations. */
export const useFrequentDestinations = (n: number) => {
  const all = useHistory((s) => s.destinations)
  return all.toSorted(byFrequency).slice(0, n)
}
