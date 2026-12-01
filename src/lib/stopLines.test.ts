import { describe, expect, it } from 'vite-plus/test'
import type { StopLine } from '../../shared/types.ts'
import { mergeStopLines } from '../../shared/stopLines.ts'

const STOP = { id: 1, code: 25609, name: 'x', city: 'y', lat: 32, lon: 34 }
const NOW = Date.parse('2026-12-01T10:00:00Z')
const at = (min: number) => new Date(NOW + min * 60_000).toISOString()
const line = (lineRef: number, scheduled: number[], live: (number | null)[]): StopLine => ({
  mode: 'bus',
  line_ref: lineRef,
  operator_ref: 3,
  short_name: String(lineRef),
  long_name: '',
  headsign: '',
  agency: '',
  route_type: 3,
  scheduled: scheduled.map((m, i) => ({ time: at(m), gtfs_ride_id: lineRef * 10 + i, seq: 1 })),
  live: live.map((m) => ({ eta: m == null ? null : at(m), vehicle_ref: 'v', lat: 0, lon: 0 })),
  next: null,
  sample_ride_id: null,
})

describe('mergeStopLines', () => {
  it('is nothing until either part has come', () => {
    expect(mergeStopLines(undefined, undefined, NOW)).toBeUndefined()
  })

  it('shows the timetable alone, and live arrivals alone, each ordered by its next bus', () => {
    const sched = mergeStopLines(
      { stop: STOP, lines: [line(2, [9], []), line(1, [3], [])], live_available: false },
      undefined,
      NOW,
    )!
    expect(sched.lines.map((l) => [l.line_ref, l.next])).toEqual([
      [1, at(3)],
      [2, at(9)],
    ])
    const live = mergeStopLines(undefined, { stop: STOP, lines: [line(5, [], [4])], live_available: true }, NOW)!
    expect(live.lines.map((l) => [l.line_ref, l.next])).toEqual([[5, at(4)]])
    expect(live.live_available).toBe(true)
  })

  it('puts live arrivals on the timetable line they belong to, and keeps the lines only live data knows', () => {
    const got = mergeStopLines(
      { stop: STOP, lines: [line(1, [3, 20], []), line(2, [9], [])], live_available: false },
      { stop: STOP, lines: [line(2, [], [12, null]), line(7, [], [1]), line(8, [], [null])], live_available: true },
      NOW,
    )!
    expect(got.lines.map((l) => [l.line_ref, l.next])).toEqual([
      [7, at(1)],
      [1, at(3)],
      [2, at(12)], // the live estimate wins over the 9-minute timetable
    ])
    expect(got.lines.find((l) => l.line_ref === 2)!.live).toHaveLength(2)
    expect(got.lines.some((l) => l.line_ref === 8)).toBe(false) // live without an arrival time, on no known line
  })
})
