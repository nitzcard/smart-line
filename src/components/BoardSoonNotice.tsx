import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useI18n } from '../i18n/useI18n'
import { alarm } from '../lib/alarm'
import { useBoardSoon } from '../lib/boardSoon'
import { useName } from '../lib/names'
import { queries } from '../lib/queries'
import { Notice } from '../ui/Banner'
import { Button } from '../ui/Button'
import { BellRingIcon, CloseIcon } from '../ui/Icons'
import styles from './GetOffNotice.module.css'

/**
 * While the bus-coming bell watches (lib/boardSoon.ts): "Line 5 to <stop> · in 7 min", and Stop. It polls the stop's
 * live arrivals, and buzzes when the bus is a few minutes away and again when it is at the stop.
 */
export function BoardSoonNotice() {
  const { m } = useI18n()
  const name = useName()
  const { target, phase, min, stop } = useBoardSoon()
  const { data } = useQuery({
    ...queries.stopLive(target?.code ?? 0),
    enabled: !!target,
    refetchIntervalInBackground: true,
  })
  useEffect(() => {
    if (data) useBoardSoon.getState().update(data.lines, Date.now())
  }, [data])
  useEffect(() => {
    const t = useBoardSoon.getState().target
    if (!t || phase === 'watching') return
    alarm(phase === 'near' ? m.boardSoon.near(t.line) : m.boardSoon.here(t.line), t.name, 'board-soon')
  }, [phase, m])
  if (!target) return null
  const ring = phase !== 'watching'
  return (
    <Notice className={styles.notice} data-phase={ring ? 'wake' : phase} role={ring ? 'alert' : 'status'}>
      <BellRingIcon />
      <p className={styles.text}>
        <b>
          {phase === 'here'
            ? m.boardSoon.here(target.line)
            : phase === 'near'
              ? m.boardSoon.near(target.line)
              : m.boardSoon.watching(target.line)}
        </b>
        <span>
          <bdi>{name(target.name)}</bdi>
          {phase === 'here' ? '' : ` · ${min == null ? m.boardSoon.noLive : m.boardSoon.inMin(min)}`}
        </span>
      </p>
      <Button className={styles.close} onPress={stop} aria-label={m.boardSoon.stop} title={m.boardSoon.stop}>
        <CloseIcon />
      </Button>
    </Notice>
  )
}
