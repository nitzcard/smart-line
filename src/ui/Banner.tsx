import type { ComponentProps, ReactNode } from 'react'
import { cx } from '../lib/cx'
import { CloseIcon } from './Icons'
import styles from './Banner.module.css'
import { Button } from './Button'

/** The column under the top edge that holds every notice and prompt, one under another, so none covers another. */
export function Notices({ children }: { children: ReactNode }) {
  return <div className={styles.notices}>{children}</div>
}

/** A notice in `Notices` (the map's toast, "still loading…"): a div on the same card as `Banner`. */
export function Notice({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={cx(styles.card, className)} />
}

/**
 * A prompt under the top edge with the app icon, a title and a line under it, one action and a close button: "Install
 * the app". (A new version's prompt is a quieter pill above the map buttons: components/UpdatePrompt.)
 */
export function Banner(props: {
  title: ReactNode
  hint: ReactNode
  action: string
  onAction: () => void
  closeLabel: string
  onClose: () => void
  label?: string
}) {
  return (
    <aside className={cx(styles.card, styles.banner)} aria-label={props.label}>
      <img className={styles.icon} src="/icons/icon-192.png" alt="" width={40} height={40} />
      <p className={styles.text}>
        <b>{props.title}</b>
        <span>{props.hint}</span>
      </p>
      <Button className={styles.action} onPress={props.onAction}>
        {props.action}
      </Button>
      <Button className={styles.close} aria-label={props.closeLabel} title={props.closeLabel} onPress={props.onClose}>
        <CloseIcon />
      </Button>
    </aside>
  )
}
