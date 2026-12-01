// Home: the starred lines show under their nearest stop as soon as their own source answers (our files: the
// line's stops), whichever other source is slow.
// `npm run e2e:perf` (replayed, with budgets), `npm run e2e:perf:live` (real).
import type { Page } from '@playwright/test'
import { DIZENGOFF_CENTER } from '../fixtures.ts'
import { expect, outsideIdle, replayOnly, slow, test } from './perf.ts'

const RECORDING_NAME = 'perf-home'

/** Dan's line 5 toward Holon (one direction: its own line_ref), as the star saves it. */
const FAVORITE = { ref: 2259, op: 5, mode: 'bus', name: '5', to: 'חולון', agency: 'דן' }

const favorites = (page: Page) => page.locator('#sheet a[href^="/line"]')

/** At Dizengoff Center, with line 5 starred. */
async function openHome(page: Page) {
  await page.context().setGeolocation({ latitude: DIZENGOFF_CENTER.lat, longitude: DIZENGOFF_CENTER.lon })
  await page.addInitScript((line) => {
    localStorage.setItem('future-bus:favorite-lines', JSON.stringify([line]))
  }, FAVORITE)
  await page.goto('/')
}

test('baseline: the starred line soon, every source answering at once (records)', async ({
  page,
  outside,
  stopwatch,
}) => {
  test.setTimeout(240_000)
  await outside(RECORDING_NAME)
  await openHome(page)
  await stopwatch.shows('home: starred lines by their stop', favorites(page))
  await expect(favorites(page).first()).toHaveAttribute('href', /ref=2259/)
  await outsideIdle(page) // recording: keep the map's requests too
})

test('home: a slow Stride leaves the starred lines on time', async ({ page, outside, stopwatch }) => {
  replayOnly()
  await outside(RECORDING_NAME, {
    delay: slow(
      'stride-routes',
      'stride-rides',
      'stride-ride-stops',
      'stride-stop-times',
      'stride-gps',
      'stride-stops',
    ),
  })
  await openHome(page)
  await stopwatch.shows('home: starred lines by their stop', favorites(page))
})

test('home: slow address search (places) leaves the starred lines on time', async ({ page, outside, stopwatch }) => {
  replayOnly()
  await outside(RECORDING_NAME, { delay: slow('places') })
  await openHome(page)
  await stopwatch.shows('home: starred lines by their stop', favorites(page))
})

test('home: slow live arrivals (curlbus) leave the starred lines on time', async ({ page, outside, stopwatch }) => {
  replayOnly()
  await outside(RECORDING_NAME, { delay: slow('curlbus') })
  await openHome(page)
  await stopwatch.shows('home: starred lines by their stop', favorites(page))
})
