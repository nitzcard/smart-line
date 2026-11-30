// Presentation screenshots (desktop and phone, Hebrew) on REAL data: the real server, real planner, real history and traffic,
// real map tiles, the real clock. Nothing is mocked, so it needs the app running with internet access:
//   npm run screenshots                 builds, starts the app, takes both sets, stops the app
//   npm run e2e:screenshots             the same, against an app that is already running
//                                       (http://localhost:5173, or SCREENSHOTS_URL)
// →  docs/screenshots/desktop/NN-name.png and docs/screenshots/mobile/NN-name.png. Not part of `npm run e2e`.
//
// Privacy: the browser gets no location (no permission, and no geolocation API at all), so the app never learns where
// the device is. The only places that reach the server are the two ends of the trip below, which are given in the link.
import { type Browser, expect, test, type TestInfo } from '@playwright/test'
import { PHONE } from './phone.ts'
import { ll } from './places.ts'

const URL = process.env.SCREENSHOTS_URL

/** The trip the pictures show. */
const FROM = { lat: 32.07786, lon: 34.79361, name: 'מידטאון TLV מגורים' }
const TO = { lat: 32.06261, lon: 34.85935, name: 'מונטיפיורי' }

test.skip(!URL, 'run with `npm run e2e:screenshots` (the app must be running)')

const PROFILES = {
  // a laptop window: the sheet sits beside the map
  desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 },
  // a phone: the sheet slides up from the bottom
  mobile: PHONE,
} as const

for (const [profile, device] of Object.entries(PROFILES)) {
  test(`presentation screenshots on real data: ${profile}`, ({ browser }, testInfo) =>
    shoot(browser, device, profile, testInfo))
}

async function shoot(
  browser: Browser,
  device: (typeof PROFILES)[keyof typeof PROFILES],
  profile: string,
  testInfo: TestInfo,
) {
  test.setTimeout(180_000)
  // Its own context: nothing from the suite's settings (which include a test device location) applies.
  const context = await browser.newContext({
    ...device,
    baseURL: URL,
    locale: 'he-IL',
    timezoneId: 'Asia/Jerusalem',
    permissions: [],
  })
  const page = await context.newPage()
  // The app asks the browser for a location when it opens; without the API it never asks, and shows no "denied" notice.
  await page.addInitScript(() => Object.defineProperty(navigator, 'geolocation', { value: undefined }))
  const requests: string[] = []
  page.on(
    'request',
    (r) => r.url().includes('/api/') && requests.push(`${r.method()} ${new globalThis.URL(r.url()).pathname}`),
  )

  const shot = (name: string) =>
    page.screenshot({
      path: `docs/screenshots/${profile}/${name}.png`,
      style: '[role=status][class*="zoomHint"] { display: none !important }',
    })
  const settle = (ms = 5000) => page.waitForTimeout(ms) // the basemap and the traffic colours draw in

  // The trip, opened by link with both places named.
  await page.goto(
    `/plan?from=${ll(FROM)}&to=${ll(TO)}&fl=${encodeURIComponent(FROM.name)}&tl=${encodeURIComponent(TO.name)}`,
  )
  const cards = page.locator('[data-itin]')
  await expect(cards.first()).toBeVisible({ timeout: 90_000 })
  // every route's history and live estimate is in, and the list has settled into best-first order
  await expect(page.locator('[data-source=loading]')).toHaveCount(0, { timeout: 90_000 })
  await settle()

  // 1. The results for the route
  await shot('01-routes')

  // 2. How a time was calculated
  await cards
    .first()
    .getByRole('button', { name: /איך חושבו/ })
    .click()
  await expect(page.getByRole('dialog', { name: 'איך חושב הזמן' })).toBeVisible()
  await shot('02-how-calculated')
  await page.keyboard.press('Escape')

  // 3. Comparing two different ways
  await page.getByRole('button', { name: 'השוואה', exact: true }).click()
  for (const i of [0, 1])
    await cards
      .nth(i)
      .getByRole('button', { name: /^השוואה:/ })
      .click()
  await settle(1500)
  await shot('03-pick-two')

  // 4. Their results, side by side
  await page.getByRole('button', { name: 'השוואה בין 2 המסלולים' }).click()
  await expect(page.getByRole('columnheader')).toHaveCount(2)
  await settle()
  await shot('04-compare')

  // No request asked for anything near the device: the stops-near-me call needs a location, so it must not be there.
  await testInfo.attach(`api-requests-${profile}`, { body: [...new Set(requests)].join('\n') })
  expect(requests.filter((r) => r.includes('/stops/near'))).toEqual([])
  await context.close()
}
