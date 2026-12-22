import { useQueries, type UseQueryResult } from '@tanstack/react-query'
import { useState, type CSSProperties, type ReactNode } from 'react'
import { BoardSoonButton } from '../../components/BoardSoonButton'
import { Chip } from '../../components/Chip'
import { GetOffButton } from '../../components/GetOffButton'
import { useI18n } from '../../i18n/useI18n'
import { useName } from '../../lib/names'
import { MIN, ms } from '../../lib/format'
import { measuredTrip, tripBreakdown } from '../../lib/itinerary'
import { lineColor } from '../../lib/lineColor'
import { queries } from '../../lib/queries'
import { mapApi } from '../../map/mapApi'
import type { Insights, Itinerary, RideResponse, RideStop, TrainStop } from '../../types'
import { Button } from '../../ui/Button'
import { ClockIcon, WalkIcon } from '../../ui/Icons'
import textStyles from '../../styles/text.module.css'
import styles from './RouteSteps.module.css'

const rideData = (rs: UseQueryResult<RideResponse>[]) => rs.map((r) => r.data)

const trainData = (rs: UseQueryResult<TrainStop[]>[]) => rs.map((r) => r.data)

/**
 * The chosen route, step by step (#37): walk to the stop, the estimated wait there (#36), the line and its
 * direction, the station to board at and the one to get off at with their times, the stops in between (folded),
 * the walk to the next line, and so on to the destination. A station's name shows it on the map.
 */
export function RouteSteps({ it, ins }: { it: Itinerary; ins: Insights | null | undefined }) {
  const { m, time } = useI18n()
  const name = useName()
  // The same ride requests the map draws from: already cached by the time the card opens.
  const rides = useQueries({
    queries: it.legs.map((l) =>
      queries.ride(l.gtfs_ride_id, {
        line: l.route.line_ref,
        stop: l.board.code,
        seq: l.board.seq,
        time: l.board.time,
      }),
    ),
    combine: rideData,
  })
  // A train's platform and delay at the boarding station (Israel Railways).
  const trains = useQueries({
    queries: it.legs.map((l, i) => queries.train(l.route.mode, rides[i]?.stops)),
    combine: trainData,
  })
  // Each ride's estimated wait before it, from the same breakdown as the card's minutes (live, usual or timetable).
  const waits: number[] = it.legs.map(() => 0)
  const parts = tripBreakdown(it, ins).parts
  // And when each ride starts and ends by those minutes, so the steps add up to the card's arrival.
  const rideAt: { start: number; end: number }[] = []
  let clock = ms(it.leave)
  for (const [i, p] of parts.entries()) {
    const next = parts[i + 1]
    if (p.kind === 'wait' && next?.kind === 'ride') waits[next.leg!] = p.min
    if (p.kind === 'ride') rideAt[p.leg!] = { start: clock, end: clock + p.min * MIN }
    clock += p.min * MIN
  }
  const usual = measuredTrip(it, ins).source === 'usual'
  const live = ins?.liveEstimate?.parts.length === it.legs.length ? ins.liveEstimate.parts : null
  const walkMin = (i: number) => Math.max(1, Math.round((it.walks[i] ?? 0) / 60))
  return (
    <ol className={styles.steps} aria-label={m.steps.label}>
      {it.legs.map((leg, i) => {
        // Going by past days, the first ride is still boarded by its timetable (be there on time); the rest follows.
        const board = live ? ms(live[i]!.board) : usual && i ? rideAt[i]!.start : ms(leg.board.time)
        const alight = live ? board + live[i]!.rideMin * MIN : usual ? rideAt[i]!.end : ms(leg.alight.time)
        const r = rides[i]
        const train = trains[i]?.find((s) => s.code === leg.board.code)
        const i0 = r?.stops.findIndex((s) => s.seq === leg.board.seq) ?? -1
        const i1 = r?.stops.findIndex((s) => s.seq === leg.alight.seq) ?? -1
        const between: RideStop[] | null = r && i0 >= 0 && i1 > i0 ? r.stops.slice(i0 + 1, i1) : null
        return (
          <li key={i} className={styles.leg}>
            {(it.walks[i] ?? 0) >= 30 ? (
              <p className={styles.walk}>
                <WalkIcon />
                {i
                  ? m.steps.walkChange(walkMin(i), m.meters(it.walkMeters[i] ?? 0))
                  : m.steps.walkTo(walkMin(i), m.meters(it.walkMeters[i] ?? 0))}
              </p>
            ) : null}
            {waits[i]! > 0 ? (
              <p className={styles.wait}>
                <ClockIcon />
                {m.steps.wait(waits[i]!)}
              </p>
            ) : null}
            <div className={styles.ride} style={{ '--c': lineColor(leg.route) } as CSSProperties}>
              <p className={styles.line}>
                <Chip route={leg.route} small />
                <span className={styles.toward}>{m.steps.toward(name(leg.route.headsign))}</span>
              </p>
              <p className={styles.stop}>
                {/* Buzzes when this ride's bus nears the boarding station. */}
                <BoardSoonButton
                  target={{
                    code: leg.board.code,
                    name: leg.board.name,
                    lineRef: leg.route.line_ref,
                    line: leg.route.short_name,
                    time: board,
                  }}
                />
                <b className={textStyles.num}>{time(new Date(board).toISOString())}</b>
                <Station s={leg.board} label={m.steps.board} />
                {train?.platform != null ? (
                  <span className={styles.platform}>{m.train.platform(train.platform)}</span>
                ) : null}
                {train?.late ? <span className={styles.late}>{m.train.late(train.late)}</span> : null}
              </p>
              {between?.length ? <Between stops={between} /> : null}
              <p className={styles.stop}>
                {/* Wakes the rider before getting off, at the stop before (the boarding one when there's none
                    between). */}
                <GetOffButton stop={leg.alight} before={between?.at(-1) ?? (between ? leg.board : null)} />
                <b className={textStyles.num}>{time(new Date(alight).toISOString())}</b>
                <Station s={leg.alight} label={m.steps.alight} />
              </p>
            </div>
          </li>
        )
      })}
      <li className={styles.leg}>
        <p className={styles.walk}>
          <WalkIcon />
          {m.steps.walkEnd(walkMin(it.legs.length), m.meters(it.walkMeters[it.legs.length] ?? 0))}
        </p>
      </li>
    </ol>
  )
}

/** A station to board at or get off at: its name shows it on the map, the sheet staying as it is. */
function Station({ s, label }: { s: { lat: number; lon: number; name: string }; label: (stop: string) => ReactNode }) {
  const { m } = useI18n()
  const name = useName()
  return (
    <Button
      className={styles.station}
      onPress={() => mapApi.ease([s.lon, s.lat], Math.max(mapApi.zoom(), 16.5))}
      aria-label={m.steps.showOnMap(name(s.name))}
    >
      {label(name(s.name))}
    </Button>
  )
}

/** The stops a ride passes between boarding and getting off: a count, opened into the list on demand. */
function Between({ stops }: { stops: RideStop[] }) {
  const { m } = useI18n()
  const name = useName()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button className={styles.between} aria-expanded={open} onPress={() => setOpen(!open)}>
        {m.steps.stopsN(stops.length)}
        <span className={styles.chev} data-open={open || undefined} aria-hidden="true" />
      </Button>
      {open ? (
        <ul className={styles.passed}>
          {stops.map((s) => (
            <li key={s.seq}>
              <bdi>{name(s.name)}</bdi>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  )
}
