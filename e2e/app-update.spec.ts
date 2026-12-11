// A new version of the app is offered, not forced: once it has downloaded, a prompt says so, and Update switches
// to it. Runs the real service worker (see playwright.config.ts: only the PWA specs allow it).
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
 * Right after the app opens, a ready version is switched to unasked (src/lib/pwa.ts, FRESH_MS): nothing on screen is
 * the person's work yet. The prompt is for later, so these tests move the clock past that window first.
 */
const pastFreshWindow = (page: Page) => page.clock.setFixedTime(new Date(Date.parse(NOW) + 60_000))
test.afterEach(() => {
  for (const r of restore.splice(0)) r()
})

test('a new version prompts the user, and Update switches to it', async ({ page }) => {
  await page.goto('/')
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  const prompt = page.getByRole('status').filter({ hasText: 'גרסה חדשה מוכנה' })
  await expect(prompt).toHaveCount(0) // the first install takes over quietly

  const before = await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)
  await pastFreshWindow(page)
  await deployNewVersion(page)

  await expect(prompt).toBeVisible()
  // The page keeps running the version it started with until the user says so.
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(before)

  const reloaded = page.waitForEvent('load')
  await prompt.getByRole('button', { name: 'עדכון' }).click()
  await reloaded
  await expect(prompt).toHaveCount(0)
  const waiting = await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting)
  expect(waiting, 'the new version has taken over').toBeNull()
})

test('"Later" hides the prompt, and leaves no ripple where it was', async ({ page }) => {
  await page.goto('/')
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await pastFreshWindow(page)
  await deployNewVersion(page)
  const prompt = page.getByRole('status').filter({ hasText: 'גרסה חדשה מוכנה' })
  await expect(prompt).toBeVisible()
  await prompt.getByRole('button', { name: 'אחר כך' }).click()
  await expect(prompt).toHaveCount(0)
  // The button is gone with its card, so its ink must not linger over the map. Read once, without retrying:
  // a lingering ghost would only fade away on its own a moment later.
  expect(await page.locator('.ripple-ghost').count()).toBe(0)
})

test('a version ready right after opening is switched to unasked, with no prompt', async ({ page }) => {
  await page.goto('/')
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  const reloaded = page.waitForEvent('load')
  await deployNewVersion(page)
  await reloaded
  await expect(page.getByRole('status').filter({ hasText: 'גרסה חדשה מוכנה' })).toHaveCount(0)
  const waiting = await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting)
  expect(waiting, 'the new version has taken over').toBeNull()
})
