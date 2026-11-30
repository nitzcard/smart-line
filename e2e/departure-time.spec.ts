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
const whenGroup = (page: Page) => page.getByRole('group', { name: 'מתי יוצאים' })
const mode = (page: Page, name: 'עכשיו' | 'מאוחר יותר') => whenGroup(page).getByRole('button', { name, exact: true })
const timeParts = (page: Page) => page.getByRole('group', { name: 'שעת יציאה' }).getByRole('spinbutton')
const dateParts = (page: Page) => page.getByRole('group', { name: 'תאריך יציאה' }).getByRole('spinbutton')

/** "Later", on Israel's tomorrow (Friday 27/11/2026). */
async function chooseTomorrow(page: Page) {
  await openTrip(page)
  await mode(page, 'מאוחר יותר').click()
  await dateParts(page).first().click()
  await page.keyboard.type('27112026')
  await expect(dateParts(page)).toHaveText(['27', '11', '2026'])
}
const routesHeading = (page: Page) => page.getByRole('heading', { name: '7 מסלולים' })

async function setTime(page: Page, hhmm: string) {
  await timeParts(page).first().click()
  await page.keyboard.type(hhmm.replace(':', ''))
  await expect(timeParts(page)).toHaveText(hhmm.split(':'))
}

/** Choose a destination from the search results; with "my location" as the start, this plans right away. */
async function chooseDestination(page: Page, place = DESTINATION) {
  await openTrip(page)
  await page.getByRole('button', { name: /^יעד:/ }).click()
  await page.getByRole('searchbox').fill(place.address)
  await page.getByRole('option', { name: place.address }).click()
}

/** The departure time sent with each /api/plan request so far (null = "now"). */
const sentTimes = (api: MockApi) => api.callsTo('/api/plan').map((c) => c.query.get('time'))
/** The `at` the app put in the URL (tolerates JSON-quoted values). */
const urlAt = (page: Page) => new URL(page.url()).searchParams.get('at')?.replaceAll('"', '') ?? null

test('"my location" shows its street address', { tag: '@critical' }, async ({ page, api }) => {
  await page.goto('/')
  await openTrip(page)
  const start = page.getByRole('button', { name: /^מוצא:/ })
  await expect(start).toHaveText(`המיקום שלי (${SOURCE.address})`)
  const [reverse] = api.callsTo('/api/reverse')
  expect(Number(reverse!.query.get('lat'))).toBeCloseTo(SOURCE.lat, 4)
  expect(Number(reverse!.query.get('lon'))).toBeCloseTo(SOURCE.lon, 4)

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
    await chooseTomorrow(page)
    await expect(mode(page, 'מאוחר יותר')).toHaveAttribute('aria-pressed', 'true')
    await setTime(page, '08:00')
    await chooseDestination(page)

    await expect(routesHeading(page)).toBeVisible()
    expect(sentTimes(api)).toEqual([TOMORROW_0800])
    expect(urlAt(page)).toBe(TOMORROW_0800)
    // from the device's location in Kiryat Ono to the chosen address
    const [planned] = api.callsTo('/api/plan')
    expect(planned!.query.get('from')).toBe(ll(SOURCE))
    expect(planned!.query.get('to')).toBe(ll(DESTINATION))
    await expect(page.getByText(/יוצאים ב־08:00/)).toBeVisible()
    // the trip, opened again on the results, still has the chosen time
    await openTrip(page)
    await expect(mode(page, 'מאוחר יותר')).toHaveAttribute('aria-pressed', 'true')
    await expect(timeParts(page)).toHaveText(['08', '00'])
    await expect(dateParts(page)).toHaveText(['27', '11', '2026'])
    await expect(page.locator('[data-itin]').first().locator('[data-part=when]')).toContainText('08:06')
    // a trip for tomorrow can't have anything live on it
    await expect(page.locator('[data-source=live]')).toHaveCount(0)
  })

  test('switching back to "now" plans for now again', async ({ page, api }) => {
    await page.goto('/')
    await chooseTomorrow(page)
    await setTime(page, '08:00')
    await chooseDestination(page)
    await expect(routesHeading(page)).toBeVisible()

    // no search button: choosing "now" plans again
    await openTrip(page)
    await mode(page, 'עכשיו').click()
    await expect(page.getByRole('group', { name: 'שעת יציאה' })).toHaveCount(0)

    await expect.poll(() => sentTimes(api)).toEqual([TOMORROW_0800, null])
    await expect.poll(() => urlAt(page)).toBeNull()
    await expect(page.getByText(/יוצאים ב־07:00/)).toBeVisible()
  })

  test('"later" starts today, and a time sends today\'s date', async ({ page, api }) => {
    await page.goto('/')
    await openTrip(page)
    await mode(page, 'מאוחר יותר').click()
    await expect(dateParts(page)).toHaveText(['26', '11', '2026'])
    await setTime(page, '18:45')
    await chooseDestination(page)
    await expect(routesHeading(page)).toBeVisible()
    expect(sentTimes(api)).toEqual(['2026-11-26T16:45:00.000Z'])
  })
})

test.describe('the time survives re-planning (case 2)', () => {
  async function planTomorrow(page: Page) {
    await page.goto('/')
    await chooseTomorrow(page)
    await setTime(page, '08:00')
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
    const [first, second] = api.callsTo('/api/plan')
    expect(second!.query.get('from')).toBe(first!.query.get('to'))
  })

  test('reloading the page', async ({ page, api }) => {
    await planTomorrow(page)
    await page.reload()
    await expect(routesHeading(page)).toBeVisible()
    expect(sentTimes(api).at(-1)).toBe(TOMORROW_0800)
    // and the trip panel shows the restored time, not the default
    await openTrip(page)
    await expect(mode(page, 'מאוחר יותר')).toHaveAttribute('aria-pressed', 'true')
    await expect(timeParts(page)).toHaveText(['08', '00'])
  })
})

test.describe('a device that is not on Israel time (case 4)', () => {
  test.use({ timezoneId: 'America/New_York' })

  test('08:00 means 08:00 in Israel', { tag: '@critical' }, async ({ page, api }) => {
    await page.goto('/')
    await chooseTomorrow(page)
    await setTime(page, '08:00')
    await chooseDestination(page)
    await expect(routesHeading(page)).toBeVisible()
    expect(sentTimes(api)).toEqual([TOMORROW_0800])
    await expect(page.getByText(/יוצאים ב־08:00/)).toBeVisible()
  })

  test('a shared link shows the Israel time in the search card', async ({ page }) => {
    await page.goto(`${PLAN_LINK}&at=${TOMORROW_0800}`)
    await expect(routesHeading(page)).toBeVisible()
    await openTrip(page)
    await expect(timeParts(page)).toHaveText(['08', '00'])
  })

  test.describe('just after midnight in Israel, while it is still the previous day in New York', () => {
    // Thursday 00:30 in Israel = Wednesday 17:30 in New York
    test.use({ now: '2026-11-25T22:30:00.000Z' })

    test('"tomorrow" is Friday (Israel\'s tomorrow), not Thursday', async ({ page, api }) => {
      await page.goto('/')
      await chooseTomorrow(page)
      await setTime(page, '08:00')
      await chooseDestination(page)
      await expect(routesHeading(page)).toBeVisible()
      expect(sentTimes(api)).toEqual([TOMORROW_0800])
    })
  })
})
