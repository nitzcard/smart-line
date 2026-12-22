// A stop lists the lines that call there today but not in the next two hours, under the running ones (#23).
import type { Route, StopLine } from '../shared/types.ts'
import { expect, NOW, test } from './fixtures.ts'

const STOP = { id: 1, code: 25609, name: 'אבן גבירול/ארלוזורוב', city: 'תל אביב', lat: 32.08, lon: 34.78 }

const route = (short: string, headsign: string): Route => ({
  mode: 'bus',
  line_ref: Number(short),
  operator_ref: 3,
  short_name: short,
  long_name: headsign,
  headsign,
  agency: 'דן',
  route_type: 3,
  gtfs_route_id: 1000 + Number(short),
})
const running = (short: string, headsign: string, inMin: number): StopLine => ({
  ...route(short, headsign),
  scheduled: [{ time: new Date(Date.parse(NOW) + inMin * 60_000).toISOString(), gtfs_ride_id: 1, seq: 3 }],
  live: [],
  next: null,
  sample_ride_id: 1,
})

test('a stop with no rides soon says so beside its name, with its lines right under it', async ({ page, api }) => {
  api.on('stop', () => ({ stop: STOP, lines: [], live_available: false }))
  api.on('stopLive', () => ({ stop: STOP, lines: [], live_available: false }))
  api.on('stopDayLines', () => [route('189', 'אוניברסיטה')])
  await page.goto('/stop/25609')

  const note = page.getByText('אין נסיעות בקרוב')
  await expect(note).toBeVisible()
  const title = page.getByRole('heading', { name: 'קווים לא פעילים' })
  await expect(title).toBeVisible()
  const gap = (await title.boundingBox())!.y - (await note.boundingBox())!.y
  expect(gap).toBeLessThan(60)
  // The sheet is as high as that, not half the screen.
  await expect.poll(async () => (await page.locator('#sheet').boundingBox())!.height).toBeLessThan(300)
})

test('lines not running now are listed under the running ones, and open', async ({ page, api }) => {
  api.on('stop', () => ({ stop: STOP, lines: [running('24', 'רמת אביב', 5)], live_available: false }))
  api.on('stopDayLines', () => [route('24', 'רמת אביב'), route('189', 'אוניברסיטה')])
  await page.goto('/stop/25609')

  const more = page.getByRole('region', { name: 'קווים לא פעילים' })
  await expect(more).toBeVisible()
  await expect(more.getByRole('link', { name: /אוניברסיטה/ })).toBeVisible()
  // A running line is not listed twice.
  await expect(more.getByRole('link', { name: /רמת אביב/ })).toHaveCount(0)
  await expect(page.getByRole('link', { name: /רמת אביב/ })).toHaveCount(1)

  await more.getByRole('link', { name: /אוניברסיטה/ }).click()
  await expect(page).toHaveURL(/\/line\?ref=189/)
})

test("a line's route variants are one row, running or not (#73)", async ({ page, api }) => {
  const variant = (short: string, ref: number) => ({ ...route(short, 'קרית אונו'), line_ref: ref, gtfs_route_id: ref })
  api.on('stop', () => ({
    stop: STOP,
    lines: [
      { ...running('28', 'קרית אונו', 5), ...variant('28', 281) },
      { ...running('28', 'קרית אונו', 15), ...variant('28', 282) },
    ],
    live_available: false,
  }))
  api.on('stopDayLines', () => [variant('1', 951), variant('1', 952), variant('28', 281), variant('28', 283)])
  await page.goto('/stop/25609')

  const more = page.getByRole('region', { name: 'קווים לא פעילים' })
  await expect(more.getByRole('listitem')).toHaveCount(1)
  await expect(page.getByRole('link', { name: /קרית אונו/ })).toHaveCount(2)
})
