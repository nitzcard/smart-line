// Case 3: a /plan link (reload, back button, shared link) must plan for the time in the link, not "now".
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { planAt } from './mock-api.ts'
import { DESTINATION, ll, SOURCE } from './places.ts'
import { openTrip } from './trip.ts'

const FROM = ll(SOURCE)
const TO = ll(DESTINATION)
const TOMORROW_0800 = '2026-11-27T06:00:00.000Z' // Friday 08:00 in Israel; the tests run Thursday 07:00

const planLink = (at?: string) => `/plan?from=${FROM}&to=${TO}${at ? `&at=${at}` : ''}`

// Stable hooks from PlanPage (class names are hashed CSS modules, so tests never use them).
const routes = (page: Page) => page.locator('[data-itin]')
const header = (page: Page) => page.getByRole('heading', { name: '7 מסלולים' })

test('a link with a future time plans for that time', { tag: '@critical' }, async ({ page, api }) => {
  api.on('GET /api/plan', ({ query }) => planAt(query.get('time')!, { timetableDate: '2026-11-20' }))
  await page.goto(planLink(TOMORROW_0800))

  await expect(header(page)).toBeVisible()
  const calls = api.callsTo('/api/plan')
  expect(calls).toHaveLength(1)
  expect(calls[0]!.query.get('time')).toBe(TOMORROW_0800)
  expect(calls[0]!.query.get('from')).toBe(FROM)

  await expect(page.getByText(/יוצאים ב־08:00/)).toBeVisible()
  await expect(page.getByText(/הלו״ז של היום הזה עוד לא פורסם/)).toBeVisible()
  // the first (recommended) route boards at 08:06 tomorrow (the recorded plan, moved to the requested time)
  await expect(routes(page).first().locator('[data-part=when]')).toContainText('08:06')
  // nothing on a trip for tomorrow can be "live"
  await expect(page.locator('[data-source=live]')).toHaveCount(0)
})

test('a link without a time plans for now', async ({ page, api }) => {
  await page.goto(planLink())
  await expect(header(page)).toBeVisible()
  expect(api.callsTo('/api/plan')[0]!.query.has('time')).toBe(false)
  await expect(page.getByText(/יוצאים ב־07:00/)).toBeVisible()
  await expect(page.getByText(/הלו״ז של היום הזה/)).toHaveCount(0)
})

test(
  'one plan request, and one history request per route, for the planned trip',
  { tag: '@critical' },
  async ({ page, api }) => {
    await page.goto(planLink(TOMORROW_0800))
    await expect(routes(page)).toHaveCount(7)
    await expect(page.locator('[data-source=loading]')).toHaveCount(0)
    expect(api.callsTo('/api/plan')).toHaveLength(1)
    const asked = api
      .callsTo('/api/insights')
      .map((c) => (c.body as { itinerary: { id: string; leave: string } }).itinerary)
    expect(asked.map((i) => i.id).toSorted()).toEqual(
      planAt(TOMORROW_0800)
        .itineraries.map((i) => i.id)
        .toSorted(),
    )
    // the history is for tomorrow's trip, not today's
    for (const i of asked) expect(i.leave.slice(0, 10)).toBe('2026-11-27')
  },
)

test.describe('a link for a day other than today or tomorrow', () => {
  const dayButtons = (page: Page) => page.getByRole('group', { name: 'מתי יוצאים' }).getByRole('button')

  test('a later day shows its date, not just a time that reads as today', async ({ page, api }) => {
    const WED_0800 = '2026-12-02T06:00:00.000Z' // Wednesday 2.12, 08:00 in Israel
    await page.goto(planLink(WED_0800))
    await expect(header(page)).toBeVisible()
    expect(api.callsTo('/api/plan')[0]!.query.get('time')).toBe(WED_0800)
    // "later", with the link's date in the date field
    await openTrip(page)
    await expect(dayButtons(page)).toHaveCount(2)
    await expect(dayButtons(page).nth(0)).toHaveAttribute('aria-pressed', 'false')
    await expect(dayButtons(page).nth(1)).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('group', { name: 'תאריך יציאה' }).getByRole('spinbutton')).toHaveText([
      '02',
      '12',
      '2026',
    ])
    await expect(page.getByRole('group', { name: 'שעת יציאה' }).getByRole('spinbutton')).toHaveText(['08', '00'])
  })

  // The user's decision: an old link (dated before today) means "leave now".
  test('a link dated before today plans for now', async ({ page, api }) => {
    await page.goto(planLink('2026-11-19T06:00:00.000Z')) // last Thursday 08:00
    await expect(header(page)).toBeVisible()
    expect(api.callsTo('/api/plan')).toHaveLength(1)
    expect(api.callsTo('/api/plan')[0]!.query.has('time')).toBe(false)
    await openTrip(page)
    await expect(
      page.getByRole('group', { name: 'מתי יוצאים' }).getByRole('button', { name: 'עכשיו', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true')
  })

  // ...but an earlier time today is kept, so a plan doesn't jump to "now" while you're looking at it.
  test('an earlier time today keeps its time', async ({ page, api }) => {
    const TODAY_0600 = '2026-11-26T04:00:00.000Z' // an hour before the tests' "now" (07:00)
    await page.goto(planLink(TODAY_0600))
    await expect(header(page)).toBeVisible()
    expect(api.callsTo('/api/plan')[0]!.query.get('time')).toBe(TODAY_0600)
    await expect(page.getByText(/יוצאים ב־06:00/)).toBeVisible()
  })
})

test.describe('a hand-written link with no timezone, on a device in New York', () => {
  test.use({ timezoneId: 'America/New_York' })

  test('reads the time as Israel time, everywhere', async ({ page, api }) => {
    await page.goto(`/plan?from=${FROM}&to=${TO}&at=2026-12-02T08:00`)
    await expect(header(page)).toBeVisible()
    const WED_0800 = '2026-12-02T06:00:00.000Z'
    // the request, the card and the URL all agree on 08:00 Israel time
    expect(api.callsTo('/api/plan')[0]!.query.get('time')).toBe(WED_0800)
    await openTrip(page)
    await expect(page.getByRole('group', { name: 'תאריך יציאה' }).getByRole('spinbutton')).toHaveText([
      '02',
      '12',
      '2026',
    ])
    await expect(page.getByRole('group', { name: 'שעת יציאה' }).getByRole('spinbutton')).toHaveText(['08', '00'])
    await expect.poll(() => new URL(page.url()).searchParams.get('at')?.replaceAll('"', '')).toBe(WED_0800)
  })
})

for (const bad of ['tomorrow', '2026-13-45T99:99Z', '']) {
  test(`an unreadable time (${JSON.stringify(bad)}) plans for now instead of failing`, async ({ page, api }) => {
    await page.goto(`/plan?from=${FROM}&to=${TO}&at=${encodeURIComponent(bad)}`)
    await expect(header(page)).toBeVisible()
    expect(api.callsTo('/api/plan')).toHaveLength(1)
    expect(api.callsTo('/api/plan')[0]!.query.has('time')).toBe(false)
    await expect(page.getByText(/יוצאים ב־07:00/)).toBeVisible()
  })
}
