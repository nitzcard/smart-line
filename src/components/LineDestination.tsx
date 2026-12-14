import type { ReactNode } from 'react'
import type { Route } from '../../shared/types'
import { useDestination } from '../lib/names'
import rows from '../ui/Rows.module.css'

/** A line row's middle: "To <city>" over the last stop (see useDestination); `children` follow on the second line. */
export function LineDestination({
  line,
  children,
}: {
  line: Pick<Route, 'headsign' | 'to_city' | 'agency' | 'mode'>
  children?: ReactNode
}) {
  const { title, detail } = useDestination()(line)
  return (
    <span className={rows.main}>
      <span className={rows.title}>{title}</span>
      <span className={rows.meta}>
        {detail}
        {children}
      </span>
    </span>
  )
}
