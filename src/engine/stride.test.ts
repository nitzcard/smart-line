import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

/** A fetch whose answers are held until released, recording what was asked and in which order. */
function heldFetch() {
  const asked: string[] = []
  const held: (() => void)[] = []
  vi.stubGlobal('fetch', (url: string) => {
    asked.push(url)
    return new Promise<Response>((resolve) => held.push(() => resolve(Response.json([]))))
  })
  return { asked, releaseOne: () => held.shift()?.() }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('stride lanes', () => {
  it("starts a tapped stop's request at once, even while the traffic layer has dozens waiting", async () => {
    const { asked } = heldFetch()
    const { stride } = await import('./stride.ts')
    for (let i = 0; i < 40; i++) void stride('/siri_vehicle_locations/list', { tile: i }, 45, 'later')
    await tick()
    const traffic = asked.length
    expect(traffic).toBeLessThan(10) // background never takes every slot

    void stride('/gtfs_ride_stops/list', { gtfs_stop_ids: 1 })
    await tick()
    expect(asked.length).toBe(traffic + 1)
    expect(asked.at(-1)).toContain('gtfs_stop_ids=1')
  })

  it('runs waiting requests by lane: now, then soon, then later', async () => {
    const { asked, releaseOne } = heldFetch()
    const { stride } = await import('./stride.ts')
    for (let i = 0; i < 10; i++) void stride('/fill', { i })
    void stride('/traffic', {}, 45, 'later')
    void stride('/history', {}, 45, 'soon')
    void stride('/stop', {})
    await tick()
    expect(asked).toHaveLength(10)
    for (let i = 0; i < 3; i++) {
      releaseOne()
      await tick()
      await tick()
    }
    expect(asked.slice(10).map((u) => new URL(u).pathname)).toEqual(['/stop', '/history', '/traffic'])
  })

  it('moves a request asked for now to the front when the same one already waits in a later lane', async () => {
    const { asked } = heldFetch()
    const { stride } = await import('./stride.ts')
    for (let i = 0; i < 6; i++) void stride('/history', { i }, 45, 'soon') // background slots full
    void stride('/history', { i: 99 }, 45, 'soon')
    await tick()
    expect(asked).toHaveLength(6)
    void stride('/history', { i: 99 }) // the rider opened it: no second request, and no wait
    await tick()
    expect(asked).toHaveLength(7)
    expect(asked.at(-1)).toContain('i=99')
  })

  it("never queues live arrivals behind Stride's requests", async () => {
    const { asked } = heldFetch()
    const { stride, curlbusStop } = await import('./stride.ts')
    for (let i = 0; i < 30; i++) void stride('/gtfs_ride_stops/list', { i })
    void curlbusStop(25609)
    await tick()
    expect(asked.at(-1)).toBe('/api/curlbus/25609')
  })
})
