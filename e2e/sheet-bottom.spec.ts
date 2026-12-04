import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'

// The sheet sits on the bottom edge of the screen. In a browser tab whose own bar is drawn over the page (Edge on
// Android) it moves up above that bar; in the installed app there is no browser bar, so nothing may lift it: a gap
// opened under it there and showed the app window's light background as a white strip.

/** The visual viewport ends `px` above the page's bottom, as when a browser bar (or the system's) covers it. */
const coverBottom = (page: Page, px: number) =>
  page.addInitScript((cover) => {
    const vv = window.visualViewport!
    Object.defineProperty(vv, 'height', { get: () => window.innerHeight - cover })
  }, px)

const sheetGap = (page: Page) =>
  page.locator('#sheet').evaluate((el) => Math.round(window.innerHeight - el.getBoundingClientRect().bottom))

test('in a browser tab, the sheet stays above a browser bar drawn over the page', async ({ page }) => {
  await coverBottom(page, 40)
  await page.goto('/')
  await expect(page.getByText('הקווים שלי בסביבה')).toBeVisible()
  await expect.poll(() => sheetGap(page)).toBe(40)
})

test('in the installed app, the sheet sits on the bottom edge: no gap under it', async ({ page }) => {
  await coverBottom(page, 40)
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window)
    window.matchMedia = (q: string) =>
      q === '(display-mode: standalone)' ? ({ ...real(q), matches: true } as MediaQueryList) : real(q)
  })
  await page.goto('/')
  await expect(page.getByText('הקווים שלי בסביבה')).toBeVisible()
  await page.waitForTimeout(300)
  expect(await sheetGap(page)).toBe(0)
})
