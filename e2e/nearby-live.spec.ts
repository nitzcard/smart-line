// The stops nearest you say on their own line whether their times are live: checking while curlbus is asked, then
// live, "no bus on its way" when curlbus lists none, or "unavailable" when curlbus fails for the stop. Without live,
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
  const curlbus = new Promise<void>((r) => (answer = r))
  api.on('stopLive', async () => {
    await curlbus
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

test('a nearby stop curlbus fails for says live is unavailable, and shows the timetable', async ({ page, api }) => {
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

test('live times we estimate ourselves say so, on home and on the stop screen', async ({ page, api }) => {
  api.on('stopLive', () => ({ stop: STOP, lines: [line(3)], live_available: true, estimated: true }))
  await page.goto('/')
  const stop = nearby(page).getByRole('link', { name: new RegExp(STOP.name) })
  await expect(stop).toContainText('זמן אמת משוער')
  await page.goto(`/stop/${STOP.code}`)
  await expect(page.locator('#sheet')).toContainText('זמנים משוערים, לפי מיקום האוטובוס')
})

test('the times of all stops flicker in step and stop together, each showing its live minutes at once', async ({
  page,
  api,
}) => {
  const far = { ...STOP, id: 20700, code: 20700, name: 'כיכר רבין' }
  const answer: Record<number, () => void> = {}
  const asked = Object.fromEntries([STOP, far].map((s) => [s.code, new Promise<void>((r) => (answer[s.code] = r))]))
  api.on('nearStops', () => [
    { ...STOP, dist: 40 },
    { ...far, dist: 90 },
  ])
  api.on('stop', async ({ code }) => {
    if (code === far.code) await new Promise((r) => setTimeout(r, 700)) // its rows come up later, mid-fade
    return { stop: code === far.code ? far : STOP, lines: [line(null)], live_available: false }
  })
  api.on('stopLive', async ({ code }) => {
    await asked[code]
    return { stop: code === far.code ? far : STOP, lines: [line(3)], live_available: true }
  })
  await page.goto('/')
  const flickers = page.locator('#sheet [class*=liveFlicker]')
  await expect(flickers).toHaveCount(2)
  const phases = () =>
    flickers.evaluateAll((els) => els.map((el) => el.getAnimations().map((a) => Number(a.startTime) % 1800)))
  await expect.poll(phases).toEqual([[0], [0]])

  answer[STOP.code]!()
  await expect(flickers.first()).toHaveText('3') // live minutes at once, flickering on with the other stop's
  await expect(flickers).toHaveCount(2)
  await page.evaluate(() => {
    const counts: number[] = ((window as unknown as { counts: number[] }).counts = [])
    const count = () => {
      const n = document.querySelectorAll('#sheet [class*=liveFlicker]').length
      if (n !== counts.at(-1)) counts.push(n)
      requestAnimationFrame(count)
    }
    count()
  })
  answer[far.code]!()
  await expect(flickers).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { counts: number[] }).counts)).toEqual([2, 0])
})

test("one slow stop doesn't keep the others flickering for long", async ({ page, api }) => {
  const far = { ...STOP, id: 20700, code: 20700, name: 'כיכר רבין' }
  api.on('nearStops', () => [
    { ...STOP, dist: 40 },
    { ...far, dist: 90 },
  ])
  api.on('stopLive', async ({ code }) => {
    if (code === far.code) await new Promise(() => {})
    return { stop: STOP, lines: [line(3)], live_available: true }
  })
  await page.goto('/')
  const flickers = page.locator('#sheet [class*=liveFlicker]')
  await expect(flickers).toHaveCount(2)
  await expect(flickers).toHaveCount(1)
})
