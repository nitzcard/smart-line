import type { UseQueryResult } from '@tanstack/react-query'
import { useI18n } from '../../i18n/useI18n'
import { parseVia, useSetVia, type PlanSearch } from '../../lib/nav'
import type { Plan } from '../../types'
import { parseViaLine } from '../../../shared/via'
import styles from './PlanPage.module.css'

// "My own route": the user picks the lines in riding order (MyRouteForm, any number up to 5) and the planner
// finds the best trip on exactly those lines. It joins the suggested routes as one more card, with history and compare.

/** Remove the own route from the list. */
export function RemoveMyRoute({ args }: { args: PlanSearch }) {
  const { m } = useI18n()
  const setVia = useSetVia(args)
  return (
    <button
      className={styles.remove}
      type="button"
      aria-label={m.myRoute.removeLabel}
      onClick={() => setVia(undefined)}
    >
      {m.myRoute.remove}
    </button>
  )
}

/** Where the own route stands while it has no card: being planned, failed, or impossible (and why). */
export function MyRouteStatus({ args, mine }: { args: PlanSearch; mine: UseQueryResult<Plan> }) {
  const { m } = useI18n()
  // Line names only: the direction part of each token is for the planner.
  const via = parseVia(args.via).map((v) => parseViaLine(v).name)
  if (!via.length || mine.data?.itineraries.length) return null
  const code = mine.data?.errorCode
  const text = mine.isPending
    ? m.myRoute.planning(via.join(' + '))
    : code && code in m.myRoute.error
      ? m.myRoute.error[code as keyof typeof m.myRoute.error](via)
      : m.myRoute.failed
  return (
    <li className={styles.card} data-my-route={mine.isPending ? 'loading' : 'failed'}>
      <p className={styles.reco}>
        <span className={styles.myBadge}>{m.myRoute.badge}</span>
      </p>
      <div className={styles.foot}>
        {mine.isPending ? (
          <p className={styles.fact} data-tone="live">
            {text}
          </p>
        ) : (
          <p className={styles.fact} data-tone="bad" role="alert">
            {text}
          </p>
        )}
        <RemoveMyRoute args={args} />
      </div>
    </li>
  )
}
