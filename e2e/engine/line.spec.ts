// The real Engine answers a line from recorded Stride data: its stops in order, from the stop it was opened at.
import { DIZENGOFF_CENTER_STOP, expect, test, TIMEOUT, WAIT } from './fixtures.ts'

test('a line opened from a stop lists its stops, that stop among them', async ({ page, outside }) => {
  test.setTimeout(TIMEOUT)
  await outside('line')
  await page.goto(`/stop/${DIZENGOFF_CENTER_STOP}`)
  const firstLine = page.locator('#sheet a[href^="/line"]').first()
  await expect(firstLine).toBeVisible({ timeout: WAIT })
  await firstLine.click()

  await expect(page).toHaveURL(/\/line\?/)
  const stops = page.locator('#sheet').getByRole('listitem').getByRole('button')
  await expect(stops.first()).toBeVisible({ timeout: WAIT })
  expect(await stops.count()).toBeGreaterThan(5)
  await expect(stops.filter({ hasText: 'דיזנגוף סנטר' }).first()).toBeVisible()
})
