import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { PHONE } from './phone.ts'

// Paying happens in another app: the Pay button goes to the one picked before.
test.use(PHONE)

const PANGO = 'https://play.google.com/store/apps/details?id=com.unicell.pangoandroid'

/** Keeps the addresses opened in a new window instead of opening them. */
async function catchOpened(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { opened: string[] }
    w.opened = []
    window.open = (url) => {
      w.opened.push(String(url))
      return null
    }
  })
  return () => page.evaluate(() => (window as unknown as { opened: string[] }).opened)
}

test('the first tap on Pay asks which app; from then on it opens that app at once', async ({ page }) => {
  const opened = await catchOpened(page)
  await page.goto('/')
  await page.getByRole('link', { name: 'תשלום על הנסיעה' }).click()
  await expect(page).toHaveURL(/\/pay$/)
  expect(await opened()).toEqual([])

  const pango = page.getByRole('button', { name: /^פנגו/ })
  await pango.click()
  await expect(pango).toHaveAttribute('aria-current', 'true')
  expect(await opened()).toEqual([PANGO])

  // Remembered on the next visit. The list stays open under the app, to pick another one.
  await page.goto('/')
  await page.getByRole('link', { name: 'תשלום ב-פנגו' }).click()
  expect(await opened()).toEqual([PANGO])
  await expect(page).toHaveURL(/\/pay$/)
  await page.getByRole('link', { name: 'חזרה' }).click()
  await expect(page).toHaveURL(/\/$/)
})
