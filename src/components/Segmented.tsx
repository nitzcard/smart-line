import { cx } from '../lib/cx'
import styles from './Segmented.module.css'

/**
 * A row of mutually exclusive options (like iOS segmented controls). Each option is a toggle button
 * with aria-pressed inside a labelled group, so screen readers announce which one is chosen.
 * `chips` is for a secondary choice under other controls: separate rounded pills, so it doesn't read as another row of tabs.
 * `className` is for placement only (margins); looks come from `variant`.
 * Segmented.module.css also has `.tab` for a react-aria TabList styled the same way (see CompareView).
 */
export function Segmented<T extends string>(props: {
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
  variant?: 'compact' | 'multiline' | 'chips'
  className?: string
}) {
  return (
    <div
      className={cx(styles.group, props.variant && styles[props.variant], props.className)}
      role="group"
      aria-label={props.label}
    >
      {props.options.map((o) => (
        <button
          key={o.value}
          className={styles.option}
          type="button"
          aria-pressed={o.value === props.value}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
