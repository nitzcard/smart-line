// Cases 1, 2 and 4: a departure time chosen in the search card must reach the server, survive re-planning,
// and mean Israel time on any device. (Case 3, opening a /plan link, is in plan-link.spec.ts.)
// The tests run on Thursday 2026-11-26 at 07:00 Israel time (fixtures.ts NOW) unless they say otherwise.
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import type { MockApi } from './mock-api.ts'
import { DESTINATION, ll, OTHER_DESTINATION, PLAN_LINK, SOURCE } from './places.ts'
import { openTrip } from './trip.ts'

const TOMORROW_0800 = '2026-11-27T06:00:00.000Z' // Friday 08:00 in Israel (UTC+2 in November)

// ---- Driving the search card, as a user would (roles and labels only).
// One chip over a date-and-time field (the browser's own), read and filled as `YYYY-MM-DDTHH:mm`; empty = now.
const departure = (page: Page) => page.getByLabel('מועד יציאה')
const backToNow = (page: Page) => page.getByRole('button', { name: 'חזרה ליציאה עכשיו' })

/** A later departure at `wall` (Israel time). Defaults to Israel's tomorrow (Friday 27/11/2026) 08:00. */
async function chooseLater(page: Page, wall = '2026-11-27T08:00') {
  await openTrip(page)
  await departure(page).fill(wall)
  await expect(departure(page)).toHaveValue(wall)
}
const routesHeading = (page: Page) => page.getByRole('heading', { name: '7 מסלולים' })

/** Choose a destination from the search results; with "my location" as the start, this plans right away. */
async function chooseDestination(page: Page, place = DESTINATION) {
  await openTrip(page)
  await page.getByRole('button', { name: /^יעד:/ }).click()
  await page.getByRole('searchbox').fill(place.address)
  await page.getByRole('option', { name: place.address }).click()
}

/** The departure time sent with each plan Operation so far (null = "now"). */
const sentTimes = (api: MockApi) => api.calls('plan').map((c) => c.time ?? null)
/** The `at` the app put in the URL (tolerates JSON-quoted values). */
const urlAt = (page: Page) => new URL(page.url()).searchParams.get('at')?.replaceAll('"', '') ?? null

test('"my location" shows its street address', { tag: '@critical' }, async ({ page, api }) => {
  await page.goto('/')
  await openTrip(page)
  const start = page.getByRole('button', { name: /^מוצא:/ })
  await expect(start).toHaveText(`המיקום שלי (${SOURCE.address})`)
  const [reverse] = api.calls('reverse')
  expect(reverse!.lat).toBeCloseTo(SOURCE.lat, 4)
  expect(reverse!.lon).toBeCloseTo(SOURCE.lon, 4)

  // choosing "my location" again from the search keeps the address
  await start.click()
  await page.getByRole('dialog').getByRole('button', { name: 'המיקום שלי', exact: true }).click()
  await expect(start).toHaveText(`המיקום שלי (${SOURCE.address})`)
  // and the trip panel, opened again on the plan screen, says it too
  await chooseDestination(page)
  await expect(page.getByRole('heading', { name: '7 מסלולים' })).toBeVisible()
  // the bar names the destination
  await expect(page.getByRole('button', { name: /^תכנון נסיעה:/ })).toContainText(DESTINATION.address.split(',')[0]!)
  await openTrip(page)
  await expect(start).toHaveText(`המיקום שלי (${SOURCE.address})`)
  await expect(page.getByRole('button', { name: /^יעד:/ })).toContainText(DESTINATION.address.split(',')[0]!)
})

test.describe('choosing a future departure (case 1)', () => {
  test('tomorrow 08:00 reaches the server, the URL and the screen', { tag: '@critical' }, async ({ page, api }) => {
    await page.goto('/')
    await chooseLater(page)
    await expect(page.getByRole('group', { name: 'מתי יוצאים' })).toContainText('יום ו׳')
    await chooseDestination(page)

    await expect(routesHeading(page)).toBeVisible()
    expect(sentTimes(api)).toEqual([TOMORROW_0800])
    expect(urlAt(page)).toBe(TOMORROW_0800)
    // from the device's location in Kiryat Ono to the chosen address
    const [planned] = api.calls('plan')
    expect(ll(planned!.from)).toBe(ll(SOURCE))
    expect(ll(planned!.to)).toBe(ll(DESTINATION))
    await expect(page.getByText(/יוצאים ב־08:00/)).toBeVisible()
    // the trip, opened again on the results, still has the chosen time
    await openTrip(page)
    await expect(departure(page)).toHaveValue('2026-11-27T08:00')
    await expect(page.locator('[data-itin]').first().locator('[data-part=when]')).toContainText('08:06')
    // a trip for tomorrow can't have anything live on it
    await expect(page.locator('[data-source=live]')).toHaveCount(0)
  })

  test('switching back to "now" plans for now again', async ({ page, api }) => {
    await page.goto('/')
    await chooseLater(page)
    await chooseDestination(page)
    await expect(routesHeading(page)).toBeVisible()

    // no search button: × plans for now again
    await openTrip(page)
    await backToNow(page).click()

    await expect.poll(() => sentTimes(api)).toEqual([TOMORROW_0800, null])
    await expect.poll(() => urlAt(page)).toBeNull()
    await expect(page.getByText(/יוצאים ב־07:00/)).toBeVisible()
    // the trip, opened again, leaves now
    await openTrip(page)
    await expect(departure(page)).toHaveValue('')
    await expect(page.getByRole('group', { name: 'מתי יוצאים' })).toContainText('יוצאים עכשיו')
  })

  test('a time at any minute plans once it stays put, then shows the routes', async ({ page, api }) => {
    await page.goto('/')
    await chooseDestination(page)
    await expect(routesHeading(page)).toBeVisible()
    await openTrip(page)
    await expect(departure(page)).toHaveValue('') // "now" until a time is picked
    // 18:47: not on a 5-minute step, as a phone's picker allows
    await departure(page).fill('2026-11-26T18:47')
    await expect(page.getByRole('group', { name: 'מתי יוצאים' })).toContainText('היום 18:47')
    await expect.poll(() => sentTimes(api)).toEqual([null, '2026-11-26T16:47:00.000Z'])
    await expect(routesHeading(page)).toBeVisible()
    await expect(page.getByRole('dialog', { name: 'תכנון נסיעה' })).toBeHidden() // the routes show
  })
})

test.describe('the time survives re-planning (case 2)', () => {
  async function planTomorrow(page: Page) {
    await page.goto('/')
    await chooseLater(page)
    await chooseDestination(page)
    await expect(routesHeading(page)).toBeVisible()
  }

  test('choosing another destination', { tag: '@critical' }, async ({ page, api }) => {
    await planTomorrow(page)
    await chooseDestination(page, OTHER_DESTINATION)
    await expect.poll(() => sentTimes(api)).toEqual([TOMORROW_0800, TOMORROW_0800])
    expect(urlAt(page)).toBe(TOMORROW_0800)
  })

  test('swapping start and destination', async ({ page, api }) => {
    await planTomorrow(page)
    await openTrip(page)
    await page.getByRole('button', { name: 'החלפת מוצא ויעד' }).click()
    await expect.poll(() => sentTimes(api)).toEqual([TOMORROW_0800, TOMORROW_0800])
    const [first, second] = api.calls('plan')
    expect(second!.from).toEqual(first!.to)
  })

  test('reloading the page', async ({ page, api }) => {
    await planTomorrow(page)
    await page.reload()
    await expect(routesHeading(page)).toBeVisible()
    expect(sentTimes(api).at(-1)).toBe(TOMORROW_0800)
    // and the trip panel shows the restored time, not the default
    await openTrip(page)
    await expect(departure(page)).toHaveValue('2026-11-27T08:00')
  })
})

test.describe('a device that is not on Israel time (case 4)', () => {
  test.use({ timezoneId: 'America/New_York' })

  test('08:00 means 08:00 in Israel', { tag: '@critical' }, async ({ page, api }) => {
    await page.goto('/')
    await chooseLater(page)
    await chooseDestination(page)
    await expect(routesHeading(page)).toBeVisible()
    expect(sentTimes(api)).toEqual([TOMORROW_0800])
    await expect(page.getByText(/יוצאים ב־08:00/)).toBeVisible()
  })

  test('a shared link shows the Israel time in the search card', async ({ page }) => {
    await page.goto(`${PLAN_LINK}&at=${TOMORROW_0800}`)
    await expect(routesHeading(page)).toBeVisible()
    await openTrip(page)
    await expect(departure(page)).toHaveValue('2026-11-27T08:00')
  })

  test.describe('just after midnight in Israel, while it is still the previous day in New York', () => {
    // Thursday 00:30 in Israel = Wednesday 17:30 in New York
    test.use({ now: '2026-11-25T22:30:00.000Z' })

    test('"tomorrow" is Friday (Israel\'s tomorrow), not Thursday', async ({ page, api }) => {
      await page.goto('/')
      await chooseLater(page)
      await chooseDestination(page)
      await expect(routesHeading(page)).toBeVisible()
      expect(sentTimes(api)).toEqual([TOMORROW_0800])
    })
  })
})
