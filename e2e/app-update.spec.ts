// A new version of the app is switched to by itself, never asked about, at a moment the reload disturbs nothing,
// and the app says it updated. Runs the real service worker (see playwright.config.ts: only the PWA specs allow it).
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'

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
 * Until the app is touched, a ready version is switched to at once (src/lib/pwa.ts, untouched): nothing on screen is
 * the person's work yet. A test of the app in use touches it first.
 */
const useApp = (page: Page) => page.keyboard.press('Shift')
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
  await useApp(page)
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

test('a version ready before the app is touched is switched to at once, and the app says it updated', async ({
  page,
}) => {
  await page.goto('/')
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await expect(updated(page)).toHaveCount(0) // the first install takes over quietly
  const reloaded = page.waitForEvent('load')
  await deployNewVersion(page)
  await reloaded
  await newVersionRuns(page)
  await expect(updated(page)).toBeVisible()
})

test('a version found while a get-off alert watches waits: leaving the app does not reload it', async ({
  page,
  api,
  context,
}) => {
  const at = (hhmm: string) => new Date(`2026-11-26T${hhmm}:00+02:00`).toISOString()
  const stops = [1, 2, 3].map((i) => ({
    seq: i,
    stop_id: 100 + i,
    code: 5000 + i,
    name: `תחנה ${i}`,
    city: 'תל אביב',
    lat: 32.05 + i / 100,
    lon: 34.78,
    arrival: at(`07:0${i}`),
    departure: at(`07:0${i}`),
    dist: null,
  }))
  api.on('line', () => ({ stops, shape: null }))
  await context.setGeolocation({ latitude: stops[0]!.lat, longitude: stops[0]!.lon })
  await page.goto('/line?ref=987&op=15&mode=bus&name=68&to=%D7%99%D7%A4%D7%95&ride=1')
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await page.getByRole('button', { name: /תחנה 3/ }).click()
  await page
    .getByRole('group', { name: /תחנה 3/ })
    .getByRole('button', { name: 'להתריע לפני התחנה' })
    .click()
  await expect(page.getByRole('status').filter({ hasText: 'אזמזם לפני התחנה שלך' })).toBeVisible()
  const before = await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)

  await deployNewVersion(page)
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting)
  await page.waitForTimeout(500) // the page has seen it too
  let reloaded = false
  page.on('load', () => (reloaded = true))
  // The rider locks the screen mid-ride: a reload now would stop the alert without them knowing.
  await leaveApp(page)
  await page.waitForTimeout(1000)
  expect(reloaded).toBe(false)
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(before)
})
