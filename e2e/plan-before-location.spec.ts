// A destination chosen before the phone's location came opens the plan screen at once: it says it is finding the
// location, and plans as soon as the location comes. With no location at all, it offers to choose a start.
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { DESTINATION, ll, SOURCE } from './places.ts'

/** Remembered as a frequent destination, so the home screen offers it. */
async function rememberDestination(page: Page) {
  await page.addInitScript((d) => {
    const saved = [{ lat: d.lat, lon: d.lon, label: d.address, count: 3, last: Date.now() }]
    localStorage.setItem('future-bus:destinations', JSON.stringify(saved))
  }, DESTINATION)
}

/** Location requests wait until the test calls `window.__fix()` (or `window.__fail()`). */
async function holdLocation(page: Page) {
  await page.addInitScript(() => {
    const geo = navigator.geolocation
    const real = geo.getCurrentPosition.bind(geo)
    const waiting: [PositionCallback, PositionErrorCallback | null | undefined][] = []
    geo.getCurrentPosition = (ok, err) => void waiting.push([ok, err])
    // The watch that keeps the dot on the device waits too.
    geo.watchPosition = (ok, err) => (waiting.push([ok, err]), 1)
    const w = window as unknown as Record<string, () => void>
    w.__fix = () => waiting.splice(0).forEach(([ok, err]) => real(ok, err))
    w.__fail = () =>
      waiting.splice(0).forEach(([, err]) => err?.({ code: 1, message: 'denied' } as GeolocationPositionError))
  })
}

const chooseDestination = (page: Page) =>
  page.getByRole('button', { name: new RegExp(`^${DESTINATION.address}`) }).click()

test('a destination opens the plan screen before the location comes, then plans from it', async ({ page, api }) => {
  await rememberDestination(page)
  await holdLocation(page)
  await page.goto('/')
  await chooseDestination(page)

  await expect(page.getByRole('heading', { name: 'מחפש מסלולים' })).toBeVisible()
  await expect(page.getByText('מאתר את המיקום שלך…').first()).toBeVisible()
  expect(api.calls('plan'), 'no plan without a start').toHaveLength(0)

  await page.evaluate(() => (window as unknown as Record<string, () => void>).__fix!())
  await expect(page.locator('[data-itin]')).toHaveCount(7)
  expect(ll(api.calls('plan')[0]!.from)).toBe(ll(SOURCE))
  await expect.poll(() => new URL(page.url()).searchParams.get('from')).toBe(ll(SOURCE))
})

test('with no location, the plan screen offers to choose a start', async ({ page, api }) => {
  await rememberDestination(page)
  await holdLocation(page)
  await page.goto('/')
  await chooseDestination(page)
  await page.evaluate(() => (window as unknown as Record<string, () => void>).__fail!())

  await expect(page.getByRole('heading', { name: 'המיקום שלך לא ידוע' })).toBeVisible()
  await page.getByRole('button', { name: 'בחירת נקודת יציאה' }).click()
  await expect(page.getByRole('searchbox')).toBeFocused()
  expect(api.calls('plan')).toHaveLength(0)
})
