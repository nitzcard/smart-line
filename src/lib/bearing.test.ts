import { describe, expect, it } from 'vite-plus/test'
import { bearingAlong, directionOf, signDirection } from './bearing'

describe('bearingAlong', () => {
  const east: [number, number][] = [
    [34.8, 32.0],
    [34.81, 32.0],
  ]
  it('is the way the nearest segment heads, clockwise from north', () => {
    expect(bearingAlong(east, [34.805, 32.0002])).toBeCloseTo(90, 0)
    expect(bearingAlong(east.toReversed(), [34.805, 32.0])).toBeCloseTo(270, 0)
    expect(
      bearingAlong(
        [
          [34.8, 32.0],
          [34.8, 32.01],
        ],
        [34.8, 32.005],
      ),
    ).toBeCloseTo(0, 0)
  })
  it('uses the segment the stop is closest to on a bend', () => {
    const bend: [number, number][] = [...east, [34.81, 32.01]] // east, then north
    expect(bearingAlong(bend, [34.8095, 32.008])).toBeCloseTo(0, 0)
    expect(bearingAlong(bend, [34.802, 32.0])).toBeCloseTo(90, 0)
  })
  it('has no answer for a path with no length', () => {
    expect(bearingAlong([[34.8, 32.0]], [34.8, 32.0])).toBeNull()
    expect(signDirection([], [34.8, 32.0])).toEqual({})
  })
  it('maps a bearing to one of the 24 sprites, north wrapping round', () => {
    expect(directionOf(0)).toBe(0)
    expect(directionOf(90)).toBe(6)
    expect(directionOf(359)).toBe(0)
  })
})
