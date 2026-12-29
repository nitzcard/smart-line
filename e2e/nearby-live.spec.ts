// The stops nearest you say on their own line whether their times are live: checking while they are asked, then
// live, "no bus on its way" when there is none, or "unavailable" when they can't be had. Without live,
// the rows show the timetable.
import type { Page } from '@playwright/test'
import type { StopLine } from '../shared/types.ts'
import { expect, NOW, test } from './fixtures.ts'
import { OperationError } from './mock-api.ts'
import { SOURCE } from './places.ts'

const STOP = { id: 20699, code: 20699, name: 'אבן גבירול/ארלוזורוב', city: 'תל אביב', lat: SOURCE.lat, lon: SOURCE.lon }

const at = (min: number) => new Date(+new Date(NOW) + min * 60_000).toISOString()

const line = (live: number | null): StopLine => ({
  mode: 'bus',
  line_ref: 22826,
  operator_ref: 5,
  short_name: '24',
  long_name: '',
  headsign: 'רמת אביב',
  agency: 'דן',
  route_type: 3,
  scheduled: live == null ? [{ time: at(6), gtfs_ride_id: 1, seq: 3 }] : [],
  live: live == null ? [] : [{ eta: at(live), vehicle_ref: 'v', lat: 0, lon: 0 }],
  next: null,
  sample_ride_id: null,
})

const nearby = (page: Page) => page.locator('#sheet section[data-nearby]')

test.beforeEach(async ({ page, api }) => {
  await page.context().setGeolocation({ latitude: SOURCE.lat, longitude: SOURCE.lon })
  api.on('nearStops', () => [{ ...STOP, dist: 40 }])
  api.on('stop', () => ({ stop: STOP, lines: [line(null)], live_available: false }))
})

test('a nearby stop says it is checking live times, then shows them live @critical', async ({ page, api }) => {
  let answer!: () => void
  const siri = new Promise<void>((r) => (answer = r))
  api.on('stopLive', async () => {
    await siri
    return { stop: STOP, lines: [line(3)], live_available: true }
  })
  await page.goto('/')

  const stop = nearby(page).getByRole('link', { name: new RegExp(STOP.name) })
  await expect(stop).toContainText('בודק זמן אמת…')
  await expect(nearby(page).getByRole('link', { name: /רמת אביב/ })).toContainText('לפי הלו״ז')

  answer()
  await expect(stop).toContainText('בזמן אמת')
  await expect(nearby(page).getByRole('link', { name: /רמת אביב/ })).toContainText('בזמן אמת')
})

test('a nearby stop with no live arrivals says so instead of looking like it is still loading', async ({
  page,
  api,
}) => {
  api.on('stopLive', () => ({ stop: STOP, lines: [], live_available: false }))
  await page.goto('/')
  await expect(nearby(page).getByRole('link', { name: new RegExp(STOP.name) })).toContainText('אין רכב בדרך')
  await expect(nearby(page).getByRole('link', { name: /רמת אביב/ })).toContainText('לפי הלו״ז')
})

test('a nearby stop whose live times fail says live is unavailable, and shows the timetable', async ({ page, api }) => {
  api.on('stopLive', () => {
    throw new OperationError('unavailable')
  })
  await page.goto('/')
  await expect(nearby(page).getByRole('link', { name: new RegExp(STOP.name) })).toContainText('זמן אמת לא זמין כרגע')
  await expect(nearby(page).getByRole('link', { name: /רמת אביב/ })).toContainText('לפי הלו״ז')
})

test('a nearby stop with no rides is one line: its name and "no rides soon"', async ({ page, api }) => {
  api.on('stop', () => ({ stop: STOP, lines: [], live_available: false }))
  api.on('stopLive', () => ({ stop: STOP, lines: [], live_available: false }))
  await page.goto('/')
  await expect(nearby(page).getByRole('link', { name: new RegExp(STOP.name) })).toContainText('אין נסיעות בקרוב')
  expect((await nearby(page).boundingBox())!.height).toBeLessThan(48)
})

test('each stop shows live minutes as soon as its answer arrives', async ({ page, api }) => {
  const far = { ...STOP, id: 20700, code: 20700, name: 'כיכר רבין' }
  const answer: Record<number, () => void> = {}
  const asked = Object.fromEntries([STOP, far].map((s) => [s.code, new Promise<void>((r) => (answer[s.code] = r))]))
  api.on('nearStops', () => [
    { ...STOP, dist: 40 },
    { ...far, dist: 90 },
  ])
  api.on('stop', async ({ code }) => {
    if (code === far.code) await new Promise((r) => setTimeout(r, 700))
    return { stop: code === far.code ? far : STOP, lines: [line(null)], live_available: false }
  })
  api.on('stopLive', async ({ code }) => {
    await asked[code]
    return { stop: code === far.code ? far : STOP, lines: [line(3)], live_available: true }
  })
  await page.goto('/')

  const checking = nearby(page).getByText('בודק זמן אמת…', { exact: true })
  await expect(checking).toHaveCount(2)
  await expect(page.locator('#sheet [class*=liveFlicker]')).toHaveCount(0)
  answer[STOP.code]!()
  await expect(checking).toHaveCount(1)
  await expect(nearby(page).getByText('3', { exact: true })).toHaveCount(1)
  answer[far.code]!()
  await expect(checking).toHaveCount(0)
})
