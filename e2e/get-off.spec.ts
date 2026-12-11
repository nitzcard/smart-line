// "Get off soon": the bell on a line's stop watches the phone's location, and when the rider reaches the stop before,
// the notice says their stop is next (and the phone buzzes). The ✕ stops it.
import { expect, test } from './fixtures.ts'

const at = (hhmm: string) => new Date(`2026-11-26T${hhmm}:00+02:00`).toISOString()
// Stops ~1.1 km apart along a meridian.
const stops = [1, 2, 3, 4].map((i) => ({
  seq: i,
  stop_id: 100 + i,
  code: 5000 + i,
  name: `תחנה ${i}`,
  city: 'תל אביב',
  lat: 32.05 + i / 100,
  lon: 34.78,
  arrival: at(`07:0${i}`),
  departure: at(`07:0${i}`),
  dist: null,
}))
const LINE = '/line?ref=987&op=15&mode=bus&name=68&to=%D7%99%D7%A4%D7%95&ride=1'

test('the bell wakes the rider at the stop before theirs', async ({ page, api, context }) => {
  api.on('line', () => ({ stops, shape: null }))
  await context.setGeolocation({ latitude: stops[0]!.lat, longitude: stops[0]!.lon })
  await page.goto(LINE)
  await page.getByRole('button', { name: /תחנה 4/ }).click()
  const bell = page.getByRole('group', { name: /תחנה 4/ }).getByRole('button', { name: 'להתריע לפני התחנה' })
  await bell.click()
  const notice = page.getByRole('status').filter({ hasText: 'אזמזם לפני התחנה שלך' })
  await expect(notice).toContainText('תחנה 4')
  await expect(notice).toContainText('ק״מ')

  // Riding on: at stop 3, the one before.
  await context.setGeolocation({ latitude: stops[2]!.lat, longitude: stops[2]!.lon })
  await expect(page.getByRole('alert')).toContainText('התחנה שלך הבאה')

  await page.getByRole('button', { name: 'לבטל את ההתראה', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(bell).toHaveAttribute('aria-pressed', 'false')
})
