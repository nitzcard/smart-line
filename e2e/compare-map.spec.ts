// Comparing two routes draws both on the map, each in its own colour, and the sheet keys each route to its colour.
import type { Page } from '@playwright/test'
import type { LngLat } from '../shared/types.ts'
import { expect, test } from './fixtures.ts'
import { PLAN_LINK } from './places.ts'

const cards = (page: Page) => page.locator('[data-itin]')

test('compare keys each route to its own map colour, with traffic on both', async ({ page, api }) => {
  // Each path comes back as one stretch, heavy and light in turn, so a look at the map shows both levels.
  api.on('POST /api/traffic/path', ({ body }) => ({
    generated: new Date().toISOString(),
    paths: (body as { paths: LngLat[][] }).paths.map((coords, i) => [
      { coords, level: i % 2 ? 'ok' : 'heavy', kmh: 20, usual: 30, source: 'bus' },
    ]),
  }))
  // For a look at the drawn map (SHOT=path), let the basemap through; the suite itself stays offline.
  if (process.env.SHOT) await page.route(/openfreemap|unpkg/, (r) => r.continue())
  await page.goto(PLAN_LINK)
  await expect(cards(page).first()).toBeVisible()
  await page.getByRole('button', { name: 'השוואה', exact: true }).click()
  for (const i of [0, 1])
    await cards(page)
      .nth(i)
      .getByRole('button', { name: /^השוואה:/ })
      .click()
  await page.getByRole('button', { name: 'השוואה בין 2 המסלולים' }).click()
  await expect(page).toHaveURL(/\/plan\/compare\?/)
  // Traffic is asked for every ride of both routes (line 24 alone, then 26 → 82): three paths in one request.
  await expect
    .poll(() =>
      api
        .callsTo('/api/traffic/path')
        .map((c) => (c.body as { paths: unknown[] }).paths.length)
        .at(-1),
    )
    .toBe(3)

  const swatch = (el: Element, pseudo: string) => getComputedStyle(el, pseudo).backgroundColor
  const heads = page.getByRole('columnheader')
  await expect(heads).toHaveCount(2)
  const [a, b] = await Promise.all([0, 1].map((i) => heads.nth(i).evaluate(swatch, '::after')))
  expect(a).not.toBe(b)
  expect(a).not.toMatch(/rgba\(0, 0, 0, 0\)/)
  // The race lanes carry the same two colours, in the same order.
  const lanes = page.locator('[class*="lane"]')
  await expect(lanes).toHaveCount(2)
  expect(await lanes.nth(0).evaluate(swatch, '::before')).toBe(a)
  expect(await lanes.nth(1).evaluate(swatch, '::before')).toBe(b)
  if (process.env.SHOT) {
    // Desktop width puts the sheet beside the map, so the shot shows both drawn routes.
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.waitForTimeout(6000)
    await page.screenshot({ path: process.env.SHOT })
  }
})
