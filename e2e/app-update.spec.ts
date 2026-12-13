// A new version of the app is switched to by itself, never asked about, at a moment the reload disturbs nothing,
// and the app says it updated. Runs the real service worker (see playwright.config.ts: only the PWA specs allow it).
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect, NOW, test } from './fixtures.ts'

test.use({ serviceWorkers: 'allow' })
// Both change the served sw.js: one after the other.
test.describe.configure({ mode: 'serial' })

/** The sw.js the test server serves (playwright.config.ts builds the app into E2E_BUILD_DIR). */
const SW = path.resolve(process.env.E2E_BUILD_DIR!, 'sw.js')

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

/**
 * Right after the app opens, a ready version is switched to at once (src/lib/pwa.ts, FRESH_MS): nothing on screen is
 * the person's work yet. A test of the app in use moves the clock past that window first.
 */
const pastFreshWindow = (page: Page) => page.clock.setFixedTime(new Date(Date.parse(NOW) + 60_000))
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

test('a new version found while the app is in use switches by itself once the person leaves it, never asking', async ({
  page,
}) => {
  await page.goto('/')
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  const before = await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)
  await pastFreshWindow(page)
  await deployNewVersion(page)
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting)
  // In use: what is on screen may be a half-planned trip, so no reload under the person's thumb, and no prompt.
  await page.waitForTimeout(500)
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(before)
  await expect(page.getByRole('button', { name: 'עדכון' })).toHaveCount(0)

  const reloaded = page.waitForEvent('load')
  await leaveApp(page)
  await reloaded
  await newVersionRuns(page)
  await expect(updated(page)).toBeVisible()
})

test('a version ready right after opening is switched to at once, and the app says it updated', async ({ page }) => {
  await page.goto('/')
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await expect(updated(page)).toHaveCount(0) // the first install takes over quietly
  const reloaded = page.waitForEvent('load')
  await deployNewVersion(page)
  await reloaded
  await newVersionRuns(page)
  await expect(updated(page)).toBeVisible()
})
