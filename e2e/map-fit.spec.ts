// Planning a trip frames the whole route on the map, in the part of it that the sheet (and on desktop the search card) leave free.
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { openTrip } from './trip.ts'

// A map style with no tiles: loads at once and offline, so the camera really flies (the offline suite never loads the real style).
const BARE_STYLE = {
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#1b1b1b' } }],
}

/** Whether the element's box lies inside the map area that is not covered by the search card or the sheet. */
async function inFreeMapArea(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const pin = document.querySelector(sel)?.getBoundingClientRect()
    const top = document.getElementById('search')?.getBoundingClientRect().bottom ?? 0
    const bottom = document.getElementById('sheet')!.getBoundingClientRect().top
    if (!pin || !pin.width) return false
    return pin.top >= top && pin.bottom <= bottom && pin.left >= 0 && pin.right <= window.innerWidth
  }, selector)
}

test('planning from home frames the route after the map already moved to my location', async ({ page }) => {
  await page.route('https://tiles.openfreemap.org/styles/**', (r) => r.fulfill({ json: BARE_STYLE }))
  await page.goto('/')
  // Opening the app moves the map to my location, which leaves the map carrying the sheet's padding.
  await expect(page.getByRole('button', { name: /^תכנון נסיעה:/ })).toBeVisible()
  await page.waitForTimeout(900)
  await openTrip(page)
  await page.getByRole('button', { name: /^יעד:/ }).click()
  await page.getByRole('searchbox').fill('מנחם בגין 144')
  await page.getByRole('listbox').getByRole('option').first().click()
  await expect(page.locator('[data-itin]')).toHaveCount(7)
  // The camera flies for 650 ms; the destination, 7 km away, must end up in view.
  await expect.poll(() => inFreeMapArea(page, '[class*="pinTo"]'), { timeout: 5000 }).toBe(true)
})
