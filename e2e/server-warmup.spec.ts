// A server that just started is still loading its stop data: the app says so, keeps checking,
// and once the server is ready the notice goes away and the waiting screens fetch again.
import { expect, test } from './fixtures.ts'

test('says the server is starting, then carries on by itself once it is ready', async ({ page, api }) => {
  let ready = false
  api.on('GET /api/status', () => ({ ready }))
  await page.goto('/')
  const notice = page.getByRole('status').filter({ hasText: /starting up|השרת עולה/ })
  await expect(notice).toBeVisible()
  const nearBefore = api.callsTo('/api/stops/near').length
  ready = true
  await expect(notice).toBeHidden({ timeout: 10_000 })
  await expect.poll(() => api.callsTo('/api/stops/near').length).toBeGreaterThan(nearBefore)
  // Ready: no more status checks.
  const checks = api.callsTo('/api/status').length
  await page.waitForTimeout(3500)
  expect(api.callsTo('/api/status').length).toBe(checks)
})
