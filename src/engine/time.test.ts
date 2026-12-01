import { describe, expect, it, vi } from 'vite-plus/test'
import { pastDays } from './insights.ts'
import { israelDate, sameClockShift } from './stops.ts'

const H = 3600_000
const DAY = 24 * H

describe('Israel time helpers', () => {
  it('israelDate uses the local date, not UTC', () => {
    // 23:30 UTC in winter is 01:30 the next day in Israel
    expect(israelDate(new Date('2026-11-25T23:30:00Z'))).toBe('2026-11-26')
  })

  it('sameClockShift keeps the wall-clock time across a DST change', () => {
    const at = Date.parse('2026-04-01T05:00:00Z') // 08:00 IDT; a week earlier was 07:00 IST at 05:00 UTC
    const shift = sameClockShift(at, 7 * DAY)
    expect(shift).toBe(7 * DAY - H)
    expect(israelDate(new Date(at - shift))).toBe('2026-03-25')
  })

  it('sameClockShift is a plain offset when no DST change is crossed', () => {
    expect(sameClockShift(Date.parse('2026-11-26T05:00:00Z'), 7 * DAY)).toBe(7 * DAY)
    expect(sameClockShift(Date.parse('2026-11-26T05:00:00Z'), 0)).toBe(0)
  })

  it('pastDays for a trip weeks ahead only compares with days that have happened', () => {
    vi.useFakeTimers({ now: new Date('2026-12-01T08:00:00Z'), toFake: ['Date'] })
    try {
      const at = Date.parse('2027-01-17T06:00:00Z') // Sunday 08:00 in Israel
      const days = pastDays(at, 'weekday', 4).map((s) => israelDate(new Date(at - s)))
      expect(days).toEqual(['2026-11-29', '2026-11-22', '2026-11-15', '2026-11-08'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('pastDays "daily" picks days of the same kind by Israel weekday', () => {
    // Thu 2026-11-26 00:30 local (Wed 22:30 UTC): a weekday, so Fri/Sat are skipped
    const at = Date.parse('2026-11-25T22:30:00Z')
    const days = pastDays(at, 'daily', 5).map((s) => israelDate(new Date(at - s)))
    expect(days).toEqual(['2026-11-25', '2026-11-24', '2026-11-23', '2026-11-22', '2026-11-19'])
  })
})
