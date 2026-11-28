import { describe, expect, it } from 'vite-plus/test'
import { buildIndex, nearbyStops } from './stops.ts'

const stop = (id: number, lat: number, lon: number) => ({ id, code: id, name: `s${id}`, city: 'x', lat, lon })

describe('nearbyStops', () => {
  it('keeps both platforms of a station even when the cap falls between them', async () => {
    // A bus stop right where you are, then a light-rail station: one stop per direction, same coordinates.
    const idx = buildIndex('d', [
      stop(1, 32.0653, 34.7828),
      stop(2, 32.0655, 34.783),
      stop(3, 32.0655, 34.783),
      stop(4, 32.07, 34.79),
    ])
    const near = await nearbyStops(32.0653, 34.7828, 150, 2, idx)
    expect(near.map((s) => s.id).toSorted()).toEqual([1, 2, 3])
  })
})
