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
