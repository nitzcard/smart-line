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
  await page.goto(LINE)
  await expect(page.getByRole('group', { name: /לוח זמנים/ })).toHaveCount(0)

  await page.getByRole('button', { name: /תחנה 2/ }).click()
  const call = api.calls('timetable')[0]!
  expect(call).toEqual({ lineRef: 987, operatorRef: 15, stop: 5002 })

  const table = page.getByRole('group', { name: 'לוח זמנים בתחנה תחנה 2' })
  await expect(table).toBeVisible()
  // 06:50 is already gone, so 07:10 is the highlighted "next" one, and only the ones in the next two hours show, in minutes
  await expect(table.locator('[data-next]')).toHaveText('10')
  await expect(table.getByRole('listitem')).toHaveText(['10', '30', '65 דק׳'])

  // "show all": the whole day in a dialog, gone ones included and after-midnight departures last
  await table.getByRole('button', { name: 'הצג הכל' }).click()
  const day = page.getByRole('dialog', { name: 'לוח זמנים בתחנה תחנה 2' })
  await expect(day.getByRole('listitem')).toHaveCount(6)
  await expect(day.locator('[data-next]')).toContainText('07:10')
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
  // the row says 1 min (this ride); under it, only the ones after
  await expect(table.getByRole('listitem')).toHaveText(['20', '40 דק׳'])
})

const busAt = (vehicle_ref: string, stop: number, recorded: string, start: string) => ({
  ride_id: 0,
  vehicle_ref,
  lat: 32.08 + stop / 1000,
  lon: 34.78,
  bearing: null,
  velocity: null,
  recorded_at: at(recorded),
  scheduled_start: at(start),
})

test('the followed bus shows live, in green, on the open stop’s row, and the strip leaves its departure out', async ({
  page,
  api,
}) => {
  api.on('line', () => ({ stops, shape: null }))
  api.on('timetable', () => ({ times: ['07:01', '07:20', '07:40'].map(at) }))
  // The 07:01 ride's bus is at stop 1 at 07:03: 2 min late.
  api.on('vehiclesLive', () => [busAt('v', 1, '07:03', '07:01')])
  await page.goto(LINE)
  const row = page.getByRole('button', { name: /תחנה 1/ })
  await row.click()
  // The open row says how soon (now is 07:00); clock times are only in the whole day.
  await expect(row).toContainText('בעוד 3 דק׳')
  await expect(row).toContainText('בזמן אמת')
  const table = page.getByRole('group', { name: 'לוח זמנים בתחנה תחנה 1' })
  await expect(table).not.toContainText(':0')
  await expect(table.getByRole('listitem')).toHaveText(['20', '40 דק׳'])
})

test('a late bus keeps its own ride’s time, though the next departure is nearer (#48)', async ({ page, api }) => {
  api.on('line', () => ({ stops, shape: null }))
  api.on('timetable', () => ({ times: ['07:01', '07:20', '07:40'].map(at) }))
  // The 07:01 ride's bus is at stop 1 at 07:16: 15 min late, nearer the 07:20 departure than its own.
  api.on('vehiclesLive', () => [busAt('late', 1, '07:16', '07:01')])
  await page.goto(LINE)
  const row = page.getByRole('button', { name: /תחנה 1/ })
  await row.click()
  await expect(row).toContainText('בעוד 16 דק׳')
  // the 07:20 departure isn't given this bus's time
  const table = page.getByRole('group', { name: 'לוח זמנים בתחנה תחנה 1' })
  await expect(table.getByRole('listitem')).toHaveText(['20', '40 דק׳'])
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
  // stops still ahead say how soon (#69)
  await expect(row(2)).toContainText('בעוד 7 דק׳')
  await expect(row(2)).toContainText('בזמן אמת')
  await expect(row(3)).toContainText('בעוד 8 דק׳')
  await expect(row(3)).toContainText('בזמן אמת')
  // the stop it has passed keeps its planned clock time
  await expect(row(1)).toContainText('07:01')
  await expect(row(1)).not.toContainText('בזמן אמת')
})

test('the stop list follows the bus nearest the open stop; the strip shows the next bus on the map, live (#59, #66)', async ({
  page,
  api,
}) => {
  api.on('line', () => ({ stops, shape: null }))
  api.on('timetable', () => ({ times: ['06:52', '07:02', '07:22'].map(at) }))
  api.on('vehiclesLive', () => [
    // The 06:51 ride's bus is at stop 2 now (07:00), 8 min late: the row's.
    busAt('early', 2, '07:00', '06:51'),
    // The 06:58 ride's bus is at stop 1, 2 min late: due at stop 2 at 07:01, the 07:02 departure.
    busAt('next', 1, '07:00', '06:58'),
  ])
  await page.goto(LINE)
  const row = page.getByRole('button', { name: /תחנה 2/ })
  await row.click()
  await expect(row).toContainText('עכשיו')
  const table = page.getByRole('group', { name: 'לוח זמנים בתחנה תחנה 2' })
  const live = table.getByRole('listitem').first()
  await expect(live).toContainText('1')
  await expect(live).toContainText('בזמן אמת')
})

test('tapping a bus on the map makes the stop list follow it, ringed on the map (#66)', async ({ page, api }) => {
  await page.route('https://tiles.openfreemap.org/styles/**', (r) =>
    r.fulfill({ json: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background' }] } }),
  )
  api.on('line', () => ({ stops, shape: null }))
  api.on('vehiclesLive', () => [busAt('a', 3, '07:00', '06:57'), busAt('b', 1, '07:04', '07:01')])
  await page.goto(LINE)
  const row = (n: number) => page.getByRole('button', { name: new RegExp(`תחנה ${n}`) })
  // With no stop of yours, the shown ride's own bus (b, 3 min late at stop 1)
  await expect(row(2)).toContainText('בעוד 5 דק׳')
  const followed = page.locator('[class*="followed"]')
  await expect(followed).toHaveCount(1)
  // bus a: the 06:57 ride, at stop 3 at 07:00, 1 min late; the stops before it show its planned times
  await page.locator('[class*="vehicle_"]').nth(0).click()
  await expect(row(3)).toContainText('עכשיו')
  await expect(row(3)).toContainText('בזמן אמת')
  await expect(row(1)).toContainText('06:57')
  await expect(row(1)).not.toContainText('בזמן אמת')
})

test('with nothing in the next two hours, how long until the next one; clock times only in "show all"', async ({
  page,
  api,
}) => {
  api.on('line', () => ({ stops, shape: null }))
  api.on('timetable', () => ({ times: ['07:01', '10:20', '11:20'].map(at) }))
  await page.goto(LINE)
  await page.getByRole('button', { name: /תחנה 1/ }).click()
  const table = page.getByRole('group', { name: 'לוח זמנים בתחנה תחנה 1' })
  await expect(table.getByRole('listitem')).toHaveText(['3 שע׳ 20 דק׳'])
  await table.getByRole('button', { name: 'הצג הכל' }).click()
  await expect(page.getByRole('dialog').getByRole('listitem')).toHaveText(['07:01', '10:20', '11:20'])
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
  await expect(table.getByRole('listitem')).toHaveText(['20', '40 דק׳'])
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

test('the open stop gives the stop list’s own live minutes, though no bus is on the map yet', async ({ page, api }) => {
  api.on('line', () => ({ stops, shape: null }))
  api.on('timetable', () => ({ times: ['07:01', '07:20', '07:40'].map(at) }))
  // curlbus has the 07:01 ride's bus due at stop 1 at 07:05, but no fresh position for it: the map has no bus.
  api.on('stopLive', () => ({
    stop: { id: 101, code: 5001, name: 'תחנה 1', city: 'תל אביב', lat: 32.081, lon: 34.78 },
    lines: [{ line_ref: 987, live: [{ eta: at('07:05'), vehicle_ref: 'v', lat: 0, lon: 0 }] } as never],
    live_available: true,
  }))
  await page.goto(LINE)
  const row = page.getByRole('button', { name: /תחנה 1/ })
  await row.click()
  await expect(row).toContainText('בעוד 5 דק׳')
  await expect(row).toContainText('בזמן אמת')
})
