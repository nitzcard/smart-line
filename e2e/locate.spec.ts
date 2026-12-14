// "My location": the dot follows the device as it moves, and after the button the map follows it too, until the
// map is moved by hand. On a stop's screen the button leaves the stop for the location view (home, with the stops
// nearest you).
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { SOURCE } from './places.ts'

// A map style with no tiles: loads at once and offline, so the camera really moves.
const BARE_STYLE = {
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#1b1b1b' } }],
}

/** The location dot's centre on screen, or null when it isn't in the map's free area. */
const dotInView = (page: Page) =>
  page.evaluate(() => {
    const box = document.querySelector('[data-me]')?.getBoundingClientRect()
    const bottom = document.getElementById('sheet')!.getBoundingClientRect().top
    if (!box || !box.width) return false
    return box.top >= 0 && box.bottom <= bottom && box.left >= 0 && box.right <= window.innerWidth
  })

const locateButton = (page: Page) => page.getByRole('button', { name: 'המיקום שלי', exact: true }).first()

test('after "my location", the map follows the device as it moves', async ({ page, context }) => {
  await page.route('https://tiles.openfreemap.org/styles/**', (r) => r.fulfill({ json: BARE_STYLE }))
  await page.goto('/')
  await locateButton(page).click()
  await expect.poll(() => dotInView(page), { timeout: 5000 }).toBe(true)
  // 3 km north: far out of a street-level view, unless the map came along.
  await context.setGeolocation({ latitude: SOURCE.lat + 0.03, longitude: SOURCE.lon })
  await page.waitForTimeout(1000)
  await expect.poll(() => dotInView(page), { timeout: 5000 }).toBe(true)
})

test('on a stop screen, "my location" leaves the stop for the stops near me', async ({ page, api }) => {
  await page.goto('/stop/20700')
  await expect(page.getByRole('heading', { name: 'אבן גבירול/ארלוזורוב' })).toBeVisible()
  await locateButton(page).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByText('תחנות קרובות')).toBeVisible()
  expect(api.calls('nearStops').length).toBeGreaterThan(0)
})

// Far from the default view (central Tel Aviv) and from SOURCE: only centring on the device brings it into view.
const HAIFA = { latitude: 32.794, longitude: 34.9896 }

test('the app opens on where the device is, not on the last place it was', async ({ page, context }) => {
  await page.route('https://tiles.openfreemap.org/styles/**', (r) => r.fulfill({ json: BARE_STYLE }))
  await page.addInitScript(() => localStorage.setItem('lastMe', JSON.stringify({ lat: 32.0853, lon: 34.7818 })))
  await context.setGeolocation(HAIFA)
  await page.goto('/')
  await expect.poll(() => dotInView(page), { timeout: 5000 }).toBe(true)
})

test('a link to a stop opens on that stop, not on where the device is', async ({ page, context }) => {
  await page.route('https://tiles.openfreemap.org/styles/**', (r) => r.fulfill({ json: BARE_STYLE }))
  await context.setGeolocation(HAIFA)
  await page.goto('/stop/20700')
  await expect(page.getByRole('heading', { name: 'אבן גבירול/ארלוזורוב' })).toBeVisible()
  await page.waitForTimeout(1500)
  expect(await dotInView(page)).toBe(false)
})

test('coming back to the app centres it on where the device is now', async ({ page, context }) => {
  await page.route('https://tiles.openfreemap.org/styles/**', (r) => r.fulfill({ json: BARE_STYLE }))
  await page.goto('/')
  await expect.poll(() => dotInView(page), { timeout: 5000 }).toBe(true)
  // Away, the device moves to another city; back, the map is there too.
  const setHidden = (hidden: boolean) =>
    page.evaluate((h) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => h })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  await setHidden(true)
  await context.setGeolocation(HAIFA)
  await setHidden(false)
  await expect.poll(() => dotInView(page), { timeout: 5000 }).toBe(true)
})
