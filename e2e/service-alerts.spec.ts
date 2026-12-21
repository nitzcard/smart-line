// Announced service changes (a detour, a cancelled stop) show where they matter: one line above a line's stops, with
// the cancelled stop crossed out; a mark on the line's row at a stop. Pressing the line opens the full text.
import type { ServiceAlert, StopLine } from '../shared/types.ts'
import { expect, test } from './fixtures.ts'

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
const DETOUR: ServiceAlert = {
  id: 'a1',
  header: { he: 'קו 68 משנה מסלול בשל עבודות' },
  description: { he: 'התחנה תחנה 2 לא תשורת.\nיש לעלות בתחנה 3.' },
  periods: [],
  routes: [987],
  removedStops: [5002],
  addedStops: [],
}

test('a line’s announced change shows above its stops, the cancelled stop crossed out', async ({ page, api }) => {
  api.on('line', () => ({ stops, shape: null }))
  api.on('alerts', () => [DETOUR, { ...DETOUR, id: 'other', routes: [1], removedStops: [] }])
  await page.goto(LINE)
  const note = page.getByRole('button', { name: /קו 68 משנה מסלול/ })
  await expect(note).toBeVisible()
  await expect(page.getByRole('button', { name: /תחנה 2.*התחנה מבוטלת/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /תחנה 3.*התחנה מבוטלת/ })).toHaveCount(0)

  await note.click()
  const dialog = page.getByRole('dialog', { name: 'שינויים בשירות' })
  await expect(dialog).toContainText('יש לעלות בתחנה 3')
})

test('no alert, no line for it', async ({ page, api }) => {
  api.on('line', () => ({ stops, shape: null }))
  await page.goto(LINE)
  await expect(page.getByRole('button', { name: /תחנה 1/ })).toBeVisible()
  await expect(page.locator('[data-alert-note]')).toHaveCount(0)
})

test('the line’s alert note stays at the top while its stops scroll', async ({ page, api }) => {
  const many = Array.from({ length: 40 }, (_, i) => ({
    seq: i + 1,
    stop_id: 100 + i,
    code: 5000 + i,
    name: `תחנה ${i + 1}`,
    city: 'תל אביב',
    lat: 32.08 + i / 1000,
    lon: 34.78,
    arrival: at('07:01'),
    departure: at('07:01'),
    dist: null,
  }))
  api.on('line', () => ({ stops: many, shape: null }))
  api.on('alerts', () => [DETOUR])
  await page.goto(LINE)
  const note = page.locator('[data-alert-note]')
  await expect(note).toBeVisible()
  await expect(page.getByRole('button', { name: /תחנה 40/ })).toBeAttached()
  const last = page.getByRole('button', { name: /תחנה 40/ })
  await last.scrollIntoViewIfNeeded()
  // Scrolled, it sits at the list's top edge, over the rows.
  const gap = await note.evaluate(
    (el) => el.getBoundingClientRect().top - el.parentElement!.getBoundingClientRect().top,
  )
  expect(gap).toBeCloseTo(0, 0)
  expect(await note.evaluate((el) => el.parentElement!.scrollTop)).toBeGreaterThan(100)
  // Still in front of the rows it covers, and still opens the full text.
  await note.click()
  await expect(page.getByRole('dialog', { name: 'שינויים בשירות' })).toBeVisible()
})

test('at a stop, a changed line’s row says why', async ({ page, api }) => {
  const stop = { id: 1, code: 25609, name: 'אבן גבירול', city: 'תל אביב', lat: 32.08, lon: 34.78 }
  const line = { mode: 'bus', line_ref: 987, operator_ref: 15, short_name: '68', long_name: 'יפו', headsign: 'יפו' }
  const row = { ...line, agency: 'דן', route_type: 3, scheduled: [], live: [], next: null, sample_ride_id: null }
  api.on('stop', () => ({ stop, lines: [row as StopLine], live_available: false }))
  api.on('alerts', () => [DETOUR])
  await page.goto('/stop/25609')
  await expect(page.getByRole('link', { name: /יפו/ })).toContainText('קו 68 משנה מסלול בשל עבודות')
})
