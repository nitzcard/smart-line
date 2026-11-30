// Live traffic is painted on the route line itself (Waze style): the page sends the drawn ride paths
// and asks again every minute while the route is on screen.
import { expect, test } from './fixtures.ts'
import { PLAN_LINK } from './places.ts'

test('asks for traffic along the drawn rides, and refreshes it', async ({ page, api }) => {
  await page.goto(PLAN_LINK)
  await expect(page.locator('[data-itin]').first()).toBeVisible()
  await expect.poll(() => api.calls('trafficPath').length).toBeGreaterThan(0)
  const { paths } = api.calls('trafficPath')[0]!
  // One path per ride of the shown route, each a real line on the map.
  expect(paths.length).toBeGreaterThan(0)
  for (const p of paths) {
    expect(p.length).toBeGreaterThanOrEqual(2)
    for (const [lon, lat] of p) {
      expect(lon).toBeGreaterThan(34)
      expect(lat).toBeGreaterThan(29)
    }
  }
  // Traffic belongs to the line on screen only: there is no map-wide traffic toggle.
  await expect(page.getByRole('button', { name: /traffic|עומסים/i })).toHaveCount(0)
  const before = api.calls('trafficPath').length
  await page.clock.runFor(61_000)
  await expect.poll(() => api.calls('trafficPath').length).toBeGreaterThan(before)
})
