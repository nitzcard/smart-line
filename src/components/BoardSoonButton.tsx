import { useI18n } from '../i18n/useI18n'
import { cx } from '../lib/cx'
import { useBoardSoon, type BoardSoonTarget } from '../lib/boardSoon'
import { ToggleButton } from '../ui/Button'
import { BellIcon, BellRingIcon } from '../ui/Icons'
import styles from './GetOffButton.module.css'

/** The bell that buzzes when the ride's bus nears the boarding stop (lib/boardSoon.ts): on while it watches. */
export function BoardSoonButton({ target, className }: { target: BoardSoonTarget; className?: string }) {
  const { m } = useI18n()
  const on = useBoardSoon((s) => s.target?.code === target.code && s.target.lineRef === target.lineRef)
  return (
    <ToggleButton
      className={cx(styles.bell, className)}
      isSelected={on}
      onChange={(sel) => (sel ? useBoardSoon.getState().start(target) : useBoardSoon.getState().stop())}
      aria-label={on ? m.boardSoon.cancel : m.boardSoon.set}
      title={on ? m.boardSoon.cancel : m.boardSoon.set}
      data-board-soon=""
    >
      {on ? <BellRingIcon /> : <BellIcon />}
    </ToggleButton>
  )
}
