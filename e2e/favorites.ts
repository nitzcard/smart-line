// A favorite line for Home: saved as if the user had starred it, with its stops for the `lineStops` Operation (our files).
import type { Page } from '@playwright/test'
import type { RideStop } from '../shared/types.ts'
import type { MockApi } from './mock-api.ts'

export const FAVORITE = { ref: 987, op: 15, mode: 'bus', name: '68', to: 'יפו', agency: 'דן' } as const

export const rideStop = (
  s: { id: number; code: number; name: string; city: string; lat: number; lon: number },
  seq: number,
): RideStop => ({
  seq,
  stop_id: s.id,
  code: s.code,
  name: s.name,
  city: s.city,
  lat: s.lat,
  lon: s.lon,
  arrival: '',
  departure: '',
  dist: null,
})

/** Saves FAVORITE as a starred line and answers its stops: `stops` in riding order (the last one is its end). */
export async function favoriteLine(page: Page, api: MockApi, stops: RideStop[]) {
  await page.addInitScript((line) => {
    localStorage.setItem('future-bus:favorite-lines', JSON.stringify([line]))
  }, FAVORITE)
  api.on('lineStops', () => stops)
}
