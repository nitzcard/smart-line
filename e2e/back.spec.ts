// One Back (lib/back.ts), the browser's own: each step is a history entry. The phone's back button closes what is
// open over the screen first (search list, trip panel, the own-route builder, compare mode; not a sheet pulled up
// to full), undoes trip changes, then goes to the screen before; on the first screen it warns before leaving. The
// arrow in the title row goes to the screen before, so the two never disagree.
import type { Page } from '@playwright/test'
import type { StopLine } from '../shared/types.ts'
import { expect, test } from './fixtures.ts'
import { PLAN_LINK } from './places.ts'
import type { MockApi } from './mock-api.ts'
import { openTrip } from './trip.ts'

const STOP = { id: 1, code: 25609, name: 'אבן גבירול/ארלוזורוב', city: 'תל אביב', lat: 32.08, lon: 34.78 }
const LINE: StopLine = {
  line_ref: 987,
  operator_ref: 15,
  mode: 'bus',
  short_name: '68',
  long_name: 'א<->יפו',
  route_type: 3,
  headsign: 'יפו',
  agency: 'דן',
  gtfs_route_id: 1,
  live: [],
  scheduled: [],
  next: null,
  sample_ride_id: null,
}
const panel = (page: Page) => page.getByRole('dialog', { name: 'תכנון נסיעה' })
const snap = (page: Page) => page.evaluate(() => (document.body.classList.contains('sheet-full') ? 'full' : 'not full'))
const grip = (page: Page) => page.getByRole('button', { name: 'שינוי גובה החלונית' })
const back = (page: Page) => page.getByRole('link', { name: 'חזרה' })

/** Home, then a stop, then one of its lines, all inside the app. */
async function homeStopLine(page: Page, api: MockApi) {
  api.on('stop', () => ({ stop: STOP, lines: [LINE], live_available: false }))
  await page.goto('/')
  await page.goto(`/stop/${STOP.code}`)
  await expect(page.getByRole('heading', { name: STOP.name })).toBeVisible()
  await page.locator('#sheet').getByRole('link', { name: /68/ }).first().click()
  await expect(page).toHaveURL(/\/line\?/)
}

test('a sheet pulled up to full leaves no extra step: one Back leaves the screen, and comes back full', async ({
  page,
  api,
}) => {
  await homeStopLine(page, api)
  await grip(page).click() // half → full (as scrolling a long stop list does on the way)
  await expect.poll(() => snap(page)).toBe('full')
  await page.goBack()
  await expect(page).toHaveURL(/\/stop\/25609$/)
  await page.goForward()
  await expect(page).toHaveURL(/\/line\?/)
  await expect.poll(() => snap(page)).toBe('full')
})

test('a sheet folded by hand leaves no extra step for Back', async ({ page, api }) => {
  await homeStopLine(page, api)
  await grip(page).click() // half → full
  await expect.poll(() => snap(page)).toBe('full')
  await grip(page).click() // full → folded
  await expect.poll(() => snap(page)).toBe('not full')
  await page.goBack()
  await expect(page).toHaveURL(/\/stop\/25609$/)
})

test('the arrow goes where the back button goes, and adds no page to come back to', async ({ page, api }) => {
  await homeStopLine(page, api)
  await back(page).click()
  await expect(page).toHaveURL(/\/stop\/25609$/)
  // the line was left, not stacked again: the next Back goes on to home
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
})

test('Back closes the search list, then the trip panel, then leaves the screen', async ({ page, api }) => {
  api.on('stop', () => ({ stop: STOP, lines: [], live_available: false }))
  await page.goto('/')
  await page.goto('/stop/25609')
  await expect(page.getByRole('heading', { name: STOP.name })).toBeVisible()
  await openTrip(page)
  await page.getByRole('button', { name: /^מוצא:/ }).click()
  await expect(page.getByRole('searchbox')).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('searchbox')).toHaveCount(0)
  await expect(panel(page)).toBeVisible()
  await expect(page).toHaveURL(/\/stop\/25609$/)
  await page.goBack()
  await expect(panel(page)).toBeHidden()
  await expect(page).toHaveURL(/\/stop\/25609$/)
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
})

test('home opens folded on the map; pulled up, Back on the first screen folds it and warns before leaving', async ({
  page,
}) => {
  const height = () => page.locator('#sheet').evaluate((el) => (el as HTMLElement).offsetHeight)
  await page.goto('/')
  await expect.poll(height).toBeLessThan(200)
  await grip(page).click() // folded → half
  await expect.poll(height).toBeGreaterThan(300)
  await page.goBack()
  await expect.poll(height).toBeLessThan(200)
  await expect(page.getByText('לחצו שוב על חזרה כדי לצאת')).toBeVisible()
  await expect(page).toHaveURL(/\/$/)
})

test('Back undoes a destination chosen on home: the plan goes and the field is empty again', async ({ page, api }) => {
  api.on('search', () => ({
    lines: [],
    stops: [],
    places: [{ name: 'דיזנגוף 5, תל אביב', lat: 32.0775, lon: 34.774 }],
  }))
  // Back on home, the place chosen is a usual destination now: home shows the next ride there.
  api.on('stop', () => ({ stop: STOP, lines: [], live_available: false }))
  await page.goto('/')
  await openTrip(page)
  await page.getByRole('button', { name: /^יעד:/ }).click()
  await page.getByRole('searchbox').fill('דיזנגוף')
  await page.getByRole('option', { name: /דיזנגוף 5/ }).click()
  await expect(page).toHaveURL(/\/plan\?/)
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('button', { name: /^תכנון נסיעה: לאן נוסעים\?/ })).toBeVisible()
  await expect(panel(page)).toBeHidden()
})

test('Back on home closes the search list instead of leaving the app', async ({ page, api }) => {
  api.on('search', () => ({ lines: [], stops: [], places: [] }))
  await page.goto('/')
  await page.getByRole('button', { name: /^תכנון נסיעה:/ }).click()
  await page.getByRole('button', { name: /^יעד:/ }).click()
  await expect(page.getByRole('searchbox')).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('searchbox')).toHaveCount(0)
  await expect(page).toHaveURL(/\/$/)
})

test('Back undoes a new time on the plan screen, then leaves the plan', async ({ page, api }) => {
  await page.goto('/')
  await page.goto(PLAN_LINK)
  await expect(page.locator('[data-itin]').first()).toBeVisible()
  await openTrip(page)
  await page.getByLabel('מועד יציאה').fill('2026-11-26T09:15')
  await expect.poll(() => api.calls('plan').length).toBe(2)
  await expect(panel(page)).toBeHidden()
  await expect(page).toHaveURL(/at=/)
  await page.goBack()
  await expect(page).toHaveURL(/\/plan\?/)
  await expect(page).not.toHaveURL(/at=/)
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
})

test('Back leaves compare mode, then the plan', async ({ page }) => {
  await page.goto('/')
  await page.goto(PLAN_LINK)
  await expect(page.locator('[data-itin]').first()).toBeVisible()
  await page.getByRole('button', { name: 'השוואה', exact: true }).click()
  await expect(page.getByRole('button', { name: 'ביטול' })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('button', { name: 'ביטול' })).toHaveCount(0)
  await expect(page).toHaveURL(/\/plan\?/)
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
})

test('Back closes the own-route builder, then leaves the plan', async ({ page }) => {
  await page.goto('/')
  await page.goto(PLAN_LINK)
  await expect(page.locator('[data-itin]').first()).toBeVisible()
  await page.getByRole('button', { name: 'מסלול משלי' }).click()
  await expect(page.getByRole('searchbox', { name: 'קו ראשון' })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('searchbox', { name: 'קו ראשון' })).toHaveCount(0)
  await expect(page.locator('[data-itin]').first()).toBeVisible()
  await expect.poll(() => snap(page)).toBe('not full')
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
})

test('Back closes a dialog, as a window would, then leaves the screen', async ({ page }) => {
  await page.goto('/')
  await page.goto(PLAN_LINK)
  await expect(page.locator('[data-itin]').first()).toBeVisible()
  await page.getByRole('button', { name: 'איך מחשבים את הזמנים' }).click()
  const dialog = page.getByRole('dialog', { name: 'מאיפה הזמנים?' })
  await expect(dialog).toBeVisible()
  await page.goBack()
  await expect(dialog).toBeHidden()
  await expect(page).toHaveURL(/\/plan\?/)
  await expect(page.locator('[data-itin]').first()).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
})

test('a dialog closed by its own button leaves nothing behind: one Back leaves the screen', async ({ page }) => {
  await page.goto('/')
  await page.goto(PLAN_LINK)
  await expect(page.locator('[data-itin]').first()).toBeVisible()
  await page.getByRole('button', { name: 'איך מחשבים את הזמנים' }).click()
  const dialog = page.getByRole('dialog', { name: 'מאיפה הזמנים?' })
  await dialog.getByRole('button', { name: 'סגירה' }).click()
  await expect(dialog).toBeHidden()
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
})

test('Back closes the feedback form on home and the app stays open', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('הקווים שלי בסביבה')).toBeVisible()
  await page.getByRole('button', { name: 'שליחת משוב' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await page.goBack()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('הקווים שלי בסביבה')).toBeVisible()
})

test('Back, and Escape, close a popup on the map before anything else', async ({ page }) => {
  await page.goto('/')
  await page.goto(PLAN_LINK)
  await expect(page.locator('[data-itin]').first()).toBeVisible()
  const map = page.locator('.maplibregl-canvas')
  const start = page.getByRole('button', { name: 'יציאה מכאן' })
  await map.click({ button: 'right', position: { x: 120, y: 160 } })
  await expect(start).toBeVisible()
  await page.goBack()
  await expect(start).toHaveCount(0)
  await expect(page).toHaveURL(/\/plan\?/)

  await map.click({ button: 'right', position: { x: 120, y: 160 } })
  await expect(start).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(start).toHaveCount(0)
  await expect(page).toHaveURL(/\/plan\?/) // Escape closed the popup; it did not also reset to home
})

test('a line picked in the search list: one Back leaves it, without the search list coming back', async ({
  page,
  api,
}) => {
  api.on('search', () => ({
    lines: [{ ...LINE, gtfs_route_id: 1 }],
    stops: [],
    places: [],
  }))
  api.on('stop', () => ({ stop: STOP, lines: [LINE], live_available: false }))
  for (const start of ['/', `/stop/${STOP.code}`]) {
    await page.goto('/')
    await page.goto(start)
    await page.getByRole('button', { name: /חיפוש קו או תחנה/ }).click()
    await page.getByRole('searchbox').fill('68')
    await page.getByRole('listbox').getByRole('option').first().click()
    await expect(page).toHaveURL(/\/line\?/)
    await page.goBack()
    await expect(page).toHaveURL(start === '/' ? /\/$/ : /\/stop\/25609$/)
    await expect(page.getByRole('searchbox')).toHaveCount(0)
  }
})
