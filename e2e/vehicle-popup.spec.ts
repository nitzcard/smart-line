// Tapping a bus on a line's map opens one label: its line, when it really left against the timetable, and how old its
// position is, counting on.
import { expect, NOW, test } from './fixtures.ts'

// NOW is 07:00 in Israel (05:00Z).
const at = (hhmm: string) => new Date(`2026-11-26T${hhmm}:00+02:00`).toISOString()
const stops = [0, 10, 20].map((min, i) => ({
  seq: i + 1,
  stop_id: 100 + i,
  code: 5000 + i,
  name: `תחנה ${i + 1}`,
  city: 'תל אביב',
  lat: 32.08 + i / 100,
  lon: 34.78,
  arrival: at(`06:${String(min).padStart(2, '0')}`),
  departure: at(`06:${String(min).padStart(2, '0')}`),
  dist: null,
}))
const LINE = '/line?ref=987&op=15&mode=bus&name=68&to=%D7%99%D7%A4%D7%95&ride=1'

const bus = (o = {}) => ({
  ride_id: 0,
  vehicle_ref: '7700',
  lat: 32.0901,
  lon: 34.78,
  bearing: null,
  velocity: null,
  recorded_at: at('06:59'),
  scheduled_start: at('06:35'),
  ...o,
})

test('a tapped bus shows when it left against the timetable, and its age counts on', async ({ page, api }) => {
  api.on('line', () => ({ stops, shape: null }))
  api.on('vehiclesLive', () => [bus()])
  // Stride is slow to say when it left: the rest of the label doesn't wait.
  let answer = () => {}
  const held = new Promise<void>((r) => (answer = r))
  api.on('rideDeparted', async () => {
    await held
    return at('06:38')
  })
  await page.goto(LINE)
  await page.locator('.maplibregl-marker').filter({ hasText: '68' }).click()
  const popup = page.locator('.maplibregl-popup')
  const values = popup.locator('dd')
  await expect(popup.locator('dt')).toHaveText(['יצא', 'תוכנן', 'עודכן', 'מזהה'])
  await expect(values).toHaveText(['…', '06:35', 'לפני 1:00 דק׳', '7700'])
  answer()
  await expect(values).toHaveText(['06:38', '06:35', /^לפני/, '7700'])
  await expect(popup).toContainText('מאחר 3 דק׳')
  // Every value starts at the same place (the right, in Hebrew).
  const rights = await values.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().right)))
  expect(new Set(rights).size).toBe(1)
  await page.clock.setFixedTime(new Date(+new Date(NOW) + 5000))
  await expect(values.nth(2)).toHaveText('לפני 1:05 דק׳')
})

test('one label at a time: the same bus again, another bus, and Escape closes it', async ({ page, api }) => {
  api.on('line', () => ({ stops, shape: null }))
  api.on('vehiclesLive', () => [bus(), bus({ vehicle_ref: '7701', lat: 32.0801, scheduled_start: at('06:50') })])
  await page.goto(LINE)
  const markers = page.locator('.maplibregl-marker').filter({ hasText: '68' })
  const popup = page.locator('.maplibregl-popup')
  await markers.first().click()
  // Stride can't say when it left: only the planned time.
  await expect(popup).toContainText('06:35')
  await expect(popup).not.toContainText('יצא')
  await markers.first().click()
  await expect(popup).toHaveCount(1)
  await markers.last().dispatchEvent('click')
  await expect(popup).toHaveCount(1)
  await expect(popup).toContainText('06:50')
  await page.keyboard.press('Escape')
  await expect(popup).toHaveCount(0)
})
