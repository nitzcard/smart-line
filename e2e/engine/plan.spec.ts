// The real Engine plans a trip across Tel Aviv from recorded Stride data, and its history reaches the cards.
import { DIZENGOFF_CENTER, expect, TEL_AVIV_UNIVERSITY, test, TIMEOUT, tomorrowAt8, WAIT } from './fixtures.ts'

const ll = (p: { lat: number; lon: number }) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`

test('plans a trip and shows each route with its measured time', async ({ page, outside }) => {
  test.setTimeout(TIMEOUT)
  const now = await outside('plan')
  await page.goto(`/plan?from=${ll(DIZENGOFF_CENTER)}&to=${ll(TEL_AVIV_UNIVERSITY)}&at=${tomorrowAt8(now)}`)

  const cards = page.locator('[data-itin]')
  await expect(cards.first()).toBeVisible({ timeout: WAIT })
  // The direct routes may show first; the full plan, transfers included, takes their place.
  await expect(page.getByText('מחפש גם מסלולים עם החלפה…')).toHaveCount(0, { timeout: WAIT })
  expect(await cards.count()).toBeGreaterThan(1)
  // Each card names its lines and the time it leaves.
  await expect(cards.first().getByRole('img')).toHaveAccessibleName(/\d+/)
  await expect(cards.first()).toContainText(/\d{2}:\d{2}/)
  // Every route gets its insights (and recording waits for all of them, so the replay has them all)...
  await expect(page.locator('[data-source=loading]')).toHaveCount(0, { timeout: WAIT })
  // ...and routes with GPS history show the time their past rides really took, not the timetable's.
  await expect(page.locator('[data-itin] [data-source=usual], [data-itin] [data-source=live]')).not.toHaveCount(0)
})
