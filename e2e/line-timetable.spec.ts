// Tapping a stop on a line shows that line's next departures there; "show all" opens the whole day, the next marked.
import { expect, test } from './fixtures.ts'

// NOW is 07:00 in Israel (05:00Z).
const at = (hhmm: string) => new Date(`2026-11-26T${hhmm}:00+02:00`).toISOString()
const stops = [1, 2, 3].map((i) => ({
  seq: i,
  stop_id: 100 + i,
  code: 5000 + i,
  name: `תחנה ${i}`,
  city: 'תל אביב',
  lat: 32.08 + i / 1000,
  lon: 34.78,
  arrival: at(`07:0${i}`),
  departure: at(`07:0${i}`),
  dist: null,
}))
const LINE = '/line?ref=987&op=15&mode=bus&name=68&to=%D7%99%D7%A4%D7%95&ride=1'

test('tapping a stop shows the line’s timetable there', async ({ page, api }) => {
  api.on('line', () => ({ stops, shape: null }))
  api.on('timetable', () => ({
    times: ['06:50', '07:10', '07:30', '08:05', '23:55', '00:20']
      .map(at)
      .map((t, i) => (i === 5 ? at('00:20').replace('26', '27') : t)),
  }))
  // The live estimate comes from the stop's live arrivals, a separate answer.
  api.on('stopLive', () => ({
    stop: { id: 102, code: 5002, name: 'תחנה 2', city: 'תל אביב', lat: 32.082, lon: 34.78 },
    lines: [
      {
        mode: 'bus',
        line_ref: 987,
        operator_ref: 15,
        short_name: '68',
        long_name: 'יפו',
        headsign: 'יפו',
        agency: '',
        route_type: 3,
        scheduled: [],
        live: [{ eta: at('07:12'), vehicle_ref: 'v', lat: 0, lon: 0 }],
        next: at('07:12'),
        sample_ride_id: null,
      },
    ],
    live_available: true,
  }))
  await page.goto(LINE)
  await expect(page.getByRole('group', { name: /לוח זמנים/ })).toHaveCount(0)

  await page.getByRole('button', { name: /תחנה 2/ }).click()
  const call = api.calls('timetable')[0]!
  expect(call).toEqual({ lineRef: 987, operatorRef: 15, stop: 5002 })

  const table = page.getByRole('group', { name: 'לוח זמנים בתחנה תחנה 2' })
  await expect(table).toBeVisible()
  // the 07:10 bus is running for 07:12: the real time is shown (in green) with the scheduled one small beneath
  const live = table.getByRole('listitem').filter({ hasText: '07:12' })
  await expect(live).toContainText('07:10')
  await expect(live).toHaveClass(/real/)
  // 06:50 is already gone, so that live departure is the highlighted "next" one, and only the next four show
  await expect(table.locator('[data-next]')).toContainText('07:12')
  await expect(table.getByRole('listitem')).toHaveCount(4)
  await expect(table.getByRole('listitem').first()).toContainText('07:12')

  // "show all": the whole day in a dialog, gone ones included and after-midnight departures last
  await table.getByRole('button', { name: 'הצג הכל' }).click()
  const day = page.getByRole('dialog', { name: 'לוח זמנים בתחנה תחנה 2' })
  await expect(day.getByRole('listitem')).toHaveCount(6)
  await expect(day.locator('[data-next]')).toContainText('07:12')
  await expect(day.getByRole('listitem').last()).toHaveText('00:20')
  await page.keyboard.press('Escape')
  await expect(day).toHaveCount(0)

  // tapping it again closes it
  await page.getByRole('button', { name: /תחנה 2/ }).click()
  await expect(table).toHaveCount(0)
})

test('the departure the row already shows isn’t repeated under it', async ({ page, api }) => {
  api.on('line', () => ({ stops, shape: null }))
  api.on('timetable', () => ({ times: ['07:01', '07:20', '07:40'].map(at) }))
  await page.goto(LINE)
  await page.getByRole('button', { name: /תחנה 1/ }).click()
  const table = page.getByRole('group', { name: 'לוח זמנים בתחנה תחנה 1' })
  // the row says 07:01 (this ride); under it, only the ones after
  await expect(table.getByRole('listitem')).toHaveText(['07:20', '07:40'])
})

test('the ride on screen shows live, in green, on its own row once the stop’s live arrivals have it', async ({
  page,
  api,
}) => {
  api.on('line', () => ({ stops, shape: null }))
  api.on('timetable', () => ({ times: ['07:01', '07:20', '07:40'].map(at) }))
  api.on('stopLive', () => ({
    stop: { id: 101, code: 5001, name: 'תחנה 1', city: 'תל אביב', lat: 32.081, lon: 34.78 },
    lines: [
      {
        mode: 'bus',
        line_ref: 987,
        operator_ref: 15,
        short_name: '68',
        long_name: 'יפו',
        headsign: 'יפו',
        agency: '',
        route_type: 3,
        scheduled: [],
        live: [{ eta: at('07:03'), vehicle_ref: 'v', lat: 0, lon: 0 }],
        next: at('07:03'),
        sample_ride_id: null,
      },
    ],
    live_available: true,
  }))
  await page.goto(LINE)
  const row = page.getByRole('button', { name: /תחנה 1/ })
  await row.click()
  // this ride (07:01 by the timetable) is due 07:03: the row says so, live, with the planned time struck out
  await expect(row).toContainText('07:03')
  await expect(row).toContainText('בזמן אמת')
  await expect(row.locator('s')).toHaveText('07:01')
  // and the strip under it still leaves this ride out
  await expect(page.getByRole('group', { name: 'לוח זמנים בתחנה תחנה 1' }).getByRole('listitem')).toHaveText([
    '07:20',
    '07:40',
  ])
})

test('a late ride keeps its own live time, by its bus on the map, though the next departure is nearer (#48)', async ({
  page,
  api,
}) => {
  api.on('line', () => ({ stops, shape: null }))
  api.on('timetable', () => ({ times: ['07:01', '07:20', '07:40'].map(at) }))
  // This ride's bus (it started 07:01) runs 15 min late: due 07:16, nearer the 07:20 departure than its own.
  api.on('vehiclesLive', () => [
    {
      ride_id: 0,
      vehicle_ref: 'late',
      lat: 32.0805,
      lon: 34.78,
      bearing: null,
      velocity: null,
      recorded_at: at('06:59'),
      scheduled_start: at('07:01'),
    },
  ])
  api.on('stopLive', () => ({
    stop: { id: 101, code: 5001, name: 'תחנה 1', city: 'תל אביב', lat: 32.081, lon: 34.78 },
    lines: [
      {
        mode: 'bus',
        line_ref: 987,
        operator_ref: 15,
        short_name: '68',
        long_name: 'יפו',
        headsign: 'יפו',
        agency: '',
        route_type: 3,
        scheduled: [],
        live: [{ eta: at('07:16'), vehicle_ref: 'late', lat: 0, lon: 0 }],
        next: at('07:16'),
        sample_ride_id: null,
      },
    ],
    live_available: true,
  }))
  await page.goto(LINE)
  const row = page.getByRole('button', { name: /תחנה 1/ })
  await row.click()
  await expect(row).toContainText('07:16')
  await expect(row).toContainText('בזמן אמת')
  await expect(row.locator('s')).toHaveText('07:01')
  // the 07:20 departure isn't given this bus's time
  const table = page.getByRole('group', { name: 'לוח זמנים בתחנה תחנה 1' })
  await expect(table.getByRole('listitem')).toHaveText(['07:20', '07:40'])
})

test('the stop the ride’s bus is at, and the ones after it, show live times with its delay (#53, #55)', async ({
  page,
  api,
}) => {
  api.on('line', () => ({ stops, shape: null }))
  // This ride's bus (it started 07:01) stands at stop 2 at 07:07, 5 min late; the stops' arrivals don't list it.
  api.on('vehiclesLive', () => [
    {
      ride_id: 0,
      vehicle_ref: 'mine',
      lat: 32.0821,
      lon: 34.78,
      bearing: null,
      velocity: null,
      recorded_at: at('07:07'),
      scheduled_start: at('07:01'),
    },
  ])
  await page.goto(LINE)
  const row = (n: number) => page.getByRole('button', { name: new RegExp(`תחנה ${n}`) })
  await expect(row(2)).toContainText('07:07')
  await expect(row(2)).toContainText('בזמן אמת')
  await expect(row(3)).toContainText('07:08')
  await expect(row(3)).toContainText('בזמן אמת')
  // the stop it has passed keeps its planned time
  await expect(row(1)).toContainText('07:01')
  await expect(row(1)).not.toContainText('בזמן אמת')
})

test('a late bus of an earlier ride standing at the open stop shows its time, though the stop’s arrivals drop it (#59)', async ({
  page,
  api,
}) => {
  api.on('line', () => ({ stops, shape: null }))
  api.on('timetable', () => ({ times: ['06:52', '07:02', '07:22'].map(at) }))
  // The 06:51 ride's bus is at stop 2 now (07:00), 8 min late; the stop's live arrivals no longer list it.
  api.on('vehiclesLive', () => [
    {
      ride_id: 0,
      vehicle_ref: 'early',
      lat: 32.082,
      lon: 34.78,
      bearing: null,
      velocity: null,
      recorded_at: at('07:00'),
      scheduled_start: at('06:51'),
    },
  ])
  await page.goto(LINE)
  await page.getByRole('button', { name: /תחנה 2/ }).click()
  const table = page.getByRole('group', { name: 'לוח זמנים בתחנה תחנה 2' })
  const live = table.getByRole('listitem').first()
  await expect(live).toContainText('07:00')
  await expect(live).toContainText('בזמן אמת')
  await expect(live.locator('s')).toHaveText('06:52')
})

test('an empty or failed timetable says so', async ({ page, api }) => {
  api.on('line', () => ({ stops, shape: null }))
  await page.goto(LINE)
  await page.getByRole('button', { name: /תחנה 1/ }).click()
  await expect(page.getByText('אין יציאות של הקו מהתחנה הזו היום')).toBeVisible()
})

test('a line opened from a stop opens that stop’s timetable, in view', async ({ page, api }) => {
  const many = Array.from({ length: 30 }, (_, k) => ({
    ...stops[0]!,
    seq: k + 1,
    code: 6000 + k,
    name: `עצירה ${k + 1}`,
  }))
  api.on('line', () => ({ stops: many, shape: null }))
  api.on('timetable', () => ({ times: ['07:20', '07:40'].map(at) }))
  await page.goto(`${LINE}&stop=6019`)
  const row = page.getByRole('button', { name: /עצירה 20/ })
  await expect(row).toHaveAttribute('aria-expanded', 'true')
  const table = page.getByRole('group', { name: 'לוח זמנים בתחנה עצירה 20' })
  await expect(table.getByRole('listitem')).toHaveText(['07:20', '07:40'])
  await expect(row).toBeInViewport()
  expect(api.calls('timetable')).toEqual([{ lineRef: 987, operatorRef: 15, stop: 6019 }])

  // tapping it closes it, as any open stop
  await row.click()
  await expect(table).toHaveCount(0)
})

test('the opened stop stays in view when the ride’s own stops replace our files’ later', async ({ page, api }) => {
  const mk = (k: number, seq: number) => ({
    ...stops[0]!,
    seq,
    stop_id: 100 + k,
    code: 6000 + k,
    name: `עצירה ${k + 1}`,
  })
  const local = Array.from({ length: 30 }, (_, k) => mk(k, k + 1))
  // the ride numbers its stops differently and has two more at the start
  const ride = Array.from({ length: 32 }, (_, k) => mk(k - 2, k + 1))
  api.on('lineLocal', () => ({ stops: local, shape: null }))
  api.on('line', async () => {
    await new Promise((r) => setTimeout(r, 800))
    return { stops: ride, shape: null }
  })
  api.on('timetable', () => ({ times: ['07:20', '07:40'].map(at) }))
  await page.goto(`${LINE}&stop=6019`)
  const row = page.getByRole('button', { name: /עצירה 20/ })
  await expect(row).toHaveAttribute('aria-expanded', 'true')
  await expect(row).toBeInViewport()
  await page.waitForTimeout(1500)
  await expect(row).toHaveAttribute('aria-expanded', 'true')
  await expect(row).toBeInViewport()
  await expect(page.getByRole('group', { name: 'לוח זמנים בתחנה עצירה 20' })).toBeInViewport()
})
