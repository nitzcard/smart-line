import type { ReactNode } from 'react'
import type { Route, StopLine } from '../../shared/types'
import { useI18n } from '../i18n/useI18n'
import { useDestination } from '../lib/names'
import rows from '../ui/Rows.module.css'

/** A line row's middle: where it goes, on one line (see useDestination). Under it only what a row may add: a train's
 *  platform, and `children` (an alert note). */
export function LineDestination({
  line,
  children,
}: {
  line: Pick<Route, 'headsign' | 'to_city'> & Pick<StopLine, 'platform'>
  children?: ReactNode
}) {
  const { m } = useI18n()
  const destination = useDestination()
  return (
    <span className={rows.main}>
      <span className={rows.title}>{destination(line)}</span>
      {line.platform != null ? <span className={rows.meta}>{m.train.platform(line.platform)}</span> : null}
      {children ? <span className={rows.meta}>{children}</span> : null}
    </span>
  )
}
