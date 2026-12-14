import type { Feature } from 'geojson'
import { describe, expect, it } from 'vite-plus/test'
import { nearestTap } from './nearestTap'

const stop = (code: number, x: number, y: number): Feature => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [x, y] },
  properties: { code },
})
const flat = ([x, y]: [number, number]) => ({ x, y })

describe('nearestTap', () => {
  it('picks the stop nearest the tap, not the first listed', () => {
    // MapLibre lists the stop drawn last first: here the farther one.
    const hits = [stop(2, 20, 0), stop(1, 4, 0)]
    expect(nearestTap(hits, { x: 0, y: 0 }, flat)?.properties?.code).toBe(1)
  })

  it('measures on screen, through the projection', () => {
    const hits = [stop(1, 0, 0), stop(2, 10, 0)]
    const mirrored = ([x, y]: [number, number]) => ({ x: 10 - x, y })
    expect(nearestTap(hits, { x: 1, y: 0 }, mirrored)?.properties?.code).toBe(2)
  })

  it('has nothing to pick from no hits', () => {
    expect(nearestTap([], { x: 0, y: 0 }, flat)).toBeUndefined()
  })
})
