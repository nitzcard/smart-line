// A sideways trackpad swipe over the side panel goes back one screen in the panel, not back a browser page.
import { expect, test } from './fixtures.ts'

test.use({ isMobile: false, hasTouch: false, viewport: { width: 1280, height: 800 } })

const STOP = { id: 1, code: 25609, name: 'אבן גבירול/ארלוזורוב', city: 'תל אביב', lat: 32.08, lon: 34.78 }

test('swiping right over the panel presses its Back, once per swipe', async ({ page, api }) => {
  api.on('stop', () => ({ stop: STOP, lines: [], live_available: false }))
  await page.goto('/line?ref=1&op=2&mode=bus&name=24&to=x&stop=25609')
  await expect(page.getByRole('link', { name: 'חזרה' })).toBeVisible()
  const box = (await page.locator('#sheet').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  // one swipe with a long momentum tail: line → stop, and no further
  for (let i = 0; i < 12; i++) await page.mouse.wheel(-30, 0)
  await expect(page).toHaveURL(/\/stop\/25609$/)
  await page.waitForTimeout(400) // the swipe ends
  for (let i = 0; i < 12; i++) await page.mouse.wheel(-30, 0)
  await expect(page).toHaveURL(/\/$/)
})

test('the browser’s own swipe is off on screens with a Back, and on at home', async ({ page, api }) => {
  api.on('stop', () => ({ stop: STOP, lines: [], live_available: false }))
  const overscroll = () => page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorX)
  await page.goto('/stop/25609')
  await expect(page.getByRole('link', { name: 'חזרה' })).toBeVisible()
  expect(await overscroll()).toBe('none')
  const box = (await page.locator('#sheet').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  // a real swipe starts with a little vertical drift
  await page.mouse.wheel(-2, 3)
  for (let i = 0; i < 12; i++) await page.mouse.wheel(-30, 2)
  await expect(page).toHaveURL(/\/$/)
  expect(await overscroll()).toBe('auto')
})

test('a sideways swipe over the search results closes them', async ({ page, api }) => {
  api.on('search', () => ({ lines: [], stops: [], places: [] }))
  await page.goto('/')
  await page.getByRole('button', { name: /^יעד:/ }).click()
  const search = page.getByRole('searchbox')
  await expect(search).toBeVisible()
  const box = (await page.getByRole('dialog').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  for (let i = 0; i < 12; i++) await page.mouse.wheel(-30, 0)
  await expect(search).toBeHidden()
})
