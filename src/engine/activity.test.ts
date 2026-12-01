import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('activity', () => {
  it('groups what is in flight by source and topic, queued apart from running', async () => {
    const { snapshot, strideTopic, track } = await import('./activity.ts')
    const a = track('stride', strideTopic('/gtfs_ride_stops/list'))
    const b = track('stride', strideTopic('/siri_vehicle_locations/list'), true)
    track('stride', strideTopic('/siri_vehicle_locations/list'), true)
    track('curlbus', 'live')
    expect(snapshot()).toEqual([
      { source: 'stride', topic: 'timetable', running: 1, queued: 0 },
      { source: 'stride', topic: 'gps', running: 0, queued: 2 },
      { source: 'curlbus', topic: 'live', running: 1, queued: 0 },
    ])
    b.started()
    a.done()
    expect(snapshot()).toEqual([
      { source: 'stride', topic: 'gps', running: 1, queued: 1 },
      { source: 'curlbus', topic: 'live', running: 1, queued: 0 },
    ])
  })

  it('reports a burst of changes once, and Stride requests as queued, then running, then gone', async () => {
    const held: (() => void)[] = []
    vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => held.push(() => resolve(Response.json([])))))
    const { onActivity } = await import('./activity.ts')
    const { stride } = await import('./stride.ts')
    const reports: unknown[] = []
    onActivity((now) => reports.push(now))
    const asked = Array.from({ length: 12 }, (_, i) => stride('/gtfs_ride_stops/list', { i }))
    await new Promise((r) => setTimeout(r, 150))
    expect(reports).toEqual([[{ source: 'stride', topic: 'timetable', running: 10, queued: 2 }]])
    for (let i = 0; i < 12; i++) {
      held.shift()?.()
      await new Promise((r) => setTimeout(r, 0))
    }
    await Promise.all(asked)
    await new Promise((r) => setTimeout(r, 150))
    expect(reports.at(-1)).toEqual([])
  })
})
