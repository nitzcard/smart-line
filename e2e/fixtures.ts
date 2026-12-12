// Shared test setup: a frozen clock, offline map, mocked API, and a check that the page logged no errors
// and made no API call the test didn't account for. The browser is Playwright's own headless one.
// Fixture callbacks are named `provide` (Playwright calls it `use`; the React lint mistakes that for a hook).
import { test as base, expect, type Browser } from '@playwright/test'
import { MockApi } from './mock-api.ts'

/** Thursday 2026-11-26, 07:00 in Israel. Every test runs at this moment unless it says otherwise. */
export const NOW = '2026-11-26T05:00:00.000Z'

// Optional: PW_CDP=http://127.0.0.1:9333 runs the tests in an already-open Helium/Chrome instead, to watch them.
const CDP = process.env.PW_CDP

const browserBase = CDP
  ? base.extend<object, { browser: Browser }>({
      browser: [
        async ({ playwright }, provide) => {
          const browser = await playwright.chromium.connectOverCDP(CDP)
          await provide(browser)
          await browser.close() // over CDP this only disconnects; the browser keeps running
        },
        { scope: 'worker' },
      ],
    })
  : base

export const test = browserBase.extend<{ api: MockApi; consoleErrors: string[]; now: string; welcomed: boolean }>({
  /** The frozen "now" (ISO). Override per file or group: `test.use({ now: '…' })`. */
  now: [NOW, { option: true }],

  /** The first-open pitch (components/Welcome.tsx) already seen, so it doesn't cover the app. `false` to see it. */
  welcomed: [true, { option: true }],

  consoleErrors: async ({ page }, provide) => {
    const errors: string[] = []
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    page.on('pageerror', (e) => errors.push(e.message))
    await provide(errors)
  },

  // auto: every test gets the mocked API and frozen clock, even one that never names `api`.
  api: [
    async ({ page, consoleErrors, now, welcomed }, provide) => {
      if (welcomed) await page.addInitScript(() => localStorage.setItem('fb.welcomed', '1'))
      // Time stands still at `now` (timers still run, so the UI and polling work normally).
      await page.clock.setFixedTime(new Date(now))
      // Offline: map tiles, fonts, routing and geocoding services are not part of what we test.
      await page.route(/^https?:\/\/(?!localhost)/, (r) => r.abort())
      const api = new MockApi(() => now)
      await api.install(page)
      await provide(api)
      expect(api.unexpected, 'API calls with no mock').toEqual([])
      // A failed map-tile load is expected offline; anything else logged as an error is a bug.
      expect(consoleErrors.filter((e) => !/Failed to load resource|tiles|openfreemap|AJAXError/i.test(e))).toEqual([])
    },
    { auto: true },
  ],
})

export { expect }
