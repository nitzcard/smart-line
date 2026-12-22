// A train station: the timetable shows whatever Israel Railways (platforms, delays) does, and they show when it answers.
// `npm run e2e:perf` (replayed, with budgets), `npm run e2e:perf:live` (real). Recording and live need RAIL_API_KEY.
import type { Page } from '@playwright/test'
import { expect, outsideIdle, replayOnly, slow, STRIDE, test } from './perf.ts'

const RECORDING_NAME = 'perf-station'
/** Ben Gurion Airport: trains all night. */
const STATION = 17090

const trains = (page: Page) => page.locator('#sheet a[href^="/line"]')
const platform = (page: Page) => trains(page).getByText(/רציף \d/)

test('baseline: trains, then their platforms (records)', async ({ page, outside, stopwatch }) => {
  await outside(RECORDING_NAME)
  await page.goto(`/stop/${STATION}`)
  await Promise.all([
    stopwatch.shows('station: trains', trains(page)),
    stopwatch.shows('station: platforms', platform(page)),
  ])
  await outsideIdle(page)
})

test('a slow Israel Railways leaves the timetable on time', async ({ page, outside, stopwatch }) => {
  replayOnly()
  await outside(RECORDING_NAME, { delay: slow('rail') })
  await page.goto(`/stop/${STATION}`)
  await stopwatch.shows('station: trains', trains(page))
  await expect(platform(page)).toHaveCount(0)
})

test('slow live bus sources (curlbus, Stride) leave the platforms on time', async ({ page, outside, stopwatch }) => {
  replayOnly()
  await outside(RECORDING_NAME, { delay: slow('curlbus', ...STRIDE) })
  await page.goto(`/stop/${STATION}`)
  await stopwatch.shows('station: platforms', platform(page))
})
