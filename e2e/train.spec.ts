// Trains, with Israel Railways' platforms and delays: at a station, on the line and in a route's steps. They come
// on their own: the timetable shows before them.
import type { RideStop, StopLine } from '../shared/types.ts'
import { NOW, expect, test } from './fixtures.ts'

const at = (min: number) => new Date(Date.parse(NOW) + min * 60_000).toISOString()
const STATION = { id: 1, code: 17038, name: 'תל אביב מרכז', city: '', lat: 32.0837, lon: 34.7982 }
const LINE: StopLine = {
  mode: 'train',
  line_ref: 44037,
  operator_ref: 2,
  short_name: 'רכבת',
  long_name: '',
  headsign: 'נהריה',
  agency: 'רכבת ישראל',
  route_type: 2,
  scheduled: [{ time: at(7), gtfs_ride_id: -5, seq: 1 }],
  live: [],
  next: null,
  sample_ride_id: -5,
}
const stop = (seq: number, code: number, name: string, min: number): RideStop => ({
  seq,
  stop_id: seq,
  code,
  name,
  city: '',
  lat: 32.08 + seq / 10,
  lon: 34.8,
  arrival: at(min),
  departure: at(min),
  dist: null,
})

test('a station shows the timetable first, then the platform and the delay', async ({ page, api }) => {
  let release!: () => void
  const rail = new Promise<void>((r) => (release = r))
  api.on('stop', () => ({ stop: STATION, lines: [LINE], live_available: false }))
  api.on('stopLive', async () => {
    await rail
    const live = [{ eta: at(11), sched: at(7), vehicle_ref: '8', lat: 0, lon: 0 }]
    return { stop: STATION, lines: [{ ...LINE, scheduled: [], live, platform: 3 }], live_available: true }
  })
  await page.goto('/stop/17038')
  const row = page.getByRole('link', { name: /נהריה/ })
  await expect(row).toContainText('7')
  await expect(row).not.toContainText('רציף')
  release()
  await expect(row).toContainText('רציף 3')
  await expect(row).toContainText('11')
  await expect(row).toContainText('מאחר 4 דק׳')
})

test('a train line shows each station’s platform, and how late the train runs', async ({ page, api }) => {
  const stops = [stop(1, 17038, 'תל אביב מרכז', 7), stop(2, 17034, 'הרצליה', 17), stop(3, 17014, 'נהריה', 90)]
  api.on('line', () => ({ stops, shape: null }))
  api.on('train', ({ codes }) => codes.map((code, i) => ({ code, platform: i + 2, late: 4 })))
  await page.goto('/line?ref=44037&op=2&mode=train&name=רכבת&to=נהריה&ride=-5')
  await expect(page.locator('#sheet')).toContainText('מאחר 4 דק׳')
  await expect(page.getByRole('listitem').filter({ hasText: 'הרצליה' })).toContainText('רציף 3')
  await expect(page.getByRole('listitem').filter({ hasText: 'הרצליה' })).toContainText('21')
  expect(api.calls('train')[0]).toEqual({ codes: [17038, 17034, 17014], start: at(7) })
})

test('a bus line never asks for trains', async ({ page, api }) => {
  api.on('line', () => ({ stops: [stop(1, 1, 'א', 1), stop(2, 2, 'ב', 5)], shape: null }))
  await page.goto('/line?ref=1&op=3&mode=bus&name=1&to=ב')
  await expect(page.getByRole('listitem').filter({ hasText: 'ב' }).first()).toBeVisible()
  expect(api.calls('train')).toEqual([])
})
