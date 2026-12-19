// A line's stops show at once from our files; the ride's own stops and times (which wait for Stride) replace them.
import { expect, test } from './fixtures.ts'

const at = (hhmm: string) => new Date(`2026-11-26T${hhmm}:00+02:00`).toISOString()
const stop = (i: number) => ({
  seq: i,
  stop_id: 100 + i,
  code: 5000 + i,
  name: `תחנה ${i}`,
  city: 'תל אביב',
  lat: 32.08 + i / 1000,
  lon: 34.78,
})
const LINE = '/line?ref=987&op=15&mode=bus&name=68&to=%D7%99%D7%A4%D7%95&stop=5002'

test("a line shows its stops from our files before Stride has the ride's @critical", async ({ page, api }) => {
  let releaseRide!: () => void
  const ride = new Promise<void>((r) => (releaseRide = r))
  api.on('lineLocal', () => ({ stops: [1, 2, 3].map(stop), shape: null }))
  api.on('line', async () => {
    await ride // Stride is having a slow minute
    return {
      stops: [1, 2, 3].map((i) => ({ ...stop(i), arrival: at(`07:0${i}`), departure: at(`07:0${i}`), dist: null })),
      shape: null,
    }
  })
  await page.goto(LINE)

  // The stops' own buttons (the one this line was opened from has its timetable open under it, with buttons of its own).
  const stops = page.locator('#sheet [data-seq] > [aria-expanded]')
  await expect(stops).toHaveCount(3)
  await expect(stops.nth(1)).toContainText('תחנה 2')
  await expect(stops.nth(1)).not.toContainText('בעוד')
  expect(api.calls('lineLocal')[0]).toEqual({ lineRef: 987, operatorRef: 15, stop: 5002 })

  releaseRide()
  // The open stop says how soon; its clock time leads its departures.
  await expect(stops.nth(1)).toContainText('בעוד 2 דק׳')
  await expect(page.locator('[data-ride]')).toContainText('07:02')
  await expect(stops).toHaveCount(3)
})
