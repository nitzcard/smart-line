// Live vehicles come from Stride and can take half a minute: until they come, a small pill on the map says so
// (it takes no room from the sheet), and it goes once they are drawn.
import { expect, NOW, test } from './fixtures.ts'

const LINE = '/line?ref=987&op=15&mode=bus&name=68&to=%D7%99%D7%A4%D7%95'

test('the map says it is finding the vehicles until they come @critical', async ({ page, api }) => {
  let release!: () => void
  const slow = new Promise<void>((r) => (release = r))
  api.on('vehicles', async () => {
    await slow
    return [
      {
        ride_id: 1,
        vehicle_ref: '7700',
        lat: 32.08,
        lon: 34.78,
        bearing: 90,
        velocity: 20,
        recorded_at: new Date().toISOString(),
        scheduled_start: new Date().toISOString(),
      },
    ]
  })
  await page.goto(LINE)

  const pill = page.getByRole('status').filter({ hasText: 'מאתר רכבים' })
  await expect(pill).toBeVisible()
  await expect(page.locator('#sheet')).not.toContainText('מאתר רכבים…')

  release()
  await expect(pill).toBeHidden()
  await expect(page.locator('.maplibregl-marker').filter({ hasText: '68' })).toBeVisible()
})

test("the live positions (curlbus) don't wait for Stride's, and replace its old ones @critical", async ({
  page,
  api,
}) => {
  const bus = { ride_id: 0, bearing: null, velocity: null, scheduled_start: '' }
  let release!: () => void
  const slow = new Promise<void>((r) => (release = r))
  api.on('vehicles', async () => {
    await slow
    return [{ ...bus, ride_id: 1, vehicle_ref: '7701', lat: 32.07, lon: 34.77, velocity: 20, recorded_at: NOW }]
  })
  api.on('vehiclesLive', () => [{ ...bus, vehicle_ref: '7700', lat: 32.08, lon: 34.78, recorded_at: NOW }])
  await page.goto(LINE)

  const markers = page.locator('.maplibregl-marker').filter({ hasText: '68' })
  await expect(markers).toHaveCount(1)
  await expect(page.locator('#sheet')).toContainText('רכב אחד עכשיו')
  release()
  // Stride's bus 7701 isn't in the live picture: it is minutes old, so it stays off the map.
  await expect(page.locator('#sheet')).toContainText('ממוצע 20 קמ״ש')
  await expect(markers).toHaveCount(1)
})
