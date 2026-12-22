import type { Lang } from '../types'

const TZ = 'Asia/Jerusalem'
export const MIN = 60_000

export const ms = (iso: string) => +new Date(iso)
export const minsUntil = (iso: string, now = Date.now()) => Math.round((ms(iso) - now) / MIN)
/**
 * A bus still to come says how many minutes away it is, until it is this far: then its clock time reads better (#69).
 * One rule for the stop lists and the line screen's stops; lists of departures and arrival times stay clock times.
 */
export const AWAY_MAX_MIN = 60
/** The line screen's open stop, and the next ones under it, count minutes this far: clock times are for the whole day's list. */
export const OPEN_AWAY_MAX_MIN = 120
export const pct = (x: number | null | undefined) => (x == null ? '—' : `${Math.round(x * 100)}%`)

const LOCALE: Record<Lang, string> = { he: 'he-IL', en: 'en-GB' }

// Intl formatters are expensive to construct; build each once per language.
const timeFmt = new Map<Lang, Intl.DateTimeFormat>()
const dayFmt = new Map<Lang, Intl.DateTimeFormat>()

export function fmtTime(iso: string | null | undefined, lang: Lang) {
  if (!iso) return '—'
  let f = timeFmt.get(lang)
  if (!f) {
    f = new Intl.DateTimeFormat(LOCALE[lang], { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false })
    timeFmt.set(lang, f)
  }
  return f.format(new Date(iso))
}

/** A date and time in Israel time, e.g. `2.12 08:05` (he) or `2/12 08:05` (en). */
export function fmtDateTime(iso: string | null | undefined, lang: Lang) {
  if (!iso) return '—'
  return new Intl.DateTimeFormat(LOCALE[lang], {
    timeZone: TZ,
    day: 'numeric',
    month: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso))
}

/** `2026-11-25` → short weekday + day/month in the given language. */
export function fmtDay(ymd: string, lang: Lang) {
  let f = dayFmt.get(lang)
  if (!f) {
    f = new Intl.DateTimeFormat(LOCALE[lang], { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'numeric' })
    dayFmt.set(lang, f)
  }
  return f.format(new Date(`${ymd}T12:00:00Z`))
}

// ---- Israel wall-clock time. The departure time is typed and shown in Israel time on any device,
// so a phone set to another timezone still plans the hour the user means.

const wallFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** Epoch ms → `YYYY-MM-DDTHH:mm` in Israel time. */
export function israelWall(t: number) {
  const p = Object.fromEntries(wallFmt.formatToParts(t).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`
}

/** `YYYY-MM-DDTHH:mm` in Israel time → ISO instant. Correct across daylight-saving changes. */
export function israelWallToIso(wall: string) {
  const asUtc = Date.parse(`${wall}:00Z`)
  // Israel's offset at that moment: how far its wall clock is from UTC. Re-check once near DST switches.
  let t = asUtc - (Date.parse(`${israelWall(asUtc)}:00Z`) - asUtc)
  t = asUtc - (Date.parse(`${israelWall(t)}:00Z`) - t)
  return new Date(t).toISOString()
}

/**
 * `at` as a full ISO instant. App-made links carry Z; a hand-written one without a zone
 * ("2026-12-02T08:00") is Israel wall time, whatever the device's timezone.
 * Unreadable, or a date before today in Israel (an old shared link), means "now". Earlier today is kept,
 * so a plan doesn't jump to "now" when its departure minute passes while you look at it.
 */
export function parseAt(v: unknown, now = Date.now()): string | undefined {
  const s = v == null ? '' : String(v)
  let iso: string | undefined
  if (/(Z|[+-]\d\d:?\d\d)$/i.test(s)) iso = s
  else if (/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(s)) iso = israelWallToIso(s.slice(0, 16))
  const t = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(t)) return undefined
  return israelWall(t).slice(0, 10) < israelDate(0, now) ? undefined : iso
}

export const isoToIsraelWall = (iso: string) => israelWall(ms(iso))

/** Today's date in Israel, plus `days`, as `YYYY-MM-DD`. */
export function israelDate(days = 0, now = Date.now()) {
  const d = new Date(`${israelWall(now).slice(0, 10)}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Israel time `minutesAhead` from now, rounded up to 5 minutes: a sensible default departure. */
export function israelWallAhead(minutesAhead: number, now = Date.now()) {
  const step = 5 * MIN
  return israelWall(Math.ceil((now + minutesAhead * MIN) / step) * step)
}
