// A bus tapped on a line's map: its label shows at once, and when it left as soon as Stride's GPS of its ride says.
// `npm run e2e:perf` (replayed, with budgets), `npm run e2e:perf:live` (real).
import type { Page } from '@playwright/test'
import { expect, outsideIdle, replayOnly, slow, test, type Stopwatch } from './perf.ts'

const RECORDING_NAME = 'perf-bus-label'
/** A busy Tel Aviv line: buses on it all day and evening. */
const LINE = '/line?ref=9808&op=5&mode=bus&name=9808&to=x'

const label = (page: Page) => page.locator('.maplibregl-popup')
const planned = (page: Page) => label(page).locator('dt:text-is("תוכנן") + dd')
const left = (page: Page) => label(page).locator('dt:text-is("יצא") + dd', { hasText: /\d/ })

/** The line's screen with its buses, and a tap on one that is well on its way (the first drawn may still stand). */
async function tapBus(page: Page, sw: Stopwatch) {
  await page.goto(LINE)
  const bus = page.locator('.maplibregl-marker').filter({ hasText: '9808' }).first()
  await expect(bus).toBeVisible({ timeout: 60_000 })
  await outsideIdle(page)
  sw.restart()
  await bus.dispatchEvent('click')
}

test('baseline: the label, then when the bus left (records)', async ({ page, outside, stopwatch }) => {
  test.setTimeout(150_000)
  await outside(RECORDING_NAME)
  await tapBus(page, stopwatch)
  await Promise.all([stopwatch.shows('bus: label', planned(page)), stopwatch.shows('bus: left at', left(page))])
  await outsideIdle(page)
})

test('a slow departure leaves the rest of the label on time', async ({ page, outside, stopwatch }) => {
  replayOnly()
  await outside(RECORDING_NAME, { delay: slow('stride-departure') })
  await tapBus(page, stopwatch)
  await stopwatch.shows('bus: label', planned(page))
  await expect(left(page)).toHaveCount(0)
})
