// Opening a line always shows its path and its vehicles on the map, even when another line is already open
// (the line screen stays mounted then, so it must not keep the first line's drawing).
import type { Page } from '@playwright/test'
import type { LineResponse, LngLat, Route, Vehicle } from '../shared/types.ts'
import { expect, test } from './fixtures.ts'
import { PLAN_LINK } from './places.ts'

// A map style with no tiles: loads at once and offline, so the camera really flies.
const BARE_STYLE = {
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#1b1b1b' } }],
}

// Two lines far apart: one in Tel Aviv, one in Haifa.
const LINES = {
  1: { name: '18', at: [34.78, 32.08] },
  2: { name: '115', at: [34.99, 32.8] },
} as const
const route = (ref: 1 | 2): Route => ({
  gtfs_route_id: ref,
  line_ref: ref,
  operator_ref: 3,
  short_name: LINES[ref].name,
  long_name: `א-עיר<->ב-עיר-${ref}`,
  headsign: `יעד ${ref}`,
  agency: 'דן',
  route_type: 3,
  mode: 'bus',
})
const details = (ref: 1 | 2): LineResponse => {
  const [lon, lat] = LINES[ref].at
  const coords: LngLat[] = [
    [lon - 0.01, lat - 0.005],
    [lon + 0.01, lat + 0.005],
  ]
  return {
    stops: coords.map(([lo, la], i) => ({
      seq: i + 1,
      stop_id: ref * 100 + i,
      code: ref * 100 + i,
      name: `תחנה ${ref}-${i}`,
      city: 'עיר',
      lat: la,
      lon: lo,
      arrival: new Date().toISOString(),
      departure: new Date().toISOString(),
      dist: null,
    })),
    shape: { coords, stopIdx: [0, 1] },
  }
}
/** The one vehicle of line `ref`, in the middle of its path. */
const vehiclesOf = (ref: 1 | 2): Vehicle[] => {
  const [lon, lat] = LINES[ref].at
  return [
    {
      ride_id: ref,
      vehicle_ref: `v${ref}`,
      lat,
      lon,
      bearing: 90,
      velocity: 20,
      recorded_at: new Date().toISOString(),
      scheduled_start: new Date().toISOString(),
    },
  ]
}

/** Whether line `ref`'s vehicle is on the map, in the area the sheet (and on desktop the search card) leave free. */
const vehicleInView = (page: Page, ref: 1 | 2) =>
  page.evaluate((name) => {
    const el = [...document.querySelectorAll('[class*="vehicleBadge"]')].find((e) => e.textContent === name)
    const box = el?.getBoundingClientRect()
    const top = document.getElementById('search')?.getBoundingClientRect().bottom ?? 0
    const bottom = document.getElementById('sheet')!.getBoundingClientRect().top
    if (!box || !box.width) return false
    return box.top >= top && box.bottom <= bottom && box.left >= 0 && box.right <= window.innerWidth
  }, LINES[ref].name)

test('picking a line from search while another line is open shows the new line and its vehicles', async ({
  page,
  api,
}) => {
  await page.route('https://tiles.openfreemap.org/styles/**', (r) => r.fulfill({ json: BARE_STYLE }))
  api.on('search', () => ({ lines: [route(2)], stops: [], places: [] }))
  api.on('line', ({ lineRef }) => details(lineRef as 1 | 2))
  api.on('vehicles', ({ lineRef }) => vehiclesOf(lineRef as 1 | 2))
  await page.goto('/line?ref=1&op=3&mode=bus&name=18&to=%D7%99%D7%A2%D7%93%201&route=1')
  await expect(page.getByText('תחנה 1-0')).toBeVisible()
  await expect.poll(() => vehicleInView(page, 1), { timeout: 5000 }).toBe(true)

  await page.getByRole('button', { name: /חיפוש קו או תחנה/ }).click()
  await page.getByRole('searchbox').fill('115')
  await page.getByRole('listbox').getByRole('option').first().click()

  await expect(page.getByText('תחנה 2-0')).toBeVisible()
  // The map moves to the new line (it is drawn), with its vehicle in view and the old line's gone.
  await expect.poll(() => vehicleInView(page, 2), { timeout: 5000 }).toBe(true)
  await expect(page.locator('[class*="vehicleBadge"]', { hasText: /^18$/ })).toHaveCount(0)
})

test('a line whose path is not known yet still brings its vehicles into view, and draws the path once it comes', async ({
  page,
  api,
}) => {
  await page.route('https://tiles.openfreemap.org/styles/**', (r) => r.fulfill({ json: BARE_STYLE }))
  let calls = 0
  api.on('line', () => (calls++ ? details(2) : { stops: [], shape: null }))
  api.on('vehicles', () => vehiclesOf(2))
  await page.goto('/line?ref=2&op=3&mode=bus&name=115&to=%D7%99%D7%A2%D7%93%202')
  await expect.poll(() => vehicleInView(page, 2), { timeout: 5000 }).toBe(true)
  await page.clock.runFor(16_000)
  await expect(page.getByText('תחנה 2-0')).toBeVisible()
})

test('the stop list shows at once while the vehicles are still coming, and the vehicles on their own', async ({
  page,
  api,
}) => {
  await page.route('https://tiles.openfreemap.org/styles/**', (r) => r.fulfill({ json: BARE_STYLE }))
  let sendVehicles!: () => void
  const vehiclesReady = new Promise<void>((r) => (sendVehicles = r))
  api.on('line', () => details(1))
  api.on('vehicles', async () => {
    await vehiclesReady // Stride is slow with the GPS positions
    return vehiclesOf(1)
  })
  await page.goto('/line?ref=1&op=3&mode=bus&name=18&to=%D7%99%D7%A2%D7%93%201&route=1')
  await expect(page.getByText('תחנה 1-0')).toBeVisible()
  await expect(page.getByText('מאתר את הרכבים של הקו…')).toBeVisible()

  sendVehicles()
  await expect(page.getByText('מאתר את הרכבים של הקו…')).toHaveCount(0)
  await expect.poll(() => vehicleInView(page, 1), { timeout: 5000 }).toBe(true)
})

test('picking a line after planning a trip drops the destination and the line search shows the line', async ({
  page,
  api,
}) => {
  api.on('search', () => ({ lines: [route(2)], stops: [], places: [] }))
  // The plan asks for its own lines' vehicles too: only line 2 has any.
  api.on('line', () => details(2))
  api.on('vehicles', ({ lineRef }) => (lineRef === 2 ? vehiclesOf(2) : []))
  await page.goto(PLAN_LINK)
  await expect(page.locator('[data-itin]').first()).toBeVisible()

  await page.getByRole('button', { name: /חיפוש קו או תחנה/ }).click()
  await page.getByRole('searchbox').fill('115')
  await page.getByRole('listbox').getByRole('option').first().click()

  await expect(page.getByText('תחנה 2-0')).toBeVisible()
  await expect(page.getByRole('button', { name: 'חיפוש קו או תחנה: קו 115 לכיוון יעד 2' })).toBeVisible()
  await expect(page.getByRole('button', { name: /לאן נוסעים\?/ })).toBeVisible()
})
