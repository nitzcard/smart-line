import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { PHONE } from './phone.ts'

// Paying happens in another app: the Pay button goes to the one picked before.
test.use(PHONE)

const RAV_PASS = 'https://play.google.com/store/apps/details?id=co.hopon.client'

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
  const bar = page.locator('#trip-bar')
  await bar.getByRole('link', { name: 'תשלום על הנסיעה' }).click()
  await expect(page).toHaveURL(/\/pay$/)
  expect(await opened()).toEqual([])

  const ravPass = page.getByRole('button', { name: /^רב-פס/ })
  await ravPass.click()
  await expect(ravPass).toHaveAttribute('aria-current', 'true')
  expect(await opened()).toEqual([RAV_PASS])

  // Remembered on the next visit. The list stays open under the app, to pick another one.
  await page.goto('/')
  await bar.getByRole('link', { name: 'תשלום ב-רב-פס' }).click()
  expect(await opened()).toEqual([RAV_PASS])
  await expect(page).toHaveURL(/\/pay$/)
  await page.getByRole('link', { name: 'חזרה' }).click()
  await expect(page).toHaveURL(/\/$/)
})
