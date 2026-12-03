// Times the engine specs ask about, also read by scripts/e2e-record.ts (which keeps the timetable's rides near them).

const TZ = 'Asia/Jerusalem'
const DAY_MS = 24 * 3600_000

/** 08:00 in Israel on `day` (YYYY-MM-DD), as an ISO time, with that day's offset (DST-safe). */
function at8(day: string) {
  const offset = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset' })
    .formatToParts(new Date(`${day}T12:00:00Z`))
    .find((p) => p.type === 'timeZoneName')!
    .value.replace('GMT', '')
  return new Date(`${day}T08:00:00${offset}`).toISOString()
}

const israelDay = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(ms))

/** ISO time of 08:00 in Israel on the day after `now`: a busy hour, whenever the recording was made. */
export const tomorrowAt8 = (now: number) => at8(israelDay(now + DAY_MS))

/**
 * ISO time of 08:00 in Israel on the first Sunday–Thursday after `now`: a full weekday's service, so a plan run on
 * a Thursday night or at the weekend isn't asking about Friday's short day or Shabbat.
 */
export function nextWeekdayAt8(now: number) {
  for (let ms = now + DAY_MS; ; ms += DAY_MS) {
    const day = israelDay(ms)
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay() // 0 Sunday … 6 Saturday
    if (weekday <= 4) return at8(day)
  }
}
