import { describe, expect, it } from 'vite-plus/test'
import type { Vehicle } from '../types'
import { mergeVehicles } from './vehicles'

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
