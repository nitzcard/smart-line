// The free municipal buses that run on Shabbat (Friday noon to Saturday night). MOT's timetable doesn't have them:
// the data job reads their operators' own GTFS feeds (src/engine/weekendFeeds.ts) into the same files as MOT's lines.

/** Their line ids start here, far above MOT's route ids (~46k), so the two never clash. */
export const WEEKEND_LINES_FROM = 1_000_000

/** Nothing reports where these buses are: no live times and no past rides to ask Stride for. */
export const isWeekendLine = (lineRef: number) => lineRef >= WEEKEND_LINES_FROM

export const SABABUS = 'סבבוס'
export const NAIM = 'נעים בסופ"ש'

/** Sababus names its lines by colour. */
const COLOURS_EN: Record<string, string> = { לבן: 'White', כחול: 'Blue', אדום: 'Red', ירוק: 'Green' }

/** A line's short name in English: only Sababus's need it ("סבבוס לבן"), the rest are numbers. */
export function lineNameEn(short: string): string {
  const [first, colour] = short.split(' ')
  return first === SABABUS ? `Sababus ${COLOURS_EN[colour ?? ''] ?? ''}`.trim() : short
}
