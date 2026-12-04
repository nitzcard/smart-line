import { ToggleButtonGroup } from 'react-aria-components'
import { cx } from '../lib/cx'
import { ToggleButton } from './Button'
import styles from './Segmented.module.css'

/**
 * A row of mutually exclusive options (like iOS segmented controls): react-aria's ToggleButtonGroup, so it is one
 * labelled group that arrow keys move through and screen readers announce with the chosen option.
 * `chips` is for a secondary choice under other controls: separate rounded pills, so it doesn't read as another row of tabs.
 * Segmented.module.css also has `.tab` for a react-aria TabList styled the same way (see ComparePage).
 */
export function Segmented<T extends string>(props: {
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
  variant?: 'chips'
}) {
  return (
    <ToggleButtonGroup
      className={cx(styles.group, props.variant && styles[props.variant])}
      aria-label={props.label}
      selectionMode="single"
      disallowEmptySelection
      selectedKeys={[props.value]}
      onSelectionChange={(keys) => {
        const [next] = keys
        if (next != null) props.onChange(next as T)
      }}
    >
      {props.options.map((o) => (
        <ToggleButton key={o.value} id={o.value} className={styles.option}>
          {o.label}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  )
}
