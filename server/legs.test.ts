import { describe, expect, it } from 'vite-plus/test'
import type { RideStopRow } from './stride.ts'
import { makeLeg } from './legs.ts'

const stop = (time: string) => ({ stop_id: 1, code: 1, name: 'A', lat: 32, lon: 34.8, seq: 3, dist: 2000, time })
const ride = (start: string | null) =>
  ({
    gtfs_ride_id: 7,
    gtfs_ride__start_time: start,
    gtfs_route__route_type: '3',
    gtfs_route__route_short_name: '48',
    gtfs_route__line_ref: 1,
    gtfs_route__operator_ref: 3,
    gtfs_route__route_long_name: 'A<->B-1#',
    gtfs_route__agency_name: 'Test',
  }) as RideStopRow

describe('makeLeg', () => {
  it('measures stop offsets from the ride start', () => {
    const leg = makeLeg(ride('2026-11-26T08:00:00Z'), stop('2026-11-26T08:10:00Z'), stop('2026-11-26T08:30:00Z'))
    expect([leg.board_offset_sec, leg.alight_offset_sec]).toEqual([600, 1800])
  })

  // Stride publishes a ride's start time only after the day: today's offsets used to be epoch seconds,
  // which put the GPS history window in 1970 (every replayed day fell back to the timetable).
  it('leaves offsets null when the ride start is not published yet', () => {
    const leg = makeLeg(ride(null), stop('2026-11-26T08:10:00Z'), stop('2026-11-26T08:30:00Z'))
    expect([leg.ride_start, leg.board_offset_sec, leg.alight_offset_sec]).toEqual([null, null, null])
  })
})
