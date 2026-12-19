import { describe, expect, it } from 'vite-plus/test'
import type { Vehicle } from '../types'
import { withBuses } from './timetable'
import { busesDue, followBus, mergeVehicles, plannedStops, rideProgress, rideTimes, withStopEtas } from './vehicles'

const bus = (o: Partial<Vehicle>): Vehicle => ({
  ride_id: 0,
  vehicle_ref: 'A',
  lat: 32,
  lon: 34.8,
  bearing: null,
  velocity: null,
  recorded_at: '2026-12-11T21:30:00Z',
  scheduled_start: '',
  ...o,
})

describe('mergeVehicles', () => {
  it("puts Stride's bus where curlbus sees it now, pointing the way it moved, and drops buses only Stride has", () => {
    const stride = [
      bus({ ride_id: 7, velocity: 30, bearing: 90, recorded_at: '2026-12-11T21:23:00Z' }),
      bus({ vehicle_ref: 'B', ride_id: 8 }),
    ]
    const live = [bus({ lat: 32.01 })]
    const [a, ...rest] = mergeVehicles(stride, live)!
    expect(rest).toEqual([])
    expect(a).toMatchObject({ ride_id: 7, lat: 32.01, velocity: null, recorded_at: '2026-12-11T21:30:00Z' })
    expect(a!.bearing).toBeCloseTo(0)
  })
  it("falls back to Stride's buses when curlbus has none, and waits for Stride before saying none", () => {
    const stride = [bus({ ride_id: 7 })]
    expect(mergeVehicles(stride, [])).toBe(stride)
    expect(mergeVehicles(undefined, [])).toBeUndefined()
    expect(mergeVehicles(undefined, [], { stride: true })).toEqual([])
    expect(mergeVehicles(undefined, undefined)).toBeUndefined()
  })
  it("trusts curlbus's none on a bus line: a bus only Stride has stopped reporting (#65)", () => {
    const stride = [bus({ ride_id: 7 })]
    expect(mergeVehicles(stride, [], {}, 'bus')).toEqual([])
    expect(mergeVehicles(stride, [], {}, 'lrt')).toBe(stride)
    expect(mergeVehicles(stride, undefined, { live: true }, 'bus')).toBe(stride)
  })
  it("doesn't show Stride's minutes-old buses before curlbus's first answer, only once it failed", () => {
    const stride = [bus({ ride_id: 7 })]
    expect(mergeVehicles(stride, undefined)).toBeUndefined()
    expect(mergeVehicles(stride, undefined, { live: true })).toBe(stride)
  })
})

describe('rideTimes', () => {
  const plan = plannedStops([
    { lat: 32, lon: 34.8, departure: '2026-12-11T21:00:00Z' },
    { lat: 32.01, lon: 34.8, departure: '2026-12-11T21:10:00Z' },
    { lat: 32, lon: 34.8001, departure: '2026-12-11T21:40:00Z' },
  ])

  it('counts the minutes from the planned start to where the bus was seen', () => {
    const t = rideTimes(
      bus({ lat: 31.5, scheduled_start: '2026-12-11T21:07:00Z', recorded_at: '2026-12-11T21:30:30Z' }),
    )
    expect(t).toEqual({ start: '2026-12-11T21:07:00.000Z', elapsedMin: 23, here: null })
  })

  it('compares with the timetable at the stop the bus is at', () => {
    const t = rideTimes(
      bus({ lat: 32.0101, scheduled_start: '2026-12-11T21:00:00Z', recorded_at: '2026-12-11T21:14:00Z' }),
      plan,
    )
    expect(t?.here).toEqual({ planned: '2026-12-11T21:10:00.000Z', lateMin: 4 })
  })

  it('takes the pass nearer in time at a stop the line passes twice', () => {
    const t = rideTimes(bus({ scheduled_start: '2026-12-11T21:00:00Z', recorded_at: '2026-12-11T21:38:00Z' }), plan)
    expect(t?.here).toEqual({ planned: '2026-12-11T21:40:00.000Z', lateMin: -2 })
  })

  it('says nothing without a planned start', () => {
    expect(rideTimes(bus({}), plan)).toBeNull()
  })
})

describe('rideProgress', () => {
  const stops = [
    { seq: 1, lat: 32, lon: 34.8, departure: '2026-12-11T21:00:00Z' },
    { seq: 2, lat: 32.01, lon: 34.8, departure: '2026-12-11T21:10:00Z' },
    { seq: 3, lat: 32, lon: 34.8001, departure: '2026-12-11T21:40:00Z' },
  ]

  it('finds the stop the ride’s bus is at and how late it runs there', () => {
    expect(rideProgress(bus({ lat: 32.0101, recorded_at: '2026-12-11T21:14:00Z' }), stops)).toEqual({
      seq: 2,
      lateMin: 4,
    })
  })

  it('takes the pass nearer in time on a loop, and says nothing between stops', () => {
    expect(rideProgress(bus({ recorded_at: '2026-12-11T21:38:00Z' }), stops)).toEqual({ seq: 3, lateMin: -2 })
    expect(rideProgress(bus({ lat: 32.005 }), stops)).toBeNull()
    // waiting at the first stop before its time: due on time, not early
    expect(rideProgress(bus({ recorded_at: '2026-12-11T20:55:00Z' }), stops)).toEqual({ seq: 1, lateMin: 0 })
  })
})

describe('busesDue', () => {
  const stops = [
    { seq: 1, lat: 32, lon: 34.8, departure: '2026-12-11T21:00:00Z' },
    { seq: 2, lat: 32.01, lon: 34.8, departure: '2026-12-11T21:10:00Z' },
    { seq: 3, lat: 32.02, lon: 34.8, departure: '2026-12-11T21:20:00Z' },
  ]

  it('says when each bus not yet past the stop comes, by where it is on its own ride', () => {
    const due = busesDue(
      [
        // an earlier ride (20:40) standing at stop 3 at 21:06: 6 min late, due there now
        bus({
          vehicle_ref: 'early',
          lat: 32.02,
          scheduled_start: '2026-12-11T20:40:00Z',
          recorded_at: '2026-12-11T21:06:00Z',
        }),
        // the 21:00 ride at stop 1 at 21:02: 2 min late
        bus({ vehicle_ref: 'mine', scheduled_start: '2026-12-11T21:00:00Z', recorded_at: '2026-12-11T21:02:00Z' }),
        // past stop 2 already: not due at it
        bus({
          vehicle_ref: 'gone',
          lat: 32.02,
          scheduled_start: '2026-12-11T20:50:00Z',
          recorded_at: '2026-12-11T21:10:00Z',
        }),
      ],
      stops,
      2,
    )
    expect(due).toEqual([{ vehicle_ref: 'mine', sched: '2026-12-11T21:10:00.000Z', eta: '2026-12-11T21:12:00.000Z' }])
    expect(
      busesDue(
        [
          bus({
            vehicle_ref: 'early',
            lat: 32.02,
            scheduled_start: '2026-12-11T20:40:00Z',
            recorded_at: '2026-12-11T21:06:00Z',
          }),
        ],
        stops,
        3,
      ),
    ).toEqual([{ vehicle_ref: 'early', sched: '2026-12-11T21:00:00.000Z', eta: '2026-12-11T21:06:00.000Z' }])
  })
})

describe('followBus', () => {
  const stops = [
    { seq: 1, lat: 32, lon: 34.8, departure: '2026-12-11T21:00:00Z' },
    { seq: 2, lat: 32.01, lon: 34.8, departure: '2026-12-11T21:10:00Z' },
    { seq: 3, lat: 32.02, lon: 34.8, departure: '2026-12-11T21:20:00Z' },
  ]
  // the 20:50 ride at stop 3 (past stop 2), and the 21:00 ride at stop 1, 2 min late
  const ahead = bus({
    vehicle_ref: 'ahead',
    lat: 32.02,
    scheduled_start: '2026-12-11T20:50:00Z',
    recorded_at: '2026-12-11T21:10:00Z',
  })
  const coming = bus({
    vehicle_ref: 'coming',
    scheduled_start: '2026-12-11T21:00:00Z',
    recorded_at: '2026-12-11T21:02:00Z',
  })

  it('follows the next bus to reach your stop, with its own times (#66)', () => {
    expect(followBus([ahead, coming], stops, { seq: 2 })?.place).toEqual({
      vehicle_ref: 'coming',
      seq: 1,
      lateMin: 2,
      shiftMs: 0,
    })
  })

  it('follows the bus you are on, and a tapped one before either', () => {
    expect(followBus([ahead, coming], stops, { seq: 2, me: { lat: 32.0201, lon: 34.8 } })?.bus.vehicle_ref).toBe(
      'ahead',
    )
    expect(
      followBus([ahead, coming], stops, { seq: 2, me: { lat: 32, lon: 34.8 }, tapped: 'ahead' })?.place,
    ).toMatchObject({
      seq: 3,
      shiftMs: -10 * 60_000,
    })
    expect(followBus([ahead], stops, { seq: 2 })).toBeNull()
  })
})

describe('withBuses', () => {
  it('gives each bus on its way its own departure, by its planned time there', () => {
    const live = withBuses(
      ['2026-12-11T21:00:00Z', '2026-12-11T21:10:00Z'],
      [{ vehicle_ref: 'A', sched: '2026-12-11T21:01:00Z', eta: '2026-12-11T21:09:00Z' }],
    )
    expect([...live]).toEqual([['2026-12-11T21:00:00Z', { eta: '2026-12-11T21:09:00Z', vehicle_ref: 'A' }]])
  })
})

describe('withStopEtas', () => {
  const now = Date.parse('2026-12-19T17:45:00Z')
  const iso = (min: number) => new Date(now + min * 60_000).toISOString()
  it("gives the stop's own ETA to the map's bus it knows, and adds the buses the map lacks", () => {
    const due = [{ vehicle_ref: 'a', sched: iso(5), eta: iso(7) }]
    const etas = [
      { vehicle_ref: 'a', eta: iso(10) },
      { vehicle_ref: 'b', eta: iso(25) },
      { vehicle_ref: 'gone', eta: iso(-3) },
      { vehicle_ref: 'x', eta: null },
    ]
    expect(withStopEtas(due, etas, now)).toEqual([
      { vehicle_ref: 'a', sched: iso(5), eta: iso(10) },
      { vehicle_ref: 'b', sched: iso(25), eta: iso(25) },
    ])
  })
  it('leaves the map’s buses as they are when the stop has nothing', () => {
    expect(withStopEtas(undefined, [], now)).toBeUndefined()
  })
})
