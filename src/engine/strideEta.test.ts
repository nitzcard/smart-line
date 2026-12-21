import { describe, expect, it } from 'vite-plus/test'
import type { LatLon, Stop } from '../../shared/types.ts'
import type { LinePattern } from './dataFormat.ts'
import type { VehicleRow } from './stride.ts'
import { arrivalsAt, etaAt } from './strideEta.ts'

// Four stops due north, about 1.1 km apart (0.01° of latitude), 3 minutes between each on the timetable.
const coords: Record<number, LatLon> = {
  1: { lat: 32.0, lon: 34.8 },
  2: { lat: 32.01, lon: 34.8 },
  3: { lat: 32.02, lon: 34.8 },
  4: { lat: 32.03, lon: 34.8 },
}
const at = (c: number) => coords[c]
const pattern: LinePattern = { c: [1, 2, 3, 4], t: [[0, 180, 180, 180]] } as LinePattern
const NOW = Date.parse('2026-12-21T19:00:00Z')
const ping = (lat: number, agoSec = 0, start = '2026-12-21T18:50:00Z'): VehicleRow => ({
  lat,
  lon: 34.8,
  bearing: 0,
  velocity: 20,
  recorded_at_time: new Date(NOW - agoSec * 1000).toISOString(),
  distance_from_journey_start: null,
  siri_route__line_ref: 7,
  siri_ride__id: 1,
  siri_ride__vehicle_ref: 'bus',
  siri_ride__scheduled_start_time: start,
})
const mins = (eta: number | null) => (eta == null ? null : (eta - NOW) / 60_000)

describe('etaAt', () => {
  it('adds the timetable ride time from where the bus is to the stop', () => {
    expect(mins(etaAt(ping(32.01), pattern, 3, at, NOW))).toBeCloseTo(3 + 3, 1)
    // half way between stops 2 and 3: 4.5 minutes to stop 4
    expect(mins(etaAt(ping(32.015), pattern, 3, at, NOW))).toBeCloseTo(4.5, 1)
  })
  it('counts from the ping, not from now', () => {
    expect(mins(etaAt(ping(32.01, 60), pattern, 3, at, NOW))).toBeCloseTo(5, 1)
  })
  it('gives nothing for a bus past the stop or off the route', () => {
    expect(etaAt(ping(32.03), pattern, 2, at, NOW)).toBeNull()
    expect(etaAt({ ...ping(32.01), lon: 34.9 }, pattern, 3, at, NOW)).toBeNull()
  })
  it('gives nothing for a bus that has just left the stop', () => {
    expect(etaAt(ping(32.0212), pattern, 2, at, NOW)).toBeNull() // ~130 m past it
    expect(mins(etaAt(ping(32.0201), pattern, 2, at, NOW))).toBeCloseTo(0, 0) // at it, give or take the GPS
  })
  it('a bus waiting at its first stop leaves at its start time', () => {
    expect(mins(etaAt(ping(32.0, 0, '2026-12-21T19:05:00Z'), pattern, 1, at, NOW))).toBeCloseTo(5 + 3, 1)
  })
})

describe('arrivalsAt', () => {
  const stop = { code: 3, id: 3, name: '', city: '', ...coords[3]! } as Stop
  it("keeps buses of the stop's lines that are still coming", () => {
    const pings = [ping(32.0), { ...ping(32.03), siri_ride__id: 2 }, { ...ping(32.0), siri_route__line_ref: 99 }]
    const out = arrivalsAt(stop, pings, (ref) => (ref === 7 ? [pattern] : undefined), at, NOW)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ line_ref: 7, vehicle_ref: 'bus', eta: new Date(NOW + 6 * 60_000).toISOString() })
  })
})
