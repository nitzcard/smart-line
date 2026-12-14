// Search: each part of a search (stops, places, lines) shows as soon as its own
// source answers, whichever other source is slow.
import type { Page } from '@playwright/test'
import { openTrip } from '../../trip.ts'
import { replayOnly, slow, STRIDE, test, type Stopwatch } from './perf.ts'

const RECORDING_NAME = 'perf-search'
const PLACE = 'דיזנגוף'
/** A line number that is also the start of stop codes in Tel Aviv (Dizengoff Center is 25609): both parts answer. */
const LINE = '25'

/** A results section by its exact title (a line's name can contain "תחנות" too). */
const section = (page: Page, title: string) =>
  page
    .getByRole('listbox')
    .getByRole('group')
    .filter({ has: page.getByText(title, { exact: true }) })
    .getByRole('option')

/** The start search: stops and places (the destination is places only). */
async function searchStart(page: Page, sw: Stopwatch) {
  await openTrip(page)
  await page.getByRole('button', { name: /^מוצא:/ }).click()
  sw.restart()
  await page.getByRole('searchbox').fill(PLACE)
}

/** A line number typed in line search ("Line / stop"): lines and stops answer. */
async function searchLine(page: Page, sw: Stopwatch) {
  await page.getByRole('button', { name: /^חיפוש קו או תחנה/ }).click()
  sw.restart()
  await page.getByRole('searchbox').fill(LINE)
}

test('baseline: every part soon, every source answering at once (records)', async ({ page, outside, stopwatch }) => {
  test.setTimeout(240_000)
  await outside(RECORDING_NAME)
  await page.goto('/')
  await searchStart(page, stopwatch)
  // Parts of one screen are timed side by side: each its own time, not the time of the slower one before it.
  await Promise.all([
    stopwatch.shows('start search: stops (after typing)', section(page, 'תחנות')),
    stopwatch.shows('start search: places (after typing)', section(page, 'מקומות וכתובות')),
  ])
  // The browser's history entry remembers the open trip panel, so a reload would reopen it: forget it first, to start
  // the second search from a clean home.
  await page.evaluate(() => history.replaceState(null, '', '/'))
  await page.goto('/')
  await searchLine(page, stopwatch)
  await Promise.all([
    stopwatch.shows('line search: lines (after typing)', section(page, 'קווים')),
    stopwatch.shows('line search: stops (after typing)', section(page, 'תחנות')),
  ])
})

test('start search: slow address search leaves the stops on time', async ({ page, outside, stopwatch }) => {
  replayOnly()
  await outside(RECORDING_NAME, { delay: slow('places') })
  await page.goto('/')
  await searchStart(page, stopwatch)
  await stopwatch.shows('start search: stops (after typing)', section(page, 'תחנות'))
})

test('line search: a slow Stride leaves the lines and stops on time', async ({
  page,
  outside,
  stopwatch,
}) => {
  replayOnly()
  await outside(RECORDING_NAME, { delay: slow(...STRIDE) })
  await page.goto('/')
  await searchLine(page, stopwatch)
  await Promise.all([
    stopwatch.shows('line search: lines from our files (after typing)', section(page, 'קווים')),
    stopwatch.shows('line search: stops (after typing)', section(page, 'תחנות')),
  ])
})
