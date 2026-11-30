import { expect, test } from './fixtures.ts'
import { SOURCE } from './places.ts'

test('home screen shows the stops near my location', { tag: '@critical' }, async ({ page, api }) => {
  await page.goto('/')
  await expect(page.getByText('תחנות קרובות')).toBeVisible()
  await expect(page.getByText('אבן גבירול/ארלוזורוב').first()).toBeVisible()
  // the location fix was used, not some default point
  const near = api.calls('nearStops')[0]!
  expect(near.lat).toBeCloseTo(SOURCE.lat, 3)
  expect(near.lon).toBeCloseTo(SOURCE.lon, 3)
})

test('an unknown address goes back to home', async ({ page }) => {
  await page.goto('/no/such/page')
  await expect(page).toHaveURL(/\/$/)
})
