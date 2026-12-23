import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

describe('live arrivals', () => {
  afterEach(() => vi.unstubAllGlobals())
  // Stop 38115 at 00:38 (#63): line 56's bus had passed it 15 minutes before and was 6 km on, still due "now".
  const stop = { lat: 32.057125, lon: 34.86454 }
  const visit = (lat: number, eta: string) => ({
    line_ref: 56,
    eta: `2026-12-16T${eta}:00+02:00`,
    recorded_at: '2026-12-16T00:38:00+02:00',
    at: { lat, lon: 34.86454 },
  })

  it('drops a bus too far to reach the stop by its ETA', async () => {
    const { reachable } = await import('./live.ts')
    expect(reachable(visit(32.1135, '00:38'), stop)).toBe(false) // 6.3 km away, due now
    expect(reachable(visit(32.1135, '00:45'), stop)).toBe(true) // the same bus, 7 minutes off
    expect(reachable(visit(32.0631, '00:38'), stop)).toBe(true) // 670 m away, due now
  })

  it('leaves out of the answer the arrivals that cannot be right', async () => {
    vi.stubGlobal('fetch', async (url: string) =>
      Response.json(
        url.startsWith('/api/live/')
          ? [visit(32.1135, '00:38'), visit(32.0631, '00:39')]
          : [{ id: 1, code: 38115, name: 'a', city: 'b', ...stop }],
      ),
    )
    const { liveVisits } = await import('./live.ts')
    expect((await liveVisits(38115)).map((v) => v.eta)).toEqual(['2026-12-16T00:39:00+02:00'])
  })
})
