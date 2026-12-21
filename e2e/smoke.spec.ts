import { expect, test } from './fixtures.ts'
import { favoriteLine, rideStop } from './favorites.ts'
import { SOURCE } from './places.ts'

const near = { id: 1, code: 25609, name: 'רימון', city: 'קריית אונו', lat: SOURCE.lat + 0.002, lon: SOURCE.lon }
const nearer = { id: 2, code: 25610, name: 'לוי אשכול', city: 'קריית אונו', lat: SOURCE.lat + 0.001, lon: SOURCE.lon }
const far = { id: 3, code: 25611, name: 'יפו', city: 'תל אביב', lat: 32.05, lon: 34.76 }

test('home shows my favorite lines under the stop nearest me', { tag: '@critical' }, async ({ page, api }) => {
  await favoriteLine(page, api, [rideStop(near, 1), rideStop(nearer, 2), rideStop(far, 3)])
  await page.goto('/')
  await expect(page.getByText('הקווים שלי בסביבה')).toBeVisible()
  const group = page.getByRole('region', { name: 'לוי אשכול' })
  await expect(group.getByRole('link', { name: /יפו/ })).toHaveAttribute('href', /stop=25610/)
  await expect(page.getByRole('region', { name: 'רימון' })).toHaveCount(0)
  // Our files knew the line: Stride wasn't asked.
  expect(api.calls('line')).toEqual([])
})

test("a starred line our files don't know comes from Stride", async ({ page, api }) => {
  await favoriteLine(page, api, [])
  api.on('line', () => ({ stops: [rideStop(nearer, 1), rideStop(far, 2)], shape: null }))
  await page.goto('/')
  await expect(page.getByRole('region', { name: 'לוי אשכול' }).getByRole('link', { name: /יפו/ })).toBeVisible()
})

test('a line starred at its stop, one direction only, shows on home', async ({ page, api }) => {
  const line = (line_ref: number, headsign: string) => ({
    line_ref,
    operator_ref: 15,
    mode: 'bus' as const,
    short_name: '68',
    long_name: '',
    route_type: 3,
    headsign,
    agency: 'דן',
    live: [],
    scheduled: [],
    next: null,
    sample_ride_id: null,
  })
  api.on('stop', () => ({ stop: nearer, lines: [line(987, 'יפו'), line(988, 'רמת אביב')], live_available: false }))
  api.on('lineStops', () => [rideStop(nearer, 1), rideStop(far, 2)])
  await page.goto('/stop/25610')
  const star = page.getByRole('button', { name: /קו 68 לכיוון יפו/ })
  await star.click()
  await expect(star).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: /לכיוון רמת אביב/ })).toHaveAttribute('aria-pressed', 'false')
  await page.goto('/')
  const group = page.getByRole('region', { name: 'לוי אשכול' })
  await expect(group.getByRole('link', { name: /יפו/ })).toBeVisible()
  await expect(group.getByRole('link', { name: /רמת אביב/ })).toHaveCount(0)
})

test('home shows the nearest stops with their next lines, each opening its stop or line', async ({
  page,
  api,
  now,
}) => {
  const at = (min: number) => new Date(+new Date(now) + min * 60_000).toISOString()
  api.on('stop', ({ code }) => ({
    stop: { id: code, code, name: `תחנה ${code}`, city: 'תל אביב יפו', lat: 32.08, lon: 34.78 },
    lines: [
      {
        line_ref: code,
        operator_ref: 5,
        mode: 'bus' as const,
        short_name: String(code % 100),
        long_name: '',
        route_type: 3,
        headsign: `יעד ${code}`,
        agency: 'דן',
        live: [],
        scheduled: [{ time: at(7), gtfs_ride_id: 1, seq: 3 }],
        next: at(7),
        sample_ride_id: 1,
      },
    ],
    live_available: false,
  }))
  await page.goto('/')
  await expect(page.getByText('תחנות קרובות')).toBeVisible()
  // The two nearest (near.json): both sides of the street, by their own names, each with its line.
  const stops = page.getByRole('region', { name: 'אבן גבירול/ארלוזורוב' })
  await expect(stops).toHaveCount(2)
  await expect(stops.nth(0).getByRole('link', { name: /יעד 20700/ })).toHaveAttribute('href', /stop=20700/)
  await expect(stops.nth(1).getByRole('link', { name: /יעד 20699/ })).toBeVisible()
  await expect(stops.nth(0).getByRole('link', { name: /אבן גבירול/ })).toHaveAttribute('href', '/stop/20700')
})

test('home with no favorite lines says how to get some', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('סמנו קו בכוכב')).toBeVisible()
})

test('an unknown address goes back to home', async ({ page }) => {
  await page.goto('/no/such/page')
  await expect(page).toHaveURL(/\/$/)
})
