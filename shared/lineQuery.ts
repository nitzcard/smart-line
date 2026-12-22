// What a search text asks for when it names a line: one reading for every line search (the home page's
// "line or stop" search in the Engine, and the "my own route" line picker in the UI), so a line found in one is
// found the same way in the other.
import type { Mode } from './types.ts'
import { NAIM, SABABUS } from './weekendLines.ts'

/** Operator of Tel Aviv's Red Line, whose GTFS short names are bare "1", "2", "3" (signed R1, R2, R3). */
export const RED_LINE_AGENCY = 'תבל'

// Words that name the light rail as a whole. A query counts only when it is one of them, or the start of one
// (typing "רכבת ק" on the way to "רכבת קלה"); a place that merely contains "קל" or "red" is not a line.
const LIGHT_RAIL_WORDS = [
  'רכבת קלה',
  'הרכבת הקלה',
  'קלה',
  'רקל',
  'רק"ל',
  "רק''ל",
  'רק״ל',
  'הקו האדום',
  'קו אדום',
  'האדום',
  'אדום',
  'light rail',
  'the light rail',
  'red line',
  'the red line',
]

/** Shabbat buses are looked for by their operator's name: "סבבוס", or one line of it, "סבבוס לבן". */
const WEEKEND_WORDS: [word: string, agency: string][] = [
  [SABABUS, SABABUS],
  ['sababus', SABABUS],
  ['נעים', NAIM],
  ['naim', NAIM],
  ["na'im", NAIM],
]

/** The Stride route filter a search text asks for, or null when it doesn't name a line. */
export function lineQuery(q: string): Record<string, string | number> | null {
  const query = q.trim().replace(/\s+/g, ' ')
  const bare = query.replace(/^(קו|line|bus)\s*/i, '').trim()
  if (/^\d+[א-ת]?$/.test(bare)) return { route_short_name: bare }
  const red = /^r\s*(\d+)$/i.exec(bare)
  if (red) return { route_short_name: red[1]!, route_type: 0, agency_name: RED_LINE_AGENCY }
  const word = query.toLowerCase().replace(/[׳']/g, "'")
  if (word.length >= 3 && LIGHT_RAIL_WORDS.some((w) => w === word || w.startsWith(word))) return { route_type: 0 }
  const weekend = WEEKEND_WORDS.find(([w]) => word.length >= 3 && (w.startsWith(word) || word.startsWith(`${w} `)))
  if (weekend) return { agency_name: weekend[1] }
  return null
}

/** "R1" → "1", the short name Stride knows (anything else unchanged). */
export const gtfsShortName = (name: string) => name.replace(/^r(?=\d+$)/i, '')

/**
 * Whether a line (its short name as riders see it, e.g. "R1", its mode and operator) is one the filter asks for.
 * `prefix`: a number matches lines that start with it ("1" → 1, 10, 125, R1), for a picker that narrows as you type.
 */
export function lineMatches(
  filter: Record<string, string | number>,
  line: { short_name: string; mode: Mode; agency: string },
  prefix = false,
) {
  const want = filter.route_short_name
  const short = gtfsShortName(line.short_name)
  if (want != null && !(prefix ? short.startsWith(String(want)) : short === String(want))) return false
  if (filter.route_type != null && line.mode !== 'lrt') return false
  if (filter.agency_name != null && line.agency !== filter.agency_name) return false
  return true
}
