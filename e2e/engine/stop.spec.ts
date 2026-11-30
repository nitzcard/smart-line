// The real Engine answers a stop from recorded Stride data: its name, and the lines that call there.
import { DIZENGOFF_CENTER_STOP, expect, test, TIMEOUT, WAIT } from './fixtures.ts'

test('a stop shows its name and the lines that call there next', async ({ page, outside }) => {
  test.setTimeout(TIMEOUT)
  await outside('stop')
  await page.goto(`/stop/${DIZENGOFF_CENTER_STOP}`)

  await expect(page.getByRole('heading', { name: /דיזנגוף סנטר/ })).toBeVisible({ timeout: WAIT })
  await expect(page.getByText(`תל אביב יפו`).first()).toBeVisible()
  const lines = page.locator('#sheet a[href^="/line"]')
  await expect(lines.first()).toBeVisible({ timeout: WAIT })
  expect(await lines.count()).toBeGreaterThan(0)
})
