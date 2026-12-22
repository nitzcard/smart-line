import { describe, expect, it } from 'vite-plus/test'
import type { StopLine } from '../../shared/types.ts'
import { joinVariants, mergeStopLines, nextArrivals, oncePerLine } from '../../shared/stopLines.ts'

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

describe('joinVariants: a line whose route variants have their own line_refs is one row (#73)', () => {
  const variant = (ref: number, scheduled: number[], live: number[], to = 'מסוף קרית אונו-קרית אונו'): StopLine => ({
    ...line(ref, scheduled, live),
    short_name: '1',
    headsign: to,
    to_city: 'קרית אונו',
  })
  const rowsOf = (...lines: StopLine[]) =>
    joinVariants(mergeStopLines({ stop: STOP, lines, live_available: false }, undefined, NOW)!.lines)

  it('stands on the variant that comes first, with the times of both', () => {
    const [row, ...rest] = rowsOf(variant(951, [20, 40], [21]), variant(952, [5, 30], [6]))
    expect(rest).toEqual([])
    expect(row!.line_ref).toBe(952)
    expect(row!.scheduled.map((s) => s.time)).toEqual([5, 20, 30, 40].map(at))
    expect(row!.live.map((v) => v.eta)).toEqual([6, 21].map(at))
  })

  it("doesn't let a later live bus hide a sooner one with timetable times only", () => {
    const [row] = rowsOf(variant(951, [20], [21]), variant(952, [5], []))
    expect(row!.live).toEqual([])
    expect(row!.scheduled[0]!.time).toBe(at(5))
  })

  it('keeps lines of the same number to another last stop apart', () => {
    const other = variant(953, [9], [], 'מסוף אור יהודה-אור יהודה')
    expect(rowsOf(variant(951, [5], []), other)).toHaveLength(2)
    expect(oncePerLine([variant(951, [], []), variant(952, [], []), other]).map((l) => l.line_ref)).toEqual([951, 953])
  })
})

describe("nextArrivals: a line's next vehicles, live and timetable, each once", () => {
  const next = (scheduled: number[], live: number[]) =>
    nextArrivals(line(1, scheduled, live), NOW).map(
      (a) => `${(Date.parse(a.time) - NOW) / 60_000}${a.live ? ' live' : ''}`,
    )

  it('shows the timetable when nothing is live', () => {
    expect(next([5, 15, 25], [])).toEqual(['5', '15', '25'])
  })

  it('a late bus stands for its own ride, not the one after it', () => {
    expect(next([5, 15, 25], [12])).toEqual(['12 live', '15', '25'])
  })

  it('a bus a little early stands for its ride', () => {
    expect(next([8, 20], [6])).toEqual(['6 live', '20'])
  })

  it('several live buses each stand for a ride, and the timetable goes on after them', () => {
    expect(next([5, 15, 25], [7, 16])).toEqual(['7 live', '16 live', '25'])
  })

  it('leaves out what has gone', () => {
    expect(next([-5, 4], [-3])).toEqual(['4'])
  })

  it('a train takes the ride it names, however late', () => {
    const train = {
      ...line(1, [7, 20, 40], []),
      live: [{ eta: at(31), sched: at(7), vehicle_ref: 't', lat: 0, lon: 0 }],
    }
    expect(nextArrivals(train, NOW).map((a) => a.time)).toEqual([at(31), at(40)])
  })
})
