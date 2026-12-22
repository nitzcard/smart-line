// Trains now, from Israel Railways through the Edge (/api/rail, worker/rail.ts): platforms and delays. It answers trips
// between two stations, so a station's trains take a few questions, and a train is known by its stops and time: our
// rides come from MOT, which has no train numbers.
import type { TrainStop } from '../../shared/types.ts'
import { askEdge, type RailTrain } from '../../shared/edge.ts'
import { tracked } from './activity.ts'
import { motRideStops } from './mot.ts'
import { israelDate } from './stops.ts'
import type { RideStopRow } from './stride.ts'

/** MOT stop code → Israel Railways' station id. Matched by position, Dec 22 2026; a station not here has no live data. */
const STATIONS: Record<number, number> = {
  2643: 4310, // טירה-כוכב יאיר
  2652: 4300, // שומרון-טייבה
  2653: 3900, // חדרה מזרח
  17000: 300, // פאתי מודיעין
  17002: 400, // מודיעין מרכז
  17004: 700, // קרית חיים
  17008: 1220, // מרכזית המפרץ/קו החוף
  17010: 1300, // חוצות מפרץ
  17012: 1500, // עכו
  17014: 1600, // נהריה
  17016: 2100, // חיפה מרכז
  17018: 2200, // בת גלים
  17020: 2300, // חוף הכרמל
  17022: 2500, // עתלית
  17024: 2800, // בנימינה
  17026: 2820, // קיסריה פרדס חנה
  17028: 3100, // חדרה מערב
  17030: 3300, // נתניה
  17032: 3400, // בית יהושע
  17034: 3500, // הרצליה
  17036: 3600, // תל אביב האוניברסיטה - אקספו
  17038: 3700, // תל אביב מרכז
  17040: 4100, // בני ברק
  17042: 4170, // קרית אריה
  17044: 4250, // סגולה
  17046: 4600, // השלום
  17048: 4640, // צומת חולון
  17050: 4660, // חולון וולפסון
  17052: 4680, // בת ים אלי כהן - יוספטל
  17054: 4690, // בת ים קוממיות
  17056: 4800, // כפר חבד
  17058: 5000, // לוד
  17060: 5010, // רמלה
  17062: 5150, // לוד גני אביב
  17064: 5200, // רחובות
  17066: 5300, // באר יעקב
  17068: 5410, // יבנה מזרח
  17070: 5800, // אשדוד עד הלום- מטרופול
  17072: 5900, // אשקלון
  17074: 6300, // בית שמש
  17080: 7000, // קרית גת
  17082: 7300, // באר שבע צפון
  17084: 7320, // באר שבע מרכז
  17086: 7500, // דימונה
  17088: 8550, // להבים רהט
  17090: 8600, // נתב''ג
  17092: 8700, // כפר סבא
  17094: 8800, // ראש העין צפון
  17096: 9000, // יבנה מערב
  17098: 9100, // ראשונים
  17100: 9200, // הוד השרון
  17102: 9800, // רשל''צ משה דיין
  17104: 4900, // תל אביב ההגנה
  17106: 9600, // שדרות
  17108: 9650, // נתיבות
  17109: 9700, // אופקים
  17110: 1240, // כפר יהושע
  17111: 1280, // בית שאן - דוד לוי
  17112: 1260, // עפולה
  17113: 1250, // כפר ברוך
  17114: 3310, // נתניה קריית ספיר
  17115: 1840, // כרמיאל
  17116: 1820, // אחיהוד
  17117: 1400, // קרית מוצקין
  17118: 680, // ירושלים/יצחק נבון
  17119: 6150, // קרית מלאכי
  17120: 6900, // מזכרת בתיה
  17121: 2940, // רעננה מערב
  17122: 2960, // רעננה דרום
  17123: 1220, // מרכזית המפרץ
}

export const isStation = (code: number) => code in STATIONS

/** Israel Railways gives when a train leaves, MOT when it comes in: up to this much later (Savidor: 2 minutes). */
const MAX_DWELL_MIN = 5
/** The Edge shares an answer for 30 s: asking it again sooner gives the same. */
const KEEP_MS = 25_000
/** At most this many questions for one station (the busiest need 5). */
const MAX_ASKS = 6

const asked = new Map<string, { at: number; trains: Promise<RailTrain[]> }>()

/** The day's direct trains between two stations (MOT codes). */
function trainsBetween(from: number, to: number, date: string): Promise<RailTrain[]> {
  const key = `${from}-${to}-${date}`
  const hit = asked.get(key)
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.trains
  const trains = tracked('rail', 'live', () => askEdge('rail', [STATIONS[from]!, STATIONS[to]!, date]))
  asked.set(key, { at: Date.now(), trains })
  trains.catch(() => asked.delete(key))
  return trains
}

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jerusalem',
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
})
const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))

/**
 * The train that calls at exactly these stops (MOT codes, the whole ride) and leaves the station asked at `at`. Only an
 * exact match counts: a wrong platform is worse than none.
 */
export function findTrain(trains: RailTrain[], codes: number[], at: string): RailTrain | undefined {
  const ids = codes.map((c) => STATIONS[c]).join()
  const sched = minutes(clock.format(new Date(at)))
  const wait = (t: RailTrain) => minutes(t.dep) - sched
  return trains
    .filter((t) => wait(t) >= 0 && wait(t) <= MAX_DWELL_MIN && t.stops.map((s) => s.id).join() === ids)
    .toSorted((a, b) => wait(a) - wait(b))[0]
}

/** The fewest later stops (greedily) that every ride calls at one of: each is one question to Israel Railways. */
export function coverStops(rides: number[][]): number[] {
  const out: number[] = []
  let left = rides.filter((after) => after.length)
  while (left.length && out.length < MAX_ASKS) {
    const count = new Map<number, number>()
    for (const after of left) for (const c of new Set(after)) count.set(c, (count.get(c) ?? 0) + 1)
    const best = [...count].reduce((a, b) => (b[1] > a[1] ? b : a))[0]
    out.push(best)
    left = left.filter((after) => !after.includes(best))
  }
  return out
}

/** One of a station's trains there: its number, platform and delay. */
export interface TrainHere {
  n: number
  platform: number | null
  late: number | null
}

/**
 * The trains behind a station's timetable calls, by ride id; a call Israel Railways doesn't list is left out. Fails only
 * when none of its answers came.
 */
export async function stationTrains(code: number, calls: RideStopRow[]): Promise<Map<number, TrainHere>> {
  const rides = await Promise.all(
    calls.map(async (r) => {
      const stops = (await motRideStops(r.gtfs_ride_id)) ?? []
      return {
        id: r.gtfs_ride_id,
        at: r.departure_time,
        codes: stops.map((s) => s.code),
        after: stops.flatMap((s) => (s.seq > r.stop_sequence && isStation(s.code) ? [s.code] : [])),
      }
    }),
  )
  const dateOf = (r: { at: string }) => israelDate(new Date(r.at))
  const dates = [...new Set(rides.map(dateOf))]
  const out = new Map<number, TrainHere>()
  let answers = 0
  let failure: unknown
  await Promise.all(
    dates.flatMap((date) => {
      const those = rides.filter((r) => dateOf(r) === date)
      return coverStops(those.map((r) => r.after)).map(async (to) => {
        try {
          const trains = await trainsBetween(code, to, date)
          answers++
          for (const r of those) {
            const train = r.after.includes(to) ? findTrain(trains, r.codes, r.at) : undefined
            const here = train?.stops.find((s) => s.id === STATIONS[code])
            if (train && here) out.set(r.id, { n: train.n, platform: here.platform, late: here.late })
          }
        } catch (e) {
          failure = e
        }
      })
    }),
  )
  if (failure && !answers) throw failure
  return out
}

/** A train's platform and delay at each of its stops: see the `train` Operation. */
export async function trainStops(codes: number[], start: string): Promise<TrainStop[]> {
  const [first, last] = [codes[0], codes.at(-1)]
  if (first == null || last == null || !codes.every(isStation) || Number.isNaN(Date.parse(start))) return []
  const train = findTrain(await trainsBetween(first, last, israelDate(new Date(start))), codes, start)
  // Same stops in the same order: findTrain matched them.
  return train ? train.stops.map((s, i) => ({ code: codes[i]!, platform: s.platform, late: s.late })) : []
}
