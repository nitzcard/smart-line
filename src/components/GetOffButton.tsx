import { useI18n } from '../i18n/useI18n'
import { cx } from '../lib/cx'
import { useGetOff, type GetOffStop } from '../lib/getOff'
import { ToggleButton } from '../ui/Button'
import { BellIcon, BellRingIcon } from '../ui/Icons'
import styles from './GetOffButton.module.css'

/**
 * The bell that wakes the rider before a stop (lib/getOff.ts): on while it watches for this stop. `before` is the
 * stop before it on the ride. Pressing another stop's bell moves the alarm there.
 */
export function GetOffButton({
  stop,
  before,
  className,
}: {
  stop: GetOffStop
  before?: { lat: number; lon: number } | null
  className?: string
}) {
  const { m } = useI18n()
  const on = useGetOff((s) => s.target?.code === stop.code)
  return (
    <ToggleButton
      className={cx(styles.bell, className)}
      isSelected={on}
      onChange={(sel) => (sel ? useGetOff.getState().start({ ...stop, before }) : useGetOff.getState().stop())}
      aria-label={on ? m.getOff.cancel : m.getOff.set}
      title={on ? m.getOff.cancel : m.getOff.set}
      data-get-off=""
    >
      {on ? <BellRingIcon /> : <BellIcon />}
    </ToggleButton>
  )
}
