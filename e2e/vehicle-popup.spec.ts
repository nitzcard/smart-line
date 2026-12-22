// Tapping a bus on a line's map says how long it has been on the road since its planned start, and, at a stop of the
// line, how it stands against the timetable there.
import { expect, test } from './fixtures.ts'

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

test('a tapped bus shows its time on the road, departure and lateness, a line each', async ({ page, api }) => {
  api.on('line', () => ({ stops, shape: null }))
  // Left at 06:35 (planned), seen at 06:59 by the second stop, due there at 06:45: 14 minutes late.
  api.on('vehiclesLive', () => [
    {
      ride_id: 0,
      vehicle_ref: '7700',
      lat: 32.0901,
      lon: 34.78,
      bearing: null,
      velocity: null,
      recorded_at: at('06:59'),
      scheduled_start: at('06:35'),
    },
  ])
  await page.goto(LINE)
  await page.locator('.maplibregl-marker').filter({ hasText: '68' }).click()
  const popup = page.locator('.maplibregl-popup')
  // One fact a line, top to bottom.
  await expect(popup.locator('b, span, small')).toHaveText([
    'אוטובוס 68',
    'בדרך 24 דק׳',
    'יציאה 06:35',
    'מאחר 14 דק׳',
    /^עודכן לפני/,
  ])
  const tops = await popup.locator('b, span, small').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top))
  expect(new Set(tops).size).toBe(5)
})
