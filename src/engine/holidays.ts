// What kind of service day a date is, so history compares a trip only with days when buses ran the same way:
// a holiday is not a usual Sunday, and the eve of a holiday runs like a Friday.
import { HOLIDAYS } from './holidayDates.ts'

/** workday: Sun–Thu · eve: Friday or the eve of a chag · rest: Saturday or a chag · break: chol hamoed, Purim. */
export type DayKind = 'workday' | 'eve' | 'rest' | 'break'

/** The weekday's own kind, holidays aside. `date` is an Israel calendar date, YYYY-MM-DD. */
export function weekdayKind(date: string): DayKind {
  const dow = new Date(`${date}T12:00:00Z`).getUTCDay()
  return dow === 5 ? 'eve' : dow === 6 ? 'rest' : 'workday'
}

const RANK: Record<DayKind, number> = { workday: 0, break: 1, eve: 2, rest: 3 }

/**
 * The service kind of an Israel calendar date: the stronger of its weekday's and its holiday's, so a chag runs
 * as a Saturday on any weekday, and a chol hamoed Friday or an eve that falls on a Saturday keeps its weekday's.
 */
export function dayKind(date: string): DayKind {
  const own = weekdayKind(date)
  const holiday = HOLIDAYS[date]
  return holiday && RANK[holiday] > RANK[own] ? holiday : own
}
