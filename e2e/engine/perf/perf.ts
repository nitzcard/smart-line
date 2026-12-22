// Performance specs: how soon each part of a screen shows after its own sources answer, and that no part waits
// for a source it doesn't need. They run the real Engine and UI on recorded answers (see ../fixtures.ts), with
// chosen sources held back as a slow Stride, curlbus or address search would be:
//   npm run e2e:perf        replayed, with budgets: a part that waits for someone else's slow source fails
//   npm run e2e:perf:live   against the real sources: no budgets, the timings are only reported
// Each test prints and attaches a table of parts and milliseconds.
import type { Locator, TestInfo } from '@playwright/test'
import { expect, LIVE, outsideIdle, RECORDING, test as base } from '../fixtures.ts'

/** Where an outside request goes, as fine as the scenarios need. */
type Source =
  | 'stride-stop-times' // a stop's departures (gtfs_ride_stops by stop)
  | 'stride-ride-stops' // one ride's stops (gtfs_ride_stops by ride)
  | 'stride-gps' // bus GPS positions (siri_vehicle_locations)
  | 'stride-departure' // one ride's GPS, for when it left (siri_vehicle_locations of one start time)
  | 'stride-routes' // lines (gtfs_routes)
  | 'stride-rides' // rides (gtfs_rides)
  | 'curlbus' // live arrivals (our Edge)
  | 'rail' // trains' platforms and delays, Israel Railways (our Edge)
  | 'places' // address search (our Edge)
  | 'files' // our /data/ files

function sourceOf(url: string): Source | null {
  const u = new URL(url)
  if (u.hostname.startsWith('open-bus-stride-api')) {
    if (u.pathname.startsWith('/gtfs_ride_stops')) {
      return u.searchParams.has('gtfs_ride_ids') ? 'stride-ride-stops' : 'stride-stop-times'
    }
    if (u.pathname.startsWith('/siri_vehicle_locations')) {
      const start = u.searchParams.get('siri_rides__scheduled_start_time_from')
      return start && start === u.searchParams.get('siri_rides__scheduled_start_time_to')
        ? 'stride-departure'
        : 'stride-gps'
    }
    if (u.pathname.startsWith('/gtfs_routes')) return 'stride-routes'
    if (u.pathname.startsWith('/gtfs_rides')) return 'stride-rides'
    return null
  }
  if (u.pathname.startsWith('/api/curlbus/')) return 'curlbus'
  if (u.pathname.startsWith('/api/rail')) return 'rail'
  if (u.pathname.startsWith('/api/geocode')) return 'places'
  if (u.pathname.startsWith('/data/')) return 'files'
  return null
}

/** All of Stride: the timetable comes from our files, so no screen's first answer waits for any of it. */
export const STRIDE: Source[] = [
  'stride-stop-times',
  'stride-ride-stops',
  'stride-gps',
  'stride-departure',
  'stride-routes',
  'stride-rides',
]

/** How long a slow source takes in a scenario: Stride often takes this long, and worse. */
const SLOW_MS = 8000
/**
 * How soon a part must show once its own sources have answered (at once, when replayed): the app's start, the
 * Engine's Worker and the country's stops file included. Well under SLOW_MS, so waiting for a slow source fails.
 */
export const SOON_MS = 3000

/** Holds back every answer from these sources by SLOW_MS. */
export const slow =
  (...sources: Source[]) =>
  (url: string) =>
    sources.includes(sourceOf(url)!) ? SLOW_MS : 0

interface Row {
  part: string
  ms: number
  budget: number | null
}

/** Times parts of the screen from a start mark, against a budget each (enforced on replays only). */
export class Stopwatch {
  private t0 = performance.now()
  readonly rows: Row[] = []

  /** Starts timing again, e.g. at a tap. */
  restart() {
    this.t0 = performance.now()
  }

  private record(part: string, budget: number | null) {
    const ms = Math.round(performance.now() - this.t0)
    const enforced = !LIVE && !RECORDING // real sources take what they take: only reported
    this.rows.push({ part, ms, budget: enforced ? budget : null })
    // soft: every part of the scenario is still measured and reported
    if (budget != null && enforced)
      expect.soft(ms, `${part}: shown after ${ms} ms, budget ${budget} ms`).toBeLessThanOrEqual(budget)
  }

  /** Waits for `locator` to show and records how long that took. */
  async shows(part: string, locator: Locator, budget: number | null = SOON_MS) {
    await expect(locator.first()).toBeVisible({ timeout: LIVE || RECORDING ? 120_000 : SLOW_MS * 3 })
    this.record(part, budget)
  }

  /** Waits for `locator` to go away (a "loading" line) and records how long that took. */
  async gone(part: string, locator: Locator, budget: number | null = SOON_MS) {
    await expect(locator).toHaveCount(0, { timeout: LIVE || RECORDING ? 120_000 : SLOW_MS * 3 })
    this.record(part, budget)
  }

  report(info: TestInfo) {
    if (!this.rows.length) return // skipped
    const mode = LIVE ? 'live sources' : RECORDING ? 'recording' : 'replayed'
    const lines = this.rows.map(
      (r) =>
        `  ${r.part.padEnd(44)} ${String(r.ms).padStart(6)} ms${r.budget == null ? '' : `   (budget ${r.budget})`}`,
    )
    const text = `[perf] ${info.title} (${mode})\n${lines.join('\n')}`
    process.stdout.write(`${text}\n`) // the timings are the output
    return info.attach('timings', {
      body: JSON.stringify({ mode, rows: this.rows }, null, 2),
      contentType: 'application/json',
    })
  }
}

export const test = base.extend<{ stopwatch: Stopwatch }>({
  // Playwright reads a fixture's dependencies from its first argument: this one has none.
  // eslint-disable-next-line no-empty-pattern
  stopwatch: async ({}, provide, info) => {
    const sw = new Stopwatch()
    await provide(sw)
    await sw.report(info)
  },
})

/**
 * Scenarios that slow a source down replay a recording: against the real sources (live, recording) only the
 * baseline of each screen runs, and it is the one that records.
 */
export const replayOnly = () => test.skip(LIVE || RECORDING, 'slowing a source down needs the recorded answers')

export { expect, outsideIdle }
