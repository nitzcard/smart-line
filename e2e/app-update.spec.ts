// A new version downloads in the background and is switched to only when the person presses "Install update"
// (never a reload by itself: it could drop a trip being planned or stop a get-off alert); the app then says it updated. Runs the real service worker (see playwright.config.ts: only the PWA specs allow it).
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect, NOW, test } from './fixtures.ts'

test.use({ serviceWorkers: 'allow' })
// Both change the served sw.js: one after the other.
test.describe.configure({ mode: 'serial' })

/** The sw.js the test server serves (playwright.config.ts builds the app into E2E_BUILD_DIR). */
const SW = path.resolve(process.env.E2E_BUILD_DIR!, 'sw.js')

const CHANGELOG = path.resolve(process.env.E2E_BUILD_DIR!, 'changelog.json')

/**
 * A deploy, as the browser sees it: sw.js on the server changes (the browser's own update check doesn't go
 * through page.route), and the app checks for it. The original comes back when the test ends.
 */
async function deployNewVersion(page: Page) {
  const original = readFileSync(SW, 'utf8')
  writeFileSync(SW, `${original}\n// next version ${Date.now()}\n`)
  restore.push(() => writeFileSync(SW, original))
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update())
}
const restore: (() => void)[] = []

test.afterEach(() => {
  for (const r of restore.splice(0)) r()
})

/** The person leaves the app (another app, the home screen, the screen locked): the page is out of sight. */
const leaveApp = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })

const updated = (page: Page) => page.getByRole('status').filter({ hasText: 'האפליקציה עודכנה לגרסה החדשה' })

const newVersionRuns = async (page: Page) => {
  const waiting = await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting)
  expect(waiting, 'the new version has taken over').toBeNull()
}

const prompt = (page: Page) => page.getByRole('status').filter({ hasText: 'עדכון מוכן' })
const install = (page: Page) => page.getByRole('button', { name: 'התקנת עדכון' })

test('a new version downloads in the background, then waits for "Install update": nothing reloads by itself', async ({
  page,
}) => {
  await page.goto('/')
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await expect(updated(page)).toHaveCount(0) // the first install takes over quietly
  const before = await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)
  await deployNewVersion(page)
  await expect(prompt(page)).toBeVisible()
  // Over the map, just above its buttons: it doesn't cover them.
  const box = (await prompt(page).boundingBox())!
  const fab = (await page.getByRole('button', { name: 'המיקום שלי' }).boundingBox())!
  const apart =
    box.x + box.width <= fab.x ||
    fab.x + fab.width <= box.x ||
    box.y + box.height <= fab.y ||
    fab.y + fab.height <= box.y
  expect(apart, 'the update prompt covers a map button').toBe(true)
  // Not touched, and the person even leaves the app: still the old version until they press.
  await leaveApp(page)
  await page.waitForTimeout(500)
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(before)

  const reloaded = page.waitForEvent('load')
  await install(page).click()
  await reloaded
  await newVersionRuns(page)
  await expect(updated(page)).toBeVisible()
})

test('"What\'s new" lists the changes newer than the running version', async ({ page }) => {
  const original = readFileSync(CHANGELOG, 'utf8')
  restore.push(() => writeFileSync(CHANGELOG, original))
  const future = new Date(Date.parse(NOW) + 365 * 864e5).toISOString()
  writeFileSync(
    CHANGELOG,
    JSON.stringify([
      { time: future, he: 'פעמון חדש', en: 'A new bell' },
      { time: '2000-01-01T00:00:00Z', he: 'שינוי ישן', en: 'An old change' },
    ]),
  )
  await page.goto('/')
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await deployNewVersion(page)
  await expect(prompt(page)).toBeVisible()
  await page.getByRole('button', { name: /מה חדש/ }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('פעמון חדש')).toBeVisible() // the app's language, read right to left
  await expect(dialog.locator('ul')).toHaveAttribute('dir', 'rtl')
  await expect(dialog.getByText('שינוי ישן')).toHaveCount(0)
})
