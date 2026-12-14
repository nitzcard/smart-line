// Home: the starred lines show under their nearest stop as soon as their own source answers (our files: the
// line's stops), and so do the next ride's lines to the usual destination (our files: the plan), whichever other
// source is slow. The next ride's live times come with curlbus alone: a slow Stride doesn't hold them.
// `npm run e2e:perf` (replayed, with budgets), `npm run e2e:perf:live` (real).
import type { Page } from '@playwright/test'
import { DIZENGOFF_CENTER, TEL_AVIV_UNIVERSITY } from '../fixtures.ts'
import { expect, outsideIdle, replayOnly, slow, STRIDE, test } from './perf.ts'

const RECORDING_NAME = 'perf-home'

/** Dan's line 5 toward Holon (one direction: its own line_ref), as the star saves it. */
const FAVORITE = { ref: 2259, op: 5, mode: 'bus', name: '5', to: 'חולון', agency: 'דן' }

/** Where the user usually goes: the next ride card offers its lines. */
const USUAL = { ...TEL_AVIV_UNIVERSITY, label: 'אוניברסיטת תל אביב', count: 5, last: 0 }

/** The starred lines' rows (not those of the stops nearest you, which are sections too). */
const favorites = (page: Page) => page.locator('#sheet section[aria-label]:not([data-nearby]) a[href^="/line"]')
const nextRide = (page: Page) => page.locator('#sheet section[aria-labelledby="next-ride"] a[href^="/line"]')
/** A next ride row with its live time (the live dot's "… live" line). */
const nextRideLive = (page: Page) => nextRide(page).filter({ hasText: 'בזמן אמת' })

/** At Dizengoff Center, with line 5 starred and Tel Aviv University a frequent destination. */
async function openHome(page: Page) {
  await page.context().setGeolocation({ latitude: DIZENGOFF_CENTER.lat, longitude: DIZENGOFF_CENTER.lon })
  await page.addInitScript(
    ({ line, usual }) => {
      localStorage.setItem('future-bus:favorite-lines', JSON.stringify([line]))
      localStorage.setItem('future-bus:destinations', JSON.stringify([usual]))
    },
    { line: FAVORITE, usual: USUAL },
  )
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
  await stopwatch.shows('home: next ride lines', nextRide(page))
  await stopwatch.shows('home: next ride live times', nextRideLive(page))
  await outsideIdle(page) // recording: keep the map's requests too
})

test('home: a slow Stride leaves the starred lines on time', async ({ page, outside, stopwatch }) => {
  replayOnly()
  await outside(RECORDING_NAME, {
    delay: slow(...STRIDE),
  })
  await openHome(page)
  await stopwatch.shows('home: starred lines by their stop', favorites(page))
  await stopwatch.shows('home: next ride lines', nextRide(page))
  await stopwatch.shows('home: next ride live times', nextRideLive(page))
})

test('home: slow address search (places) leaves the starred lines on time', async ({ page, outside, stopwatch }) => {
  replayOnly()
  await outside(RECORDING_NAME, { delay: slow('places') })
  await openHome(page)
  await stopwatch.shows('home: starred lines by their stop', favorites(page))
  await stopwatch.shows('home: next ride lines', nextRide(page))
})

test('home: slow live arrivals (curlbus) leave the starred lines on time', async ({ page, outside, stopwatch }) => {
  replayOnly()
  await outside(RECORDING_NAME, { delay: slow('curlbus') })
  await openHome(page)
  await stopwatch.shows('home: starred lines by their stop', favorites(page))
  await stopwatch.shows('home: next ride lines', nextRide(page))
})
