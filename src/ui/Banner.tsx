import type { ComponentProps, ReactNode } from 'react'
import { cx } from '../lib/cx'
import { CloseIcon } from './Icons'
import styles from './Banner.module.css'

/** The column under the top edge that holds every notice and prompt, one under another, so none covers another. */
export function Notices({ children }: { children: ReactNode }) {
  return <div className={styles.notices}>{children}</div>
}

/** A notice in `Notices` (the map's toast, "still loading…"): a div on the same card as `Banner`. */
export function Notice({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={cx(styles.card, className)} />
}

/**
 * The app's one prompt: a bar under the top edge with the app icon, a title and a line under it, one action and a
 * close button. "Install the app" and "A new version is ready" both use it, so every prompt looks the same.
 */
export function Banner(props: {
  title: ReactNode
  hint: ReactNode
  action: string
  onAction: () => void
  closeLabel: string
  onClose: () => void
  /** `status` when it appears by itself (a new version): screen readers announce it. */
  role?: 'status'
  label?: string
}) {
  return (
    <aside
      className={cx(styles.card, styles.banner)}
      role={props.role}
      aria-label={props.label}
      data-ripple-local // dismissed, nothing is left behind it: its ink goes with it (lib/ripple.ts)
    >
      <img className={styles.icon} src="/icons/icon-192.png" alt="" width={40} height={40} />
      <p className={styles.text}>
        <b>{props.title}</b>
        <span>{props.hint}</span>
      </p>
      <button type="button" className={styles.action} onClick={props.onAction}>
        {props.action}
      </button>
      <button
        type="button"
        className={styles.close}
        aria-label={props.closeLabel}
        title={props.closeLabel}
        onClick={props.onClose}
      >
        <CloseIcon />
      </button>
    </aside>
  )
}
