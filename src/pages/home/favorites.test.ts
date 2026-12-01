import { describe, expect, it } from 'vite-plus/test'
import type { RideStop } from '../../types'
import type { SavedLine } from '../../lib/history'
import { groupByNearestStop } from './favorites'

const stop = (code: number, lat: number, lon: number): RideStop => ({
  seq: code,
  stop_id: code,
  code,
  name: `S${code}`,
  city: '',
  lat,
  lon,
  arrival: '',
  departure: '',
  dist: null,
})
const line = (ref: number): SavedLine => ({ ref, op: 3, mode: 'bus', name: String(ref), to: 'X' })
const me = { lat: 32.08, lon: 34.78 }
// ~110 m per 0.001° of latitude.
const near = stop(1, 32.081, 34.78)
const nearer = stop(2, 32.0805, 34.78)
const far = stop(3, 32.1, 34.78)
const end = stop(9, 32.08, 34.78)

describe('groupByNearestStop', () => {
  it('puts each line under its nearest stop, nearest stop first, lines in the given order', () => {
    const groups = groupByNearestStop(me, [
      { line: line(1), stops: [far, near, end] },
      { line: line(2), stops: [nearer, near, end] },
      { line: line(3), stops: [near, far, end] },
    ])
    expect(groups.map((g) => [g.stop.code, g.lines.map((l) => l.ref)])).toEqual([
      [2, [2]],
      [1, [1, 3]],
    ])
    expect(groups[0]!.dist).toBeCloseTo(55, -1)
  })

  it('leaves out lines not loaded yet, out of range, or passing only at their last stop', () => {
    const groups = groupByNearestStop(me, [
      { line: line(1), stops: undefined },
      { line: line(2), stops: [far, stop(4, 32.2, 34.78)] },
      { line: line(3), stops: [far, end] },
    ])
    expect(groups).toEqual([])
  })
})
