import { describe, expect, it } from 'vite-plus/test'
import type { Itinerary, ServiceAlert } from '../types'
import { alertsForItinerary, alertsForLine, alertsForStop, alertText } from './alerts'

const H = 3600_000
const NOW = Date.parse('2026-12-11T08:00:00Z')

const alert = (over: Partial<ServiceAlert>): ServiceAlert => ({
  id: 'a',
  header: { he: 'שינוי', en: 'Change' },
  description: { he: '' },
  periods: [],
  routes: [],
  removedStops: [],
  addedStops: [],
  ...over,
})

describe('alerts for what a screen shows', () => {
  it('a line: on now or starting within 12 hours, not later', () => {
    const now = alert({ id: 'now', routes: [500], periods: [[NOW - H, NOW + H]] })
    const tonight = alert({ id: 'tonight', routes: [500], periods: [[NOW + 10 * H, null]] })
    const nextWeek = alert({ id: 'week', routes: [500], periods: [[NOW + 7 * 24 * H, null]] })
    const other = alert({ id: 'other', routes: [501] })
    expect(alertsForLine([now, tonight, nextWeek, other], 500, NOW).map((a) => a.id)).toEqual(['now', 'tonight'])
  })

  it('a stop: cancelled or added there', () => {
    const cancelled = alert({ id: 'x', removedStops: [21378] })
    const added = alert({ id: 'y', addedStops: [21378] })
    const elsewhere = alert({ id: 'z', removedStops: [1] })
    expect(alertsForStop([cancelled, added, elsewhere], 21378, NOW).map((a) => a.id)).toEqual(['x', 'y'])
  })

  it('a route: its line changed during the ride, or its stop cancelled then', () => {
    const leg = {
      route: { line_ref: 500 },
      board: { code: 10, time: new Date(NOW + H).toISOString() },
      alight: { code: 20, time: new Date(NOW + 1.5 * H).toISOString() },
    }
    const route = { legs: [leg] } as unknown as Itinerary
    const during = alert({ id: 'during', routes: [500], periods: [[NOW + 1.2 * H, NOW + 3 * H]] })
    const after = alert({ id: 'after', routes: [500], periods: [[NOW + 2 * H, null]] })
    const stopGone = alert({ id: 'stop', removedStops: [20] })
    expect(alertsForItinerary([during, after, stopGone], route).map((a) => a.id)).toEqual(['during', 'stop'])
  })

  it('text in the screen language, Hebrew without another', () => {
    expect(alertText({ he: 'א', en: 'A' }, 'en')).toBe('A')
    expect(alertText({ he: 'א' }, 'en')).toBe('א')
    expect(alertText({ he: 'א', en: 'A' }, 'he')).toBe('א')
  })
})
