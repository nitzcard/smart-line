// A stop, a line opened from it and a timetable on that line: each part shows as soon as its own source answers,
// whichever other source is slow. `npm run e2e:perf` (replayed, with budgets), `npm run e2e:perf:live` (real).
import type { Page } from '@playwright/test'
import { DIZENGOFF_CENTER_STOP } from '../fixtures.ts'
import { expect, outsideIdle, replayOnly, slow, test, type Stopwatch } from './perf.ts'

const RECORDING_NAME = 'perf-stop'

const stopName = (page: Page) => page.getByRole('heading', { name: /דיזנגוף סנטר/ })
const lines = (page: Page) => page.locator('#sheet a[href^="/line"]')
const lineStops = (page: Page) => page.locator('#sheet').getByRole('listitem').getByRole('button')
const locating = (page: Page) => page.getByText('מאתר את הרכבים של הקו…')
const timetable = (page: Page) => page.getByRole('group', { name: /לוח זמנים בתחנה/ }).locator('li, p')

/** The stop screen, then its first line, once everything the stop screen asked for has come. */
async function openLine(page: Page, sw: Stopwatch) {
  await outsideIdle(page)
  sw.restart()
  await lines(page).first().click()
  await expect(page).toHaveURL(/\/line\?/)
}

/** The line's third stop: not the one it was opened from, so its live arrivals aren't asked for yet. */
async function openTimetable(page: Page, sw: Stopwatch) {
  await outsideIdle(page)
  sw.restart()
  await lineStops(page).nth(2).click()
}

test('baseline: every part soon, every source answering at once (records)', async ({ page, outside, stopwatch }) => {
  test.setTimeout(240_000)
  await outside(RECORDING_NAME)
  await page.goto(`/stop/${DIZENGOFF_CENTER_STOP}`)
  // Parts of one screen are timed side by side: each its own time, not the time of the slower one before it.
  await Promise.all([stopwatch.shows('stop: name', stopName(page)), stopwatch.shows('stop: lines', lines(page))])
  await openLine(page, stopwatch)
  await Promise.all([
    stopwatch.shows('line: stop list (after the tap)', lineStops(page)),
    stopwatch.gone('line: vehicles (after the tap)', locating(page)),
  ])
  await openTimetable(page, stopwatch)
  await stopwatch.shows('timetable: times (after the tap)', timetable(page))
  await outsideIdle(page) // recording: keep its live arrivals too
})

test('stop: a slow timetable (Stride) leaves the name and live lines on time', async ({ page, outside, stopwatch }) => {
  replayOnly()
  await outside(RECORDING_NAME, { delay: slow('stride-stop-times') })
  await page.goto(`/stop/${DIZENGOFF_CENTER_STOP}`)
  await stopwatch.shows('stop: name', stopName(page))
  await stopwatch.shows('stop: lines from live arrivals', lines(page))
})

test('stop: slow live arrivals (curlbus) leave the timetable lines on time', async ({ page, outside, stopwatch }) => {
  replayOnly()
  await outside(RECORDING_NAME, { delay: slow('curlbus') })
  await page.goto(`/stop/${DIZENGOFF_CENTER_STOP}`)
  await stopwatch.shows('stop: name', stopName(page))
  await stopwatch.shows('stop: lines from the timetable', lines(page))
})

test('line: slow bus GPS (Stride) leaves the stop list on time', async ({ page, outside, stopwatch }) => {
  replayOnly()
  await outside(RECORDING_NAME, { delay: slow('stride-gps') })
  await page.goto(`/stop/${DIZENGOFF_CENTER_STOP}`)
  await openLine(page, stopwatch)
  await stopwatch.shows('line: stop list (after the tap)', lineStops(page))
})

test("line: a slow ride's stops (Stride) leave the line's stops from our files on time", async ({
  page,
  outside,
  stopwatch,
}) => {
  replayOnly()
  await outside(RECORDING_NAME, { delay: slow('stride-ride-stops') })
  await page.goto(`/stop/${DIZENGOFF_CENTER_STOP}`)
  await openLine(page, stopwatch)
  await stopwatch.shows('line: stop list from our files (after the tap)', lineStops(page))
})

test("line: a slow ride's stops (Stride) leave the vehicles on time", async ({ page, outside, stopwatch }) => {
  replayOnly()
  await outside(RECORDING_NAME, { delay: slow('stride-ride-stops') })
  await page.goto(`/stop/${DIZENGOFF_CENTER_STOP}`)
  await openLine(page, stopwatch)
  await stopwatch.gone('line: vehicles (after the tap)', locating(page))
})

test('timetable: slow live arrivals (curlbus) leave the times on time', async ({ page, outside, stopwatch }) => {
  replayOnly()
  await outside(RECORDING_NAME, { delay: slow('curlbus') })
  await page.goto(`/stop/${DIZENGOFF_CENTER_STOP}`)
  await expect(lines(page).first()).toBeVisible()
  await openLine(page, stopwatch)
  await expect(lineStops(page).first()).toBeVisible()
  await openTimetable(page, stopwatch)
  await stopwatch.shows('timetable: times (after the tap)', timetable(page))
})
