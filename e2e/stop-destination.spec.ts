import { expect, test } from './fixtures.ts'

const stop = { id: 2, code: 31596, name: 'עירייה/אליהו סעדון', city: 'אור יהודה', lat: 32.03, lon: 34.85 }
const line = (line_ref: number, headsign: string, to_city?: string) => ({
  line_ref,
  operator_ref: 15,
  mode: 'bus' as const,
  short_name: String(line_ref),
  long_name: '',
  route_type: 3,
  headsign,
  to_city,
  agency: 'מטרופולין',
  live: [],
  scheduled: [],
  next: null,
  sample_ride_id: null,
})

test("a stop's rows show the destination's city, its last stop under it", async ({ page, api }) => {
  api.on('stop', () => ({
    stop,
    lines: [line(235, 'מסוף אור יהודה/הורדה-אור יהודה', 'אור יהודה'), line(1, 'תל אביב מרכז')],
    live_available: false,
  }))
  await page.goto('/stop/31596')
  const row = page.getByRole('link', { name: /235/ })
  await expect(row).toContainText('אל אור יהודה')
  await expect(row).toContainText('מסוף אור יהודה/הורדה')
  await expect(row).not.toContainText('מטרופולין')
  // No known city: the whole destination, and the operator under it.
  await expect(page.getByRole('link', { name: /תל אביב מרכז/ })).toContainText('מטרופולין')
})

test('the line screen opened from that row heads the same way', async ({ page, api }) => {
  api.on('stop', () => ({
    stop,
    lines: [line(235, 'מסוף אור יהודה/הורדה-אור יהודה', 'אור יהודה')],
    live_available: false,
  }))
  await page.goto('/stop/31596')
  await page.getByRole('link', { name: /235/ }).click()
  const head = page.getByRole('heading', { name: 'אל אור יהודה' })
  await expect(head).toBeVisible()
  await expect(page.getByText('מסוף אור יהודה/הורדה')).toBeVisible()
  await expect(page.getByText('מטרופולין')).toHaveCount(0)
})
