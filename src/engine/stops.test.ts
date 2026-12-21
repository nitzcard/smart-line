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

describe('stops MOT lists under several ids', () => {
  const twice = [stop(1, 32.28, 34.864), { ...stop(2, 32.28, 34.864), code: 1 }, stop(3, 32.281, 34.864)]

  it('are one stop to a rider, found by any of their ids', async () => {
    const idx = buildIndex(twice)
    expect((await nearbyStops(32.28, 34.864, 500, 5, idx)).map((s) => s.code)).toEqual([1, 3])
    expect([idx.byId.get(1)?.code, idx.byId.get(2)?.code]).toEqual([1, 1])
  })
})

describe('nearbyStops', () => {
  it('reaches every stop in the radius, whichever way it lies, and none beyond', async () => {
    const [lat, lon] = [33.2, 35.5]
    const around = [
      [0.0085, 0],
      [-0.0085, 0],
      [0, 0.0102],
      [0, -0.0102],
      [0.0095, 0],
      [0, 0.0112],
    ] as const // the first four ~950 m off, the last two ~1050 m
    const idx = buildIndex(around.map(([a, o], i) => stop(i + 1, lat + a, lon + o)))
    expect((await nearbyStops(lat, lon, 1000, 10, idx)).map((s) => s.id).toSorted()).toEqual([1, 2, 3, 4])
  })
})

describe('searchStops', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('puts the exact number first, not just numbers that start with it', async () => {
    const stops = [2500, 2501, 2502, 250].map((c) => stop(c, 32, 34.8))
    vi.stubGlobal('fetch', async () => Response.json(stops))
    vi.resetModules()
    const { searchStops } = await import('./stops.ts')
    expect((await searchStops('250', 2)).map((s) => s.code)).toEqual([250, 2500])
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
