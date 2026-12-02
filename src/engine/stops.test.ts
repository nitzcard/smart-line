import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { buildIndex, nearbyStops } from './stops.ts'

const stop = (id: number, lat: number, lon: number) => ({ id, code: id, name: `s${id}`, city: 'x', lat, lon })

describe('nearbyStops', () => {
  it('keeps both platforms of a station even when the cap falls between them', async () => {
    // A bus stop right where you are, then a light-rail station: one stop per direction, same coordinates.
    const idx = buildIndex([
      stop(1, 32.0653, 34.7828),
      stop(2, 32.0655, 34.783),
      stop(3, 32.0655, 34.783),
      stop(4, 32.07, 34.79),
    ])
    const near = await nearbyStops(32.0653, 34.7828, 150, 2, idx)
    expect(near.map((s) => s.id).toSorted()).toEqual([1, 2, 3])
  })
})

describe('getStops', () => {
  afterEach(() => vi.unstubAllGlobals())

  it("reads MOT's stops from our file once, without asking Stride", async () => {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      return url === '/data/stops.json' ? Response.json([stop(7, 32.07, 34.78)]) : new Response('', { status: 404 })
    })
    vi.resetModules()
    const { getStops } = await import('./stops.ts')
    expect((await getStops()).byCode.get(7)?.name).toBe('s7')
    await getStops()
    expect(asked).toEqual(['/data/stops.json'])
  })

  it("asks again next time when the file can't be read", async () => {
    let up = false
    vi.stubGlobal('fetch', async () =>
      up ? Response.json([stop(7, 32.07, 34.78)]) : new Response('', { status: 503 }),
    )
    vi.resetModules()
    const { getStops } = await import('./stops.ts')
    await expect(getStops()).rejects.toThrow('503')
    up = true
    expect((await getStops()).byCode.get(7)?.name).toBe('s7')
  })
})
