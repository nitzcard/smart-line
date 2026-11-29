import { create } from 'zustand'
import type { LatLon } from '../types'
import type { LineSearch } from './nav'

// What the user goes back to, counted per item: destinations they planned trips to and lines they opened.
// Kept in this browser only (localStorage).

interface Counted {
  count: number
  /** Last time it was used, ms since epoch. */
  last: number
}

export interface Destination extends LatLon, Counted {
  label: string
}

/** A line as it opens (no stop: that depends on where it was opened from). */
export type SavedLine = Omit<LineSearch, 'stop'>
export interface FrequentLine extends Counted {
  line: SavedLine
}

const DESTINATIONS_KEY = 'future-bus:destinations'
const LINES_KEY = 'future-bus:lines'
const MAX_KEPT = 30

/** Two picks of the same place (~100 m apart, e.g. a stop vs. its address) count as one. */
const placeKey = (p: LatLon) => `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`
/** A line in one direction (each direction has its own line_ref). */
export const lineKey = (l: Pick<LineSearch, 'op' | 'ref'>) => `${l.op}:${l.ref}`

function load<T>(key: string, valid: (v: unknown) => v is T): T[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(raw) ? raw.filter(valid) : []
  } catch {
    return []
  }
}

function save(key: string, list: unknown[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list))
  } catch {
    // Private mode or storage full: history just isn't remembered.
  }
}

/** Most used first; ties go to the most recent. */
export const byFrequency = (a: Counted, b: Counted) => b.count - a.count || b.last - a.last

/** Counts one more use of `item` (matched by `key`), the newest fields winning; when full, forgets the least used. */
function addUse<T extends Counted>(
  list: T[],
  item: Omit<T, keyof Counted>,
  key: (t: Omit<T, keyof Counted>) => string,
  now: number,
): T[] {
  const k = key(item)
  const hit = list.find((d) => key(d) === k)
  const next = hit
    ? list.map((d) => (d === hit ? ({ ...d, ...item, count: d.count + 1, last: now } as T) : d))
    : [...list, { ...item, count: 1, last: now } as T]
  return next.toSorted(byFrequency).slice(0, MAX_KEPT)
}

/** Adds one trip to `p`; the newest label wins. Exported for tests. */
export const addDestination = (list: Destination[], p: LatLon & { label: string }, now: number) =>
  addUse<Destination>(list, { lat: p.lat, lon: p.lon, label: p.label }, placeKey, now)

/** Adds one opening of `line`. Exported for tests. */
export const addLine = (list: FrequentLine[], line: LineSearch, now: number) => {
  const { stop: _, ...saved } = line
  return addUse<FrequentLine>(list, { line: saved }, (f) => lineKey(f.line), now)
}

const isCounted = (d: unknown): d is Counted =>
  !!d && Number.isFinite((d as Counted).count) && Number.isFinite((d as Counted).last)

interface HistoryState {
  destinations: Destination[]
  lines: FrequentLine[]
  record: (p: LatLon & { label: string }) => void
  forget: (p: LatLon) => void
  recordLine: (l: LineSearch) => void
}

export const useHistory = create<HistoryState>()((set, get) => ({
  destinations: load(
    DESTINATIONS_KEY,
    (d): d is Destination =>
      isCounted(d) &&
      typeof (d as Destination).label === 'string' &&
      Number.isFinite((d as Destination).lat) &&
      Number.isFinite((d as Destination).lon),
  ),
  lines: load(LINES_KEY, (d): d is FrequentLine => {
    const l = (d as FrequentLine | null)?.line
    return isCounted(d) && !!l && Number.isFinite(l.ref) && Number.isFinite(l.op) && typeof l.name === 'string'
  }),
  record: (p) => {
    const destinations = addDestination(get().destinations, p, Date.now())
    save(DESTINATIONS_KEY, destinations)
    set({ destinations })
  },
  forget: (p) => {
    const destinations = get().destinations.filter((d) => placeKey(d) !== placeKey(p))
    save(DESTINATIONS_KEY, destinations)
    set({ destinations })
  },
  recordLine: (l) => {
    const lines = addLine(get().lines, l, Date.now())
    save(LINES_KEY, lines)
    set({ lines })
  },
}))

/** The `n` most frequent destinations. */
export const useFrequentDestinations = (n: number) => {
  const all = useHistory((s) => s.destinations)
  return all.toSorted(byFrequency).slice(0, n)
}

/** The `n` most opened lines. */
export const useFrequentLines = (n: number) => {
  const all = useHistory((s) => s.lines)
  return all.toSorted(byFrequency).slice(0, n)
}
