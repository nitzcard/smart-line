import { describe, expect, it, vi } from 'vite-plus/test'
import type { LiveVisit } from '../../shared/edge.ts'
import { liveVisits } from './live.ts'
import type * as MotModule from './mot.ts'
import { linePatterns } from './mot.ts'
import { lineVehicles } from './transit.ts'

vi.mock('./live.ts', () => ({ liveVisits: vi.fn<typeof liveVisits>() }))
vi.mock('./mot.ts', async (orig) => ({
  ...(await orig<typeof MotModule>()),
  linePatterns: vi.fn<typeof linePatterns>(),
}))

const visit = (stop: number) =>
  ({
    line_ref: 116,
    vehicle_ref: 'A',
    at: { lat: 32 + stop / 1000, lon: 34.8 },
    recorded_at: `2026-12-12T23:40:0${stop}+02:00`,
  }) as LiveVisit

describe('lineVehicles', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime('2026-12-12T21:41:00Z')
  vi.mocked(linePatterns).mockResolvedValue([{ c: [1, 2, 3] }] as Awaited<ReturnType<typeof linePatterns>>)

  it('fails when none of the stops answered, so the map keeps the last positions', async () => {
    vi.mocked(liveVisits).mockReset().mockRejectedValue(new Error('down'))
    await expect(lineVehicles(116)).rejects.toThrow('down')
  })
  it('uses the stops that answered when only some failed', async () => {
    vi.mocked(liveVisits)
      .mockReset()
      .mockImplementation((code) => (code === 3 ? Promise.resolve([visit(3)]) : Promise.reject(new Error('down'))))
    expect(await lineVehicles(116)).toMatchObject([{ vehicle_ref: 'A', lat: 32.003 }])
  })
  it("leaves out a bus MOT hasn't heard from in over five minutes, though it still predicts its arrivals (#65)", async () => {
    const parked = { ...visit(1), vehicle_ref: 'B', recorded_at: '2026-12-12T23:35:05+02:00' }
    vi.mocked(liveVisits)
      .mockReset()
      .mockResolvedValue([visit(3), parked])
    expect((await lineVehicles(116)).map((v) => v.vehicle_ref)).toEqual(['A'])
  })
  it('asks only your stop when it is given', async () => {
    vi.mocked(liveVisits)
      .mockReset()
      .mockResolvedValue([visit(2)])
    expect(await lineVehicles(116, 2)).toMatchObject([{ vehicle_ref: 'A' }])
    expect(vi.mocked(liveVisits).mock.calls).toEqual([[2]])
  })
})
