// A server that just started is still loading its stop data: a modal over the app says so, keeps checking,
// and once the server is ready the notice goes away and the waiting screens fetch again.
import { expect, test } from './fixtures.ts'

test('says the server is starting, then carries on by itself once it is ready', async ({ page, api }) => {
  let ready = false
  api.on('GET /api/status', () => ({ ready }))
  await page.goto('/')
  const notice = page.getByRole('dialog', { name: /server is starting|השרת עולה/ })
  await expect(notice).toBeVisible()
  // Says why it's waiting: a first start downloads the data from the Ministry of Transport.
  await expect(notice).toContainText(/Ministry of Transport|משרד התחבורה/)
  // Modal: the app behind it can't be used, and Escape doesn't dismiss it.
  const button = page.getByRole('button', { name: /^(Send feedback|שליחת משוב)$/ })
  const box = (await button.boundingBox())!
  const hit = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x!, y!)?.closest('button') ?? null,
    [box.x + box.width / 2, box.y + box.height / 2],
  )
  expect(hit).toBeNull() // the backdrop is what a tap there hits
  await page.keyboard.press('Escape')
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
