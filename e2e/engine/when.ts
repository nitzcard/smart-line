// Times the engine specs ask about, also read by scripts/e2e-record.ts (which keeps the timetable's rides near them).

/** ISO time of 08:00 in Israel on the day after `now`: a busy hour, whenever the recording was made. */
export function tomorrowAt8(now: number) {
  const tz = 'Asia/Jerusalem'
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(now + 24 * 3600_000))
  const offset = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' })
    .formatToParts(new Date(now))
    .find((p) => p.type === 'timeZoneName')!
    .value.replace('GMT', '')
  return new Date(`${day}T08:00:00${offset}`).toISOString()
}
