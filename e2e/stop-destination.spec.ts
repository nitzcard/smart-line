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

test("a stop's rows say the destination once, on one line: the last stop, and its city unless the stop names it", async ({
  page,
  api,
}) => {
  api.on('stop', () => ({
    stop,
    lines: [
      line(235, 'מסוף אור יהודה/הורדה-אור יהודה', 'אור יהודה'),
      line(104, 'מסוף כרמלית/הורדה-תל אביב יפו', 'תל אביב יפו'),
      line(1, 'תל אביב מרכז'),
    ],
    live_available: false,
  }))
  await page.goto('/stop/31596')
  const title = (n: RegExp) => page.getByRole('link', { name: n }).locator('[class*=main]')
  await expect(title(/235/)).toHaveText('אל מסוף אור יהודה')
  await expect(title(/104/)).toHaveText('אל מסוף כרמלית, תל אביב יפו')
  await expect(title(/תל אביב מרכז/)).toHaveText('אל תל אביב מרכז')
})

test('the line screen opened from that row heads the same way', async ({ page, api }) => {
  api.on('stop', () => ({
    stop,
    lines: [line(235, 'מסוף אור יהודה/הורדה-אור יהודה', 'אור יהודה')],
    live_available: false,
  }))
  await page.goto('/stop/31596')
  await page.getByRole('link', { name: /235/ }).click()
  const head = page.getByRole('heading', { name: 'אל מסוף אור יהודה', exact: true })
  await expect(head).toBeVisible()
  await expect(page.getByText('מטרופולין')).toHaveCount(0)
})
