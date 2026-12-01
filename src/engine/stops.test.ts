import { describe, expect, it, vi } from 'vite-plus/test'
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

describe('getStops just after midnight', () => {
  it("uses the newest published day at once when today's isn't published, without asking Stride", async () => {
    vi.useFakeTimers({ now: new Date('2026-12-01T22:05:00Z'), toFake: ['Date'] }) // 00:05 on 2 Dec in Israel
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      if (url === '/data/stops/index.json') return Response.json({ dates: ['2026-11-30', '2026-12-01'] })
      if (url === '/data/stops/2026-12-01.json') return Response.json([stop(7, 32.07, 34.78)])
      // Cloudflare answers a missing file with the app's index.html (single-page-app routing)
      return new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } })
    })
    vi.resetModules()
    const { getStops } = await import('./stops.ts')
    const idx = await getStops()
    expect(idx.date).toBe('2026-12-01')
    expect(idx.byCode.get(7)?.name).toBe('s7')
    expect(asked.some((u) => u.includes('stride'))).toBe(false)

    // Checking again later while today's still isn't out reads only the list of published days.
    asked.length = 0
    vi.setSystemTime(new Date('2026-12-01T22:12:00Z'))
    expect((await getStops()).date).toBe('2026-12-01')
    await new Promise((r) => setTimeout(r, 0))
    expect(asked).toEqual(['/data/stops/index.json'])
    vi.useRealTimers()
  })
})

describe('getStops on a cold start', () => {
  it("asks for today's stops alongside the list of days, not after it", async () => {
    vi.useFakeTimers({ now: new Date('2026-12-01T08:00:00Z'), toFake: ['Date'] })
    const asked: string[] = []
    let releaseList!: () => void
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      if (url === '/data/stops/index.json') {
        await new Promise<void>((r) => (releaseList = r))
        return Response.json({ dates: ['2026-12-01'] })
      }
      return Response.json([stop(7, 32.07, 34.78)])
    })
    vi.resetModules()
    const { getStops } = await import('./stops.ts')
    const idx = getStops()
    await new Promise((r) => setTimeout(r, 0))
    expect(asked.toSorted()).toEqual(['/data/stops/2026-12-01.json', '/data/stops/index.json'])
    releaseList()
    expect((await idx).byCode.get(7)?.name).toBe('s7')
    expect(asked).toHaveLength(2)
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
})

describe('strideStops', () => {
  it("skips a stop Stride can't send instead of losing the whole day", async () => {
    // Stride answered 2026-11-29 with a 500 for any page holding one row with a NaN coordinate.
    const rows = Array.from({ length: 40 }, (_, i) => stop(i, 32, 34.7))
    const bad = 13
    vi.stubGlobal('fetch', async (url: string) => {
      const p = new URL(url).searchParams
      const offset = Number(p.get('offset'))
      const limit = Number(p.get('limit'))
      if (offset <= bad && bad < offset + limit)
        return new Response('{"message":"Out of range float values are not JSON compliant"}', { status: 500 })
      return Response.json(rows.slice(offset, offset + limit))
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.resetModules()
    const { strideStops } = await import('./stops.ts')
    const got = await strideStops('2026-11-29')
    expect(got.map((s) => s.id)).toEqual(rows.map((s) => s.id).filter((id) => id !== bad))
  })

  it('still fails on other Stride errors', async () => {
    vi.stubGlobal('fetch', async () => new Response('down', { status: 503 }))
    vi.resetModules()
    const { strideStops } = await import('./stops.ts')
    await expect(strideStops('2026-11-29')).rejects.toThrow('HTTP 503')
  })
})
