import { describe, expect, it, vi } from 'vite-plus/test'
import { HOLIDAY_TO } from './holidayDates.ts'
import { dayKind } from './holidays.ts'
import { pastDays } from './insights.ts'
import { israelDate, israelMidnight, sameClockShift } from './stops.ts'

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

  it('a service day counts from midnight, and keeps the timetabled clock time on DST-change days', () => {
    expect(israelMidnight('2026-12-02')).toBe(Date.parse('2026-12-01T22:00:00Z'))
    expect(israelMidnight('2026-07-02')).toBe(Date.parse('2026-07-01T21:00:00Z'))
    // A ride timetabled 10:00:00 leaves at 10:00 local when the clocks go forward (Fri 26 Mar 2027) or back
    // (Sun 25 Oct 2026) at 02:00 that night, not 11:00 or 09:00.
    expect(israelMidnight('2027-03-26') + 10 * H).toBe(Date.parse('2027-03-26T07:00:00Z'))
    expect(israelMidnight('2026-10-25') + 10 * H).toBe(Date.parse('2026-10-25T08:00:00Z'))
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

  it('pastDays skips holidays on a usual weekday', () => {
    vi.useFakeTimers({ now: new Date('2026-10-20T08:00:00Z'), toFake: ['Date'] })
    try {
      const at = Date.parse('2026-10-18T05:00:00Z')
      const days = pastDays(at, 'weekday', 4).map((s) => israelDate(new Date(at - s)))
      // Sun 2026-10-18 08:00: left out are 09-27 (chol hamoed Sukkot), 09-20 (Erev Yom Kippur), 09-13 (Rosh Hashana).
      expect(days).toEqual(['2026-10-11', '2026-10-04', '2026-09-06', '2026-08-30'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('pastDays on a chag compares with Saturdays and other chagim', () => {
    vi.useFakeTimers({ now: new Date('2027-06-12T08:00:00Z'), toFake: ['Date'] })
    try {
      const at = Date.parse('2027-06-11T07:00:00Z') // Shavuot, a Friday
      const days = pastDays(at, 'weekday', 3).map((s) => israelDate(new Date(at - s)))
      expect(days).toEqual(['2027-06-05', '2027-05-29', '2027-05-22'])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('service day kinds', () => {
  it('weekdays, eves, chagim and chol hamoed', () => {
    expect(dayKind('2026-12-13')).toBe('workday') // Sunday
    expect(dayKind('2026-12-11')).toBe('eve') // Friday
    expect(dayKind('2026-12-12')).toBe('rest') // Saturday
    expect(dayKind('2026-09-21')).toBe('rest') // Yom Kippur, a Monday
    expect(dayKind('2026-09-25')).toBe('eve') // Erev Sukkot, a Friday
    expect(dayKind('2027-04-21')).toBe('eve') // Erev Pesach, a Wednesday
    expect(dayKind('2027-04-25')).toBe('break') // chol hamoed Pesach, a Sunday
    expect(dayKind('2027-04-23')).toBe('eve') // chol hamoed on a Friday stays a Friday
  })

  it('the holiday table reaches at least a year ahead (rerun npm run holidays)', () => {
    const ahead = new Date(Date.now() + 365 * DAY).toISOString().slice(0, 10)
    expect(HOLIDAY_TO >= ahead).toBe(true)
  })
})
