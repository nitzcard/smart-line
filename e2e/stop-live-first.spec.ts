// A stop's live arrivals show at once; the full list (which waits for Stride's timetable) replaces them later.
import type { StopLine } from '../shared/types.ts'
import { NOW, expect, test } from './fixtures.ts'
import { OperationError } from './mock-api.ts'

const STOP = { id: 1, code: 25609, name: 'אבן גבירול/ארלוזורוב', city: 'תל אביב', lat: 32.08, lon: 34.78 }

const line = (short: string, headsign: string, etaMin: number | null): StopLine => ({
  mode: 'bus',
  line_ref: Number(short),
  operator_ref: 3,
  short_name: short,
  long_name: headsign,
  headsign,
  agency: 'דן',
  route_type: 3,
  scheduled: [],
  live:
    etaMin == null
      ? []
      : [{ eta: new Date(Date.now() + etaMin * 60_000).toISOString(), vehicle_ref: 'v', lat: 0, lon: 0 }],
  next: null,
  sample_ride_id: null,
})

test('a stop shows its live lines before the timetable arrives @critical', async ({ page, api }) => {
  let releaseTimetable!: () => void
  const timetable = new Promise<void>((r) => (releaseTimetable = r))
  api.on('stopLive', () => ({ stop: STOP, lines: [line('24', 'רמת אביב', 4)], live_available: true }))
  api.on('stop', async () => {
    await timetable // Stride is having a slow minute
    return { stop: STOP, lines: [line('24', 'רמת אביב', null), line('25', 'בת ים', null)], live_available: false }
  })
  await page.goto('/stop/25609')

  await expect(page.getByRole('heading', { name: STOP.name })).toBeVisible()
  await expect(page.getByRole('link', { name: /רמת אביב/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /בת ים/ })).toHaveCount(0)

  releaseTimetable()
  await expect(page.getByRole('link', { name: /בת ים/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /רמת אביב/ })).toBeVisible()
})

test('when Stride is down and there are no live arrivals, the stop says so in plain words', async ({ page, api }) => {
  api.on('stop', () => {
    throw new OperationError('stride')
  })
  api.on('stopLive', () => ({ stop: STOP, lines: [], live_available: false }))
  await page.goto('/stop/25609')
  await expect(page.getByText('Stride, מאגר התחבורה הפתוח, לא ענה')).toBeVisible()
  await expect(page.getByText('Failed to fetch')).toHaveCount(0)
})

test('while live times are still asked, the timetable minutes say they are being checked', async ({ page, api }) => {
  let releaseLive!: () => void
  const asked = new Promise<void>((r) => (releaseLive = r))
  const sched = (min: number) => [
    { time: new Date(Date.parse(NOW) + min * 60_000).toISOString(), gtfs_ride_id: 1, seq: 1 },
  ]
  api.on('stop', () => ({
    stop: STOP,
    lines: [{ ...line('24', 'רמת אביב', null), scheduled: sched(7) }],
    live_available: false,
  }))
  api.on('stopLive', async () => {
    await asked // the live answer takes its time
    return { stop: STOP, lines: [], live_available: false }
  })
  await page.goto('/stop/25609')
  const row = page.getByRole('link', { name: /רמת אביב/ })
  await expect(row).toContainText('בודק זמן אמת')
  releaseLive()
  await expect(row).not.toContainText('בודק זמן אמת')
})

test('the vehicles after the next one are always in minutes, an hour or more away too', async ({ page, api }) => {
  const scheduled = [20, 74, 95].map((min) => ({
    time: new Date(Date.parse(NOW) + min * 60_000).toISOString(),
    gtfs_ride_id: min,
    seq: 1,
  }))
  api.on('stop', () => ({ stop: STOP, lines: [{ ...line('24', 'רמת אביב', null), scheduled }], live_available: false }))
  api.on('stopLive', () => ({ stop: STOP, lines: [], live_available: false }))
  await page.goto('/stop/25609')
  await expect(page.getByRole('link', { name: /רמת אביב/ })).toContainText('הבא: 74, 95')
})

test('live times that fail keep flickering through a second try, then settle once on the timetable', async ({
  page,
  api,
}) => {
  test.setTimeout(45_000)
  let tries = 0
  let works = false
  api.on('stop', () => ({
    stop: STOP,
    lines: [
      {
        ...line('24', 'רמת אביב', null),
        scheduled: [{ time: new Date(Date.parse(NOW) + 7 * 60_000).toISOString(), gtfs_ride_id: 1, seq: 1 }],
      },
    ],
    live_available: false,
  }))
  api.on('stopLive', async () => {
    tries++
    await new Promise((r) => setTimeout(r, 500)) // long enough to see a flicker at each try, if there were one
    if (!works) throw new OperationError('unavailable')
    const live = [{ eta: new Date(Date.parse(NOW) + 5 * 60_000).toISOString(), vehicle_ref: 'v', lat: 0, lon: 0 }]
    return { stop: STOP, lines: [{ ...line('24', 'רמת אביב', null), live }], live_available: true }
  })
  await page.goto('/stop/25609')
  const row = page.getByRole('link', { name: /רמת אביב/ })
  const sheet = page.locator('#sheet')
  // Every change of the row between "checking" and not, from the first look on.
  await expect(row).toContainText('בודק זמן אמת')
  await row.evaluate((el) => {
    const seen: boolean[] = ((window as unknown as { seen: boolean[] }).seen = [true])
    new MutationObserver(() => {
      const now = !!el.textContent?.includes('בודק זמן אמת')
      if (now !== seen.at(-1)) seen.push(now)
    }).observe(el, { subtree: true, childList: true, characterData: true })
  })
  await expect(sheet).toContainText('זמן אמת לא זמין כרגע')
  expect(tries).toBe(2)

  works = true
  await expect(row).toContainText('5', { timeout: 15_000 })
  await expect(sheet).not.toContainText('זמן אמת לא זמין כרגע')
  // Flickering, then settled: the quiet tries after that never bring the flicker back.
  expect(await page.evaluate(() => (window as unknown as { seen: boolean[] }).seen)).toEqual([true, false])
  expect(tries).toBe(3)
})
