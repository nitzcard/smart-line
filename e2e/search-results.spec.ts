// Separate searches: a start finds places and stops (never lines), a destination finds those and the lines a number
// names (opening one shows the line); a stop picked there is the destination (#49). The "Line / stop" button, first
// in the trip bar (#50), finds lines and stops, and a stop picked there opens its departures.
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import type { Route, SearchResponse } from '../shared/types.ts'
import type { MockApi } from './mock-api.ts'
import { openTrip } from './trip.ts'

const line = (n: number): Route => ({
  gtfs_route_id: n,
  line_ref: n,
  operator_ref: 3,
  short_name: '5',
  long_name: `א-תל אביב<->ב-תל אביב-${n}`,
  headsign: `יעד ${n}`,
  agency: 'דן',
  route_type: 3,
  mode: 'bus',
})
const STOP = { id: 9, code: 21005, name: 'דיזנגוף/פרישמן', city: 'תל אביב יפו', lat: 32.08, lon: 34.774 }
const mixed: SearchResponse = {
  lines: [1, 2, 3, 4, 5].map(line),
  stops: [STOP],
  places: [{ name: 'דיזנגוף 5, תל אביב', lat: 32.0775, lon: 34.774 }],
}

const groups = (page: Page) => page.getByRole('listbox').getByRole('group')
const withMixed = (api: MockApi) => api.on('search', () => mixed)

test('a start search lists places and stops, no lines, and asks only for those', async ({ page, api }) => {
  withMixed(api)
  await page.goto('/')
  await openTrip(page)
  await page.getByRole('button', { name: /^מוצא:/ }).click()
  await page.getByRole('searchbox').fill('5')
  await expect(groups(page)).toHaveCount(2)
  await expect(groups(page).nth(0)).toContainText('מקומות וכתובות')
  await expect(groups(page).nth(1)).toContainText('תחנות')
  expect(api.calls('search').at(-1)?.kind).toBe('place')
  expect(api.calls('search').map((c) => c.part)).not.toContain('lines')
})

test('a destination search also finds the line a number names, first, and opens it', async ({ page, api }) => {
  withMixed(api)
  await page.goto('/')
  await openTrip(page)
  await page.getByRole('button', { name: /^יעד:/ }).click()
  await page.getByRole('searchbox').fill('5')
  await expect(groups(page)).toHaveCount(3)
  await expect(groups(page).nth(0)).toContainText('קווים')
  await expect(groups(page).nth(1)).toContainText('מקומות וכתובות')
  await expect(groups(page).nth(2)).toContainText('תחנות')
  await groups(page).nth(0).getByRole('option').first().click()
  await expect(page).toHaveURL(/\/line\?.*ref=1/)
  await expect(page.getByRole('searchbox')).toHaveCount(0)
})

test('line search, first in the trip bar, finds lines and stops; a stop opens its departures, and "Go here" makes it the destination', async ({
  page,
  api,
}) => {
  withMixed(api)
  api.on('stop', () => ({ stop: STOP, lines: [], live_available: false }))
  await page.goto('/')
  const bar = page.locator('#trip-bar').getByRole('button')
  await expect(bar.first()).toHaveAccessibleName('חיפוש קו או תחנה')
  await bar.first().click()
  await page.getByRole('searchbox').fill('5')
  await expect(groups(page)).toHaveCount(2)
  await expect(groups(page).nth(0)).toContainText('קווים')
  await expect(groups(page).nth(1)).toContainText('תחנות')
  expect(api.calls('search').at(-1)?.kind).toBe('line')
  await groups(page).nth(1).getByRole('option').first().click()
  await expect(page).toHaveURL(/\/stop\/21005/)
  await expect(page.getByRole('searchbox')).toHaveCount(0)
  await page.getByRole('button', { name: 'יעד לכאן' }).click()
  await expect(page).toHaveURL(/\/plan\?/)
})

test('on a stop page, a stop picked in the destination search is the destination and plans the trip (#49)', async ({
  page,
  api,
}) => {
  withMixed(api)
  api.on('stop', () => ({ stop: { ...STOP, code: 21006, id: 10 }, lines: [], live_available: false }))
  await page.goto('/stop/21006')
  await openTrip(page)
  await page.getByRole('button', { name: /^יעד:/ }).click()
  await page.getByRole('searchbox').fill('5')
  await groups(page).nth(2).getByRole('option').first().click()
  await expect(page).toHaveURL(/\/plan\?.*to=32\.08/)
})

test('an empty destination search lists the lines opened before, most opened first', async ({ page }) => {
  await page.goto('/line?ref=1&op=3&mode=bus&name=5&to=%D7%99%D7%A2%D7%93%201&route=1')
  await page.goto('/line?ref=2&op=3&mode=bus&name=72&to=%D7%99%D7%A2%D7%93%202&route=2&stop=21005')
  await page.goto('/line?ref=2&op=3&mode=bus&name=72&to=%D7%99%D7%A2%D7%93%202&route=2')
  await page.goto('/')
  await openTrip(page)
  await page.getByRole('button', { name: /^יעד:/ }).click()
  const saved = page.getByRole('listbox', { name: 'קווים קבועים' }).getByRole('option')
  await expect(saved).toHaveCount(2)
  await expect(saved.nth(0)).toContainText('יעד 2')
  await expect(saved.nth(0)).toContainText('2 פעמים')
  await expect(saved.nth(1)).toContainText('יעד 1')
  await saved.nth(0).click()
  await expect(page).toHaveURL(/\/line\?.*ref=2/)
  await expect(page).not.toHaveURL(/stop=/)
})
