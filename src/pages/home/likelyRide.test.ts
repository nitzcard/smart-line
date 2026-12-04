import { describe, expect, it } from 'vite-plus/test'
import type { Destination } from '../../lib/history'
import type { Itinerary, Leg, Route } from '../../types'
import { firstRides, likelyDestination } from './likelyRide'

const home: Destination = { lat: 32.08, lon: 34.78, label: 'Home', count: 9, last: 0 }
const work: Destination = { lat: 32.1, lon: 34.8, label: 'Work', count: 7, last: 0 }

describe('likelyDestination', () => {
  it('at home: the most frequent place that is not here', () => {
    expect(likelyDestination([home, work], { lat: 32.0805, lon: 34.7805 })?.label).toBe('Work')
  })
  it('at work: home', () => {
    expect(likelyDestination([home, work], { lat: 32.1, lon: 34.8 })?.label).toBe('Home')
  })
  it('elsewhere: the most frequent', () => {
    expect(likelyDestination([home, work], { lat: 31.9, lon: 34.8 })?.label).toBe('Home')
  })
  it('none when the only place is here', () => {
    expect(likelyDestination([home], home)).toBeNull()
    expect(likelyDestination([], home)).toBeNull()
  })
})

const route = (line_ref: number): Route => ({
  mode: 'bus',
  line_ref,
  operator_ref: 5,
  short_name: String(line_ref),
  long_name: '',
  headsign: 'X',
  agency: 'Dan',
  route_type: 3,
})
const leg = (line_ref: number, board: number): Leg => ({
  route: route(line_ref),
  gtfs_ride_id: 1,
  ride_start: null,
  board: { stop_id: board, code: board, name: `S${board}`, seq: 1, dist: null, time: '', lat: 0, lon: 0 },
  alight: { stop_id: 9, code: 9, name: 'S9', seq: 9, dist: null, time: '', lat: 0, lon: 0 },
  board_offset_sec: null,
  alight_offset_sec: null,
  scheduled_min: 10,
})
const itin = (legs: Leg[], walkSec = 240): Itinerary => ({
  id: legs.map((l) => l.route.line_ref).join('-'),
  legs,
  walks: [walkSec, 60],
  walkMeters: [300, 80],
  leave: '',
  arrive: '',
  durationMin: 20,
  transfers: legs.length - 1,
})
const plan = (its: Itinerary[]) => ({ t0: '', itineraries: its })

describe('firstRides', () => {
  it('the first line of each route, at its stop, with the lines after a change', () => {
    const rides = firstRides(plan([itin([leg(18, 100)]), itin([leg(5, 200), leg(26, 300)], 400)]))
    expect(rides.map((r) => [r.route.line_ref, r.board.code, r.walkMin, r.after.map((t) => t.line_ref)])).toEqual([
      [18, 100, 4, []],
      [5, 200, 7, [26]],
    ])
  })
  it('the same line at the same stop once; at another stop again', () => {
    const rides = firstRides(
      plan([itin([leg(5, 200), leg(26, 300)]), itin([leg(5, 200), leg(1, 400)]), itin([leg(5, 201)])]),
    )
    expect(rides.map((r) => r.board.code)).toEqual([200, 201])
  })
  it('skips walking-only routes and stops at the cap', () => {
    const its = [itin([]), ...[1, 2, 3, 4, 5].map((n) => itin([leg(n, n)]))]
    expect(firstRides(plan(its), 3).map((r) => r.route.line_ref)).toEqual([1, 2, 3])
  })
})
