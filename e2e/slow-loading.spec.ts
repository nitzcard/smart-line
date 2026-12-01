// A screen whose answer takes more than 5 seconds says, in the sheet, what it's still loading and for how long.
import { expect, test } from './fixtures.ts'

const STOP = { id: 1, code: 25609, name: 'אבן גבירול/ארלוזורוב', city: 'תל אביב', lat: 32.08, lon: 34.78 }

test('a slow stop says it is still loading its lines, then goes away with the answer', async ({ page, api }) => {
  test.setTimeout(30_000)
  let answer!: () => void
  const answered = new Promise<void>((r) => (answer = r))
  api.on('stop', async () => {
    await answered
    return { stop: STOP, lines: [], live_available: false }
  })
  await page.goto('/stop/25609')
  // In the sheet, over what is loading: the map stays clear.
  const notice = page.locator('#sheet').getByRole('status').filter({ hasText: 'עדיין טוען' })
  await page.waitForTimeout(3000)
  await expect(notice, 'not before 5 seconds').toHaveCount(0)
  await expect(notice).toContainText('עדיין טוען את הקווים בתחנה', { timeout: 5000 })
  await expect(notice).toContainText(/\d+ שנ׳/)
  answer()
  await expect(notice).toHaveCount(0)
})

test('a quick answer never shows the notice', async ({ page, api }) => {
  api.on('stop', () => ({ stop: STOP, lines: [], live_available: false }))
  await page.goto('/stop/25609')
  await expect(page.getByRole('heading', { name: STOP.name })).toBeVisible()
  await page.waitForTimeout(6000)
  await expect(page.getByText('עדיין טוען')).toHaveCount(0)
})
