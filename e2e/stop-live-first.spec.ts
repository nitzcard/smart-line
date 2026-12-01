// A stop's live arrivals show at once; the full list (which waits for Stride's timetable) replaces them later.
import type { StopLine } from '../shared/types.ts'
import { expect, test } from './fixtures.ts'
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
