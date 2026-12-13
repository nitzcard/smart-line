import { describe, expect, it } from 'vite-plus/test'
import type { Vehicle } from '../types'
import { mergeVehicles, plannedStops, rideTimes } from './vehicles'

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
