import { useQueries, useQuery } from '@tanstack/react-query'
import { Chip } from '../../components/Chip'
import { Eta } from '../../components/Eta'
import { Link } from '../../components/Link'
import { useI18n } from '../../i18n/useI18n'
import { useName } from '../../lib/names'
import type { Destination } from '../../lib/history'
import { lineSearch } from '../../lib/nav'
import { liveAsking, queries } from '../../lib/queries'
import { mergeStopLines } from '../../../shared/stopLines'
import type { LatLon } from '../../types'
import { Button } from '../../ui/Button'
import buttons from '../../ui/Buttons.module.css'
import rows from '../../ui/Rows.module.css'
import status from '../../ui/Status.module.css'
import { SkeletonRows } from '../../ui/SkeletonRows'
import { firstRides } from './likelyRide'
import styles from './HomePage.module.css'

/**
 * Only the lines and their stops are taken from a plan (the times come live from each stop), so one asked a few
 * minutes ago still does.
 */
const PLAN_FRESH_MS = 10 * 60_000

/**
 * Home's next ride: the line to catch first toward `dest`, at the stop it's boarded, with when it next comes (live
 * when curlbus has it). Direct lines when there are any; else the first line of each route with a change. Each
 * source shows on its own: the plan (our files) lists the rows with timetable times, each stop's timetable and live
 * arrivals put their times on them as they come.
 */
export function NextRide({ me, dest, onAll }: { me: LatLon; dest: Destination; onAll: () => void }) {
  const { m } = useI18n()
  const name = useName()
  // ~100 m steps: a walk across the room doesn't plan again.
  const trip = {
    from: { lat: Math.round(me.lat * 1e3) / 1e3, lon: Math.round(me.lon * 1e3) / 1e3 },
    to: { lat: dest.lat, lon: dest.lon },
  }
  const direct = useQuery({ ...queries.planDirect(trip), staleTime: PLAN_FRESH_MS })
  const directRides = direct.data ? firstRides(direct.data) : []
  // No direct line: the full plan (slower: it looks for changes), for each route's first line.
  const needFull = direct.isError || (direct.isSuccess && !directRides.length)
  const full = useQuery({ ...queries.plan(trip), staleTime: PLAN_FRESH_MS, enabled: needFull })
  const rides = needFull ? (full.data ? firstRides(full.data) : []) : directRides
  const pending = direct.isPending || (needFull && full.isPending)

  const codes = [...new Set(rides.map((r) => r.board.code))]
  const schedule = useQueries({ queries: codes.map((code) => queries.stop(code)) })
  const live = useQueries({ queries: codes.map((code) => queries.stopLive(code)) })
  const asking = (code: number) => {
    const l = live[codes.indexOf(code)]
    return l != null && liveAsking(l)
  }
  const lineAt = (code: number, lineRef: number) => {
    const i = codes.indexOf(code)
    const s = schedule[i]
    const l = live[i]
    const merged = mergeStopLines(s?.data, l?.data, s?.dataUpdatedAt || l?.dataUpdatedAt || 0)
    return merged?.lines.find((x) => x.line_ref === lineRef)
  }
  // On the title's own line, at its empty end, as on the nearby stops' lines.
  const liveNote = codes.some(asking)
    ? m.liveChecking
    : live.length && live.every((l) => l.isError || !l.data)
      ? m.liveFailed
      : null

  return (
    <section aria-labelledby="next-ride">
      <div className={styles.cardHead}>
        <Button className={buttons.text} aria-label={m.allRoutesTo(name(dest.label))} onPress={onAll}>
          {m.allRoutes}
        </Button>
        <h3 id="next-ride" className={styles.sectionTitle}>
          <span className={rows.title}>{m.toward(name(dest.label))}</span>
        </h3>
        {liveNote ? <span className={styles.stopLive}>{liveNote}</span> : null}
      </div>
      {rides.length ? (
        <ul className={rows.list}>
          {rides.map((r) => {
            const line = lineAt(r.board.code, r.route.line_ref)
            const meta = [m.timeline.walk(r.walkMin)]
            if (r.after.length) meta.push(m.thenLines(r.after.map((t) => m.lineShort(t.short_name)).join(', ')))
            return (
              <li key={`${r.route.line_ref}:${r.board.code}`}>
                <Link
                  className={rows.row}
                  data-press-whole
                  to="/line"
                  search={lineSearch(line ?? r.route, r.board.code)}
                >
                  <Chip route={r.route} />
                  <span className={rows.main}>
                    <span className={rows.title} dir="auto">
                      {name(r.board.name)}
                    </span>
                    <span className={rows.meta}>{meta.join(' · ')}</span>
                  </span>
                  {/* Until the stop answers: the time the plan boards it. Flickering green while its live is asked. */}
                  <Eta
                    line={line ?? { live: [], scheduled: [{ time: r.board.time, gtfs_ride_id: 0, seq: 0 }] }}
                    checking={asking(r.board.code)}
                  />
                </Link>
              </li>
            )
          })}
        </ul>
      ) : pending ? (
        <div role="status">
          <span className="sr-only">{m.loading}</span>
          <SkeletonRows />
        </div>
      ) : (
        <p className={status.note}>{m.noRideSoon}</p>
      )}
    </section>
  )
}
