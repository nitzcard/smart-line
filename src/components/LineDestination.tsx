import type { ReactNode } from 'react'
import type { Route, StopLine } from '../../shared/types'
import { useI18n } from '../i18n/useI18n'
import { useDestination } from '../lib/names'
import rows from '../ui/Rows.module.css'

/** A line row's middle: "To <city>" over the last stop (see useDestination); `children`, if any, on a third line
 *  of their own (an alert note), so they never squeeze the last stop's name. A train's platform comes before the last
 *  stop: that name is the one cut short when the row is narrow. */
export function LineDestination({
  line,
  children,
}: {
  line: Pick<Route, 'headsign' | 'to_city' | 'agency' | 'mode'> & Pick<StopLine, 'platform'>
  children?: ReactNode
}) {
  const { m } = useI18n()
  const { title, detail } = useDestination()(line)
  return (
    <span className={rows.main}>
      <span className={rows.title}>{title}</span>
      <span className={rows.meta}>
        {line.platform != null ? <b>{m.train.platform(line.platform)} · </b> : null}
        {detail}
      </span>
      {children ? <span className={rows.meta}>{children}</span> : null}
    </span>
  )
}
