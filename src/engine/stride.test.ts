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

  it('joins a request still waiting for its answer, however long it waits, instead of asking again', async () => {
    const { asked, releaseOne } = heldFetch()
    const { stride } = await import('./stride.ts')
    const t0 = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(t0)
    void stride('/siri_vehicle_locations/list', { line: 1 }, 30)
    await tick()
    clock.mockReturnValue(t0 + 60_000) // past its 30 s, still no answer: a refresh asks for it again
    void stride('/siri_vehicle_locations/list', { line: 1 }, 30)
    await tick()
    expect(asked).toHaveLength(1)
    releaseOne()
    await tick()
    clock.mockReturnValue(t0 + 80_000) // 20 s after the answer: still fresh
    void stride('/siri_vehicle_locations/list', { line: 1 }, 30)
    await tick()
    expect(asked).toHaveLength(1)
    clock.mockReturnValue(t0 + 95_000) // 35 s after the answer: stale
    void stride('/siri_vehicle_locations/list', { line: 1 }, 30)
    await tick()
    expect(asked).toHaveLength(2)
    clock.mockRestore()
  })

  it("never queues live arrivals behind Stride's requests", async () => {
    const { asked } = heldFetch()
    const { stride, curlbusStopOrFail } = await import('./stride.ts')
    for (let i = 0; i < 30; i++) void stride('/gtfs_ride_stops/list', { i })
    void curlbusStopOrFail(25609)
    await tick()
    expect(asked.at(-1)).toBe('/api/curlbus/25609')
  })
})

describe('when Stride fails', () => {
  it('says Stride didn\'t answer (not the browser\'s "Failed to fetch"), after one more try', async () => {
    let calls = 0
    vi.stubGlobal('fetch', () => {
      calls++
      // Overloaded, Stride answers 500 without its CORS header: the browser only says this.
      return Promise.reject(new TypeError('Failed to fetch'))
    })
    const { stride } = await import('./stride.ts')
    const { EngineError } = await import('../../shared/engine.ts')
    const err = await stride('/gtfs_routes/list', { line_refs: 1 }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(EngineError)
    expect((err as InstanceType<typeof EngineError>).code).toBe('stride')
    expect(calls).toBe(2)
  })

  it('neither retries nor relabels an answer no retry changes (a client error)', async () => {
    let calls = 0
    vi.stubGlobal('fetch', async () => {
      calls++
      return new Response('{"detail":"invalid date format"}', { status: 422 })
    })
    const { stride } = await import('./stride.ts')
    const { EngineError } = await import('../../shared/engine.ts')
    const err = await stride('/gtfs_routes/list', { date_from: 'x' }).catch((e: unknown) => e)
    expect(err).not.toBeInstanceOf(EngineError)
    expect(String((err as Error).message)).toContain('HTTP 422')
    expect(calls).toBe(1)
  })
})

describe('when curlbus fails', () => {
  it("keeps a stop's last answer for a failed refresh, but not for long (#58)", async () => {
    let fail = false
    vi.stubGlobal('fetch', async () =>
      fail
        ? new Response('slow', { status: 502 })
        : Response.json({ visits: { '38438': [{ vehicle_ref: 'v', eta: '2026-12-14 20:19:00+02:00' }] } }),
    )
    vi.useFakeTimers({ toFake: ['Date'] })
    const { curlbusStopOrFail } = await import('./stride.ts')
    expect(await curlbusStopOrFail(38438)).toHaveLength(1)
    fail = true
    vi.setSystemTime(Date.now() + 10_000)
    expect(await curlbusStopOrFail(38438)).toHaveLength(1)
    vi.setSystemTime(Date.now() + 3 * 60_000)
    await expect(curlbusStopOrFail(38438)).rejects.toThrow('HTTP 502')
    vi.useRealTimers()
  })
})

describe('curlbus arrivals', () => {
  // Stop 38115 at 00:38 (#63): line 56's bus had passed it 15 minutes before and was 6 km on, still due "now".
  const stop = { lat: 32.057125, lon: 34.86454 }
  const visit = (lat: number, eta: string) => ({
    line_name: '56',
    operator_id: '15',
    vehicle_ref: 'v',
    eta: `2026-12-16 ${eta}:00+02:00`,
    timestamp: '2026-12-16 00:38:00+02:00',
    location: { lat: String(lat), lon: '34.86454' },
  })

  it('drops a bus too far to reach the stop by its ETA', async () => {
    const { reachable } = await import('./stride.ts')
    expect(reachable(visit(32.1135, '00:38'), stop)).toBe(false) // 6.3 km away, due now
    expect(reachable(visit(32.1135, '00:45'), stop)).toBe(true) // the same bus, 7 minutes off
    expect(reachable(visit(32.0631, '00:38'), stop)).toBe(true) // 670 m away, due now
  })

  it('leaves out of the answer the arrivals that cannot be right', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json({
        visits: { '38115': [visit(32.1135, '00:38'), visit(32.0631, '00:39')] },
        stop_info: { location: stop },
      }),
    )
    const { curlbusStopOrFail } = await import('./stride.ts')
    expect((await curlbusStopOrFail(38115)).map((v) => v.eta)).toEqual(['2026-12-16 00:39:00+02:00'])
  })

  it("takes the stop's place from our stops when the answer has none (the Ministry's)", async () => {
    vi.stubGlobal('fetch', async (url: string) =>
      String(url).includes('stops.json')
        ? Response.json([{ id: 1, code: 38115, name: 'a', city: 'b', ...stop }])
        : Response.json({ visits: { '38115': [visit(32.1135, '00:38'), visit(32.0631, '00:39')] } }),
    )
    const { curlbusStopOrFail } = await import('./stride.ts')
    expect((await curlbusStopOrFail(38115)).map((v) => v.eta)).toEqual(['2026-12-16 00:39:00+02:00'])
  })
})
