// A planned trip: the route cards show without waiting for each route's history (past days' bus GPS) or the
// traffic layer, which fill in afterwards. Uses the plan spec's recording (../plan.spec.ts).
import { DIZENGOFF_CENTER, RECORDING, TEL_AVIV_UNIVERSITY, tomorrowAt8 } from '../fixtures.ts'
import { replayOnly, slow, SOON_MS, test } from './perf.ts'

const ll = (p: { lat: number; lon: number }) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`
/** Planning is real work in the Engine (dozens of timetables to search) even when every answer is at hand. */
const PLAN_MS = SOON_MS * 2

test('baseline: the routes and their measured times', async ({ page, outside, stopwatch }) => {
  test.skip(RECORDING, 'replays the plan spec’s recording: record that one (e2e/engine/plan.spec.ts)')
  test.setTimeout(240_000)
  const now = await outside('plan')
  await page.goto(`/plan?from=${ll(DIZENGOFF_CENTER)}&to=${ll(TEL_AVIV_UNIVERSITY)}&at=${tomorrowAt8(now)}`)
  await stopwatch.shows('plan: route cards', page.locator('[data-itin]'), PLAN_MS)
  await stopwatch.gone('plan: every route’s measured time', page.locator('[data-source=loading]'), PLAN_MS * 2)
})

test('slow bus GPS (Stride) leaves the route cards on time', async ({ page, outside, stopwatch }) => {
  replayOnly()
  const now = await outside('plan', { delay: slow('stride-gps') })
  await page.goto(`/plan?from=${ll(DIZENGOFF_CENTER)}&to=${ll(TEL_AVIV_UNIVERSITY)}&at=${tomorrowAt8(now)}`)
  await stopwatch.shows('plan: route cards', page.locator('[data-itin]'), PLAN_MS)
})

test("slow ride stops (Stride) leave the routes with a transfer on time: the lines' stops come from our files", async ({
  page,
  outside,
  stopwatch,
}) => {
  replayOnly()
  const now = await outside('plan', { delay: slow('stride-ride-stops') })
  await page.goto(`/plan?from=${ll(DIZENGOFF_CENTER)}&to=${ll(TEL_AVIV_UNIVERSITY)}&at=${tomorrowAt8(now)}`)
  await stopwatch.shows('plan: route cards', page.locator('[data-itin]'), PLAN_MS)
  // Until the transfers are found, the direct routes show with a note saying so.
  await stopwatch.gone('plan: routes with a transfer', page.getByText('מחפש גם מסלולים עם החלפה…'), PLAN_MS)
})
