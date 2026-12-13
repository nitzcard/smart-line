import { useEffect } from 'react'
import { useI18n } from '../i18n/useI18n'
import { useName } from '../lib/names'
import { alarm } from '../lib/alarm'
import { useGetOff } from '../lib/getOff'
import { Notice } from '../ui/Banner'
import { Button } from '../ui/Button'
import { BellRingIcon, CloseIcon } from '../ui/Icons'
import styles from './GetOffNotice.module.css'

/**
 * While the bell watches a stop: "Wake me before <stop> · 1.2 km", and Stop. When the rider reaches the stop before,
 * the phone buzzes and beeps, and this turns into "Get off at the next stop".
 */
export function GetOffNotice() {
  const { m } = useI18n()
  const name = useName()
  const { target, phase, meters, stop } = useGetOff()
  useEffect(() => {
    const t = useGetOff.getState().target
    if (phase === 'wake' && t) alarm(m.getOff.wakeTitle, t.name, 'get-off')
  }, [phase, m])
  if (!target) return null
  const wake = phase === 'wake'
  return (
    <Notice className={styles.notice} data-phase={phase} role={wake ? 'alert' : 'status'}>
      <BellRingIcon />
      <p className={styles.text}>
        <b>{wake ? m.getOff.wakeTitle : m.getOff.watching}</b>
        <span>
          <bdi>{name(target.name)}</bdi>
          {phase === 'denied'
            ? ` · ${m.getOff.noLocation}`
            : !wake && meters != null
              ? ` · ${meters >= 1000 ? m.getOff.km((meters / 1000).toFixed(1)) : m.meters(meters)}`
              : ''}
        </span>
      </p>
      <Button className={styles.close} onPress={stop} aria-label={m.getOff.stop} title={m.getOff.stop}>
        <CloseIcon />
      </Button>
    </Notice>
  )
}
