// Live vehicles can take a while to come: until they come, a small pill on the map says so
// (it takes no room from the sheet), and it goes once they are drawn.
import { expect, test } from './fixtures.ts'
import { OperationError } from './mock-api.ts'

const LINE = '/line?ref=987&op=15&mode=bus&name=68&to=%D7%99%D7%A4%D7%95'

test('the map says it is finding the vehicles until they come @critical', async ({ page, api }) => {
  let release!: () => void
  const slow = new Promise<void>((r) => (release = r))
  api.on('vehicles', async () => {
    await slow
    return [
      {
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

test('a line whose live positions fail says so, and stops looking', async ({ page, api }) => {
  api.on('vehicles', () => {
    throw new OperationError('unavailable')
  })
  await page.goto(LINE)
  await expect(page.locator('#sheet')).toContainText('זמן אמת לא זמין כרגע')
  await expect(page.getByRole('status').filter({ hasText: 'מאתר רכבים' })).toBeHidden()
})
