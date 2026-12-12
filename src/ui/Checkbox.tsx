import type { ReactNode } from 'react'
import { Checkbox as AriaCheckbox } from 'react-aria-components'
import { TickIcon } from './Icons'
import styles from './Checkbox.module.css'

/** A checkbox with its label: react-aria's, so the whole row is one target and the box ticks on touch, mouse or keys. */
export function Checkbox(props: {
  isSelected: boolean
  onChange: (on: boolean) => void
  isDisabled?: boolean
  children: ReactNode
}) {
  return (
    <AriaCheckbox
      className={styles.row}
      isSelected={props.isSelected}
      onChange={props.onChange}
      isDisabled={props.isDisabled}
    >
      <span className={styles.box} aria-hidden>
        <TickIcon />
      </span>
      {props.children}
    </AriaCheckbox>
  )
}
