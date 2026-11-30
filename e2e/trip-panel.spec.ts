// The trip on phones: one bar at the top of the bottom sheet opens a panel with start, destination and time.
// There is no search button: every change plans again. Leaving the screen closes the panel and the search.
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { PLAN_LINK } from './places.ts'
import { openTrip } from './trip.ts'

const STOP = { id: 1, code: 25609, name: 'אבן גבירול/ארלוזורוב', city: 'תל אביב', lat: 32.08, lon: 34.78 }
const panel = (page: Page) => page.getByRole('dialog', { name: 'תכנון נסיעה' })

test('the map has the screen: no search card on top, one trip bar in the sheet', async ({ page }) => {
  await page.goto('/')
  const bar = page.getByRole('button', { name: /^תכנון נסיעה:/ })
  await expect(bar).toHaveText('לאן נוסעים?')
  // the bar is inside the bottom sheet, and nothing covers the top of the map
  await expect(page.locator('#sheet').getByRole('button', { name: /^תכנון נסיעה:/ })).toBeVisible()
  await expect(page.locator('#search')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^יעד:/ })).toHaveCount(0)
  await bar.click()
  await expect(panel(page)).toBeVisible()
  await expect(panel(page).getByRole('button', { name: /^יעד:/ })).toBeVisible()
})

test('no search button: a new time plans again, and the panel stays open to go on editing', async ({ page, api }) => {
  await page.goto(PLAN_LINK)
  await expect(page.locator('[data-itin]').first()).toBeVisible()
  expect(api.callsTo('/api/plan')).toHaveLength(1)
  await openTrip(page)
  await expect(page.getByRole('button', { name: 'מצאו מסלול' })).toHaveCount(0)

  await page.getByRole('group', { name: 'מתי יוצאים' }).getByRole('button', { name: 'מאוחר יותר' }).click()
  await expect.poll(() => api.callsTo('/api/plan').length).toBe(2)
  // typing a time asks once, after the last digit, not once per digit
  const time = page.getByRole('group', { name: 'שעת יציאה' }).getByRole('spinbutton')
  await time.first().click()
  await page.keyboard.type('0915')
  await expect.poll(() => api.callsTo('/api/plan').length).toBe(3)
  await page.waitForTimeout(1000)
  expect(api.callsTo('/api/plan')).toHaveLength(3)
  expect(api.callsTo('/api/plan')[2]!.query.get('time')).toBe('2026-11-26T07:15:00.000Z')
  await expect(panel(page)).toBeVisible()
  // the bar sums up the trip, time included
  await page.getByRole('button', { name: 'חזרה' }).first().click()
  await expect(panel(page)).toBeHidden()
  await expect(page.getByRole('button', { name: /^תכנון נסיעה:/ })).toContainText('09:15')
})

test('choosing a destination plans the trip and closes the panel on the routes', async ({ page, api }) => {
  await page.goto('/')
  await openTrip(page)
  await page.getByRole('button', { name: /^יעד:/ }).click()
  await page.getByRole('searchbox').fill('מנחם בגין 144')
  await page.getByRole('listbox').getByRole('option').first().click()
  await expect(page.locator('[data-itin]')).toHaveCount(7)
  await expect(panel(page)).toBeHidden()
  expect(api.callsTo('/api/plan')).toHaveLength(1)
})

test('Escape closes the search list first, then the panel', async ({ page }) => {
  await page.goto('/')
  await openTrip(page)
  await page.getByRole('button', { name: /^יעד:/ }).click()
  await expect(page.getByRole('searchbox')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('searchbox')).toBeHidden()
  await expect(panel(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel(page)).toBeHidden()
  await expect(page).toHaveURL(/\/$/)
})

test('going back from a stop also closes the start/destination search', async ({ page, api }) => {
  api.on('GET /api/stop', () => ({ stop: STOP, lines: [], live_available: false }))
  await page.goto('/')
  await page.goto('/stop/25609')
  await expect(page.getByRole('heading', { name: STOP.name })).toBeVisible()
  await openTrip(page)
  await page.getByRole('button', { name: /^מוצא:/ }).click()
  await expect(page.getByRole('searchbox')).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('searchbox')).toHaveCount(0)
  await expect(panel(page)).toHaveCount(0)
})

test('the stop screen has no "start here" / "go here" buttons', async ({ page, api }) => {
  api.on('GET /api/stop', () => ({ stop: STOP, lines: [], live_available: false }))
  await page.goto('/stop/25609')
  await expect(page.getByRole('heading', { name: STOP.name })).toBeVisible()
  await expect(page.getByRole('button', { name: /יציאה מכאן|יעד לכאן/ })).toHaveCount(0)
})

test('the sheet folds down to its grip and the trip bar, leaving the map', async ({ page }) => {
  await page.goto('/')
  const grip = page.getByRole('button', { name: 'שינוי גובה החלונית' })
  const sheet = page.locator('#sheet')
  // half → full → folded
  await grip.click()
  await grip.click()
  await expect.poll(() => sheet.evaluate((el) => el.getBoundingClientRect().height)).toBeLessThan(90)
  await expect(page.getByRole('button', { name: /^תכנון נסיעה:/ })).toBeInViewport({ ratio: 1 })
})
