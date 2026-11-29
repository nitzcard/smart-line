// Search results lead with what the search is for: places and stops for a start or destination, lines for a line.
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import type { MockApi } from './mock-api.ts'

const line = (n: number) => ({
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
const mixed = {
  lines: [1, 2, 3, 4, 5].map(line),
  stops: [{ id: 9, code: 21005, name: 'דיזנגוף/פרישמן', city: 'תל אביב יפו', lat: 32.08, lon: 34.774 }],
  places: [{ name: 'דיזנגוף 5, תל אביב', lat: 32.0775, lon: 34.774 }],
}

const groups = (page: Page) => page.getByRole('listbox').getByRole('group')
const withMixed = (api: MockApi) => api.on('GET /api/search', () => mixed)

test('a destination search lists places and stops before lines, and only a few lines', async ({ page, api }) => {
  withMixed(api)
  await page.goto('/')
  await page.getByRole('button', { name: /^יעד:/ }).click()
  await page.getByRole('searchbox').fill('5')
  await expect(groups(page)).toHaveCount(3)
  await expect(groups(page).nth(0)).toContainText('מקומות וכתובות')
  await expect(groups(page).nth(1)).toContainText('תחנות')
  await expect(groups(page).nth(2)).toContainText('קווים')
  await expect(groups(page).nth(2).getByRole('option')).toHaveCount(3)
})

test('a line search lists lines first, all of them', async ({ page, api }) => {
  withMixed(api)
  await page.goto('/')
  await page.getByRole('button', { name: /חיפוש קו או תחנה/ }).click()
  await page.getByRole('searchbox').fill('5')
  await expect(groups(page).nth(0)).toContainText('קווים')
  await expect(groups(page).nth(0).getByRole('option')).toHaveCount(5)
})

test('an empty line search lists the lines opened before, most opened first', async ({ page }) => {
  await page.goto('/line?ref=1&op=3&mode=bus&name=5&to=%D7%99%D7%A2%D7%93%201&route=1')
  await page.goto('/line?ref=2&op=3&mode=bus&name=72&to=%D7%99%D7%A2%D7%93%202&route=2&stop=21005')
  await page.goto('/line?ref=2&op=3&mode=bus&name=72&to=%D7%99%D7%A2%D7%93%202&route=2')
  await page.goto('/')
  await page.getByRole('button', { name: /חיפוש קו או תחנה/ }).click()
  const saved = page.getByRole('listbox', { name: 'קווים קבועים' }).getByRole('option')
  await expect(saved).toHaveCount(2)
  await expect(saved.nth(0)).toContainText('יעד 2')
  await expect(saved.nth(0)).toContainText('2 פעמים')
  await expect(saved.nth(1)).toContainText('יעד 1')
  await saved.nth(0).click()
  await expect(page).toHaveURL(/\/line\?.*ref=2/)
  await expect(page).not.toHaveURL(/stop=/)
})
