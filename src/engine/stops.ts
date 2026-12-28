// National stops index, with a grid for spatial lookups: every stop a ride calls at in the timetable's window, from
// MOT's GTFS (/data/stops.json, written by the data job with the timetable, dataFormat.ts). Stop ids are MOT's;
// stop codes (the number on the sign) are what joins them to Stride's live data.
import type { NearStop, Route, Stop } from '../../shared/types.ts'
import { headsignCity } from '../../shared/headsign.ts'
import { readData } from './data.ts'
import { MOT_STOPS } from './dataFormat.ts'
import { haversine } from '../../shared/geo.ts'
import { loadBearings, stopBearing } from './shapes.ts'

const CELL = 0.01 // ~1.1 km north-south
/** A cell's narrower side (east-west), at Israel's northern end. */
const CELL_MIN_M = 925

export interface Index {
  /** One per code, as `byCode` and `grid`. */
  stops: Stop[]
  /** Every stop id, also the ones that share a code. */
  byId: Map<number, Stop>
  byCode: Map<number, Stop>
  grid: Map<string, Stop[]>
}

let state: Promise<Index> | null = null

const dateFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' })
export const israelDate = (d = new Date()) => dateFormat.format(d)

const offsetFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Jerusalem',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})

/** Milliseconds Israel local time is ahead of UTC at a given moment (2h or 3h). */
function israelOffset(ms: number) {
  const p = Object.fromEntries(offsetFormat.formatToParts(ms).map((x) => [x.type, Number(x.value)])) as Record<
    string,
    number
  >
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!) - Math.floor(ms / 60_000) * 60_000
}

/**
 * Where the GTFS times of service day `date` (YYYY-MM-DD) count from, epoch ms: noon minus 12 hours in Israel, as
 * GTFS defines it. That is midnight, except on the two days a year the clocks change, when counting from midnight
 * would put every ride after 02:00 an hour off (a ride timetabled at 10:00 must still leave at 10:00).
 */
export function israelMidnight(date: string) {
  const noon = Date.parse(`${date}T12:00:00Z`)
  return noon - israelOffset(noon - 3 * 3600_000) - 12 * 3600_000
}

/** How far back to go from `at` to reach the same Israel wall-clock time `back` ms earlier, across DST changes. */
export const sameClockShift = (at: number, back: number) =>
  back ? back + israelOffset(at - back) - israelOffset(at) : 0

const cellKey = (lat: number, lon: number) => `${Math.floor(lat / CELL)}:${Math.floor(lon / CELL)}`

/**
 * MOT lists some stops under several ids with the same code and place (a terminal's platforms: 223 codes on
 * Dec 21). To a rider that is one stop, so lists, search and the map have it once.
 */
export function buildIndex(all: Stop[]): Index {
  const byId = new Map<number, Stop>()
  const byCode = new Map<number, Stop>()
  const grid = new Map<string, Stop[]>()
  for (const s of all) {
    byId.set(s.id, s)
    byCode.set(s.code, s)
  }
  const stops = [...byCode.values()]
  for (const s of stops) {
    const k = cellKey(s.lat, s.lon)
    const cell = grid.get(k)
    if (cell) cell.push(s)
    else grid.set(k, [s])
  }
  return { stops, byId, byCode, grid }
}

/** The stops index, read once; rejects when the file can't be read (and is asked for again next time). */
export function getStops(): Promise<Index> {
  if (!state) {
    state = readData(MOT_STOPS, async (res) => {
      if (!res.ok) throw new Error(`stops ${res.status}`)
      return buildIndex((await res.json()) as Stop[])
    })
    state.catch(() => (state = null))
  }
  return state
}

/** The stops in a box, each with the way traffic faces there when the timetable's shapes say so. */
export async function stopsInBbox(s: number, w: number, n: number, e: number, max = 600) {
  const [{ grid }] = await Promise.all([getStops(), loadBearings()])
  const out: Stop[] = []
  for (let la = Math.floor(s / CELL); la <= Math.floor(n / CELL); la++)
    for (let lo = Math.floor(w / CELL); lo <= Math.floor(e / CELL); lo++)
      for (const st of grid.get(`${la}:${lo}`) ?? [])
        if (st.lat >= s && st.lat <= n && st.lon >= w && st.lon <= e) {
          const bearing = stopBearing(st.code)
          out.push(bearing == null ? st : { ...st, bearing })
          if (out.length >= max) return out
        }
  return out
}

export async function nearbyStops(lat: number, lon: number, radiusM = 600, max = 10, idx?: Index): Promise<NearStop[]> {
  const { grid } = idx ?? (await getStops())
  const r = Math.ceil(radiusM / CELL_MIN_M)
  const la0 = Math.floor(lat / CELL)
  const lo0 = Math.floor(lon / CELL)
  const out: NearStop[] = []
  for (let la = la0 - r; la <= la0 + r; la++)
    for (let lo = lo0 - r; lo <= lo0 + r; lo++)
      for (const st of grid.get(`${la}:${lo}`) ?? []) {
        const d = haversine(lat, lon, st.lat, st.lon)
        if (d <= radiusM) out.push({ ...st, dist: Math.round(d) })
      }
  const sorted = out.toSorted((a, b) => a.dist - b.dist)
  // Never cut between stops at the same spot: a light-rail station is one stop per direction, both at
  // identical coordinates, and keeping only one of them would hide a whole direction.
  let n = Math.min(max, sorted.length)
  while (n > 0 && n < sorted.length && sorted[n]!.dist === sorted[n - 1]!.dist) n++
  return sorted.slice(0, n)
}

/** Stops by the number on the sign or by name and city: the exact ones first, then those that start with the text. */
export async function searchStops(q: string, max = 8) {
  const { stops } = await getStops()
  const needle = q.trim()
  if (!needle) return []
  const isCode = /^\d+$/.test(needle)
  const [exact, starts, within]: [Stop[], Stop[], Stop[]] = [[], [], []]
  for (const s of stops) {
    const text = isCode ? String(s.code) : `${s.name} ${s.city}`
    if (text === needle || (!isCode && s.name === needle)) exact.push(s)
    else if (text.startsWith(needle)) starts.push(s)
    else if (!isCode && text.includes(needle)) within.push(s)
  }
  return [...exact, ...starts, ...within].slice(0, max)
}

let centroids: { idx: Index; byCity: Map<string, { lat: number; lon: number }> } | null = null

/** Average position of each city's stops: where a GTFS city name is on the map. */
export async function cityCentroids() {
  const idx = await getStops()
  if (centroids?.idx !== idx) {
    const sum = new Map<string, { lat: number; lon: number; n: number }>()
    for (const s of idx.stops) {
      const c = sum.get(s.city) ?? { lat: 0, lon: 0, n: 0 }
      c.lat += s.lat
      c.lon += s.lon
      c.n++
      sum.set(s.city, c)
    }
    const byCity = new Map([...sum].map(([city, c]) => [city, { lat: c.lat / c.n, lon: c.lon / c.n }]))
    centroids = { idx, byCity }
  }
  return centroids.byCity
}

/** The line with its destination's city (`to_city`) when the headsign ends with a city our stops know. */
export async function withDestinationCity<R extends Route>(lines: R[]): Promise<R[]> {
  const byCity = await cityCentroids()
  return lines.map((l) => {
    const city = headsignCity(l.headsign, (c) => byCity.has(c))
    return city ? { ...l, to_city: city } : l
  })
}

/** A stop by its code (the number on the sign). */
export async function stopByCode(code: number) {
  return (await getStops()).byCode.get(code)
}
