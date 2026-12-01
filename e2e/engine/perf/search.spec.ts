// Home and search: nearby stops, and each part of a search (stops, places, lines) shows as soon as its own
// source answers, whichever other source is slow.
import type { Page } from '@playwright/test'
import { openTrip } from '../../trip.ts'
import { replayOnly, slow, test, type Stopwatch } from './perf.ts'

const RECORDING_NAME = 'perf-search'
const PLACE = 'דיזנגוף'
/** A line number that is also the start of stop codes in Tel Aviv (Dizengoff Center is 25609): both parts answer. */
const LINE = '25'

const nearby = (page: Page) => page.locator('#sheet a[href^="/stop/"]')
/** A results section by its exact title (a line's name can contain "תחנות" too). */
const section = (page: Page, title: string) =>
  page
    .getByRole('listbox')
    .getByRole('group')
    .filter({ has: page.getByText(title, { exact: true }) })
    .getByRole('option')

async function searchDestination(page: Page, sw: Stopwatch) {
  await openTrip(page)
  await page.getByRole('button', { name: /^יעד:/ }).click()
  sw.restart()
  await page.getByRole('searchbox').fill(PLACE)
}

async function searchLine(page: Page, sw: Stopwatch) {
  await page.getByRole('button', { name: 'חיפוש קו או תחנה' }).click()
  sw.restart()
  await page.getByRole('searchbox').fill(LINE)
}

test('baseline: every part soon, every source answering at once (records)', async ({ page, outside, stopwatch }) => {
  test.setTimeout(240_000)
  await outside(RECORDING_NAME)
  await page.goto('/')
  await stopwatch.shows('home: nearby stops', nearby(page))
  await searchDestination(page, stopwatch)
  // Parts of one screen are timed side by side: each its own time, not the time of the slower one before it.
  await Promise.all([
    stopwatch.shows('destination search: stops (after typing)', section(page, 'תחנות')),
    stopwatch.shows('destination search: places (after typing)', section(page, 'מקומות וכתובות')),
  ])
  await page.goto('/')
  await searchLine(page, stopwatch)
  await Promise.all([
    stopwatch.shows('line search: lines (after typing)', section(page, 'קווים')),
    stopwatch.shows('line search: stops (after typing)', section(page, 'תחנות')),
  ])
})

test('destination search: slow address search leaves the stops on time', async ({ page, outside, stopwatch }) => {
  replayOnly()
  await outside(RECORDING_NAME, { delay: slow('places') })
  await page.goto('/')
  await searchDestination(page, stopwatch)
  await stopwatch.shows('destination search: stops (after typing)', section(page, 'תחנות'))
})

test('line search: slow line search (Stride) leaves the stops on time', async ({ page, outside, stopwatch }) => {
  replayOnly()
  await outside(RECORDING_NAME, { delay: slow('stride-routes') })
  await page.goto('/')
  await searchLine(page, stopwatch)
  await stopwatch.shows('line search: stops (after typing)', section(page, 'תחנות'))
})
