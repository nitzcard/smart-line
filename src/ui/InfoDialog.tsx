import { useId, useRef, type ReactNode } from 'react'
import { useI18n } from '../i18n/useI18n'
import { cx } from '../lib/cx'
import { CalcIcon, CloseIcon, InfoIcon } from './Icons'
import styles from './InfoDialog.module.css'

/**
 * A small "i" (or calculator) button that explains a number. Opens a native modal <dialog>: focus moves into it,
 * Escape or a click outside closes it, and focus returns to the button. No library needed.
 */
export function InfoDialog(props: {
  /** Accessible name of the button, e.g. "How 51 min was calculated". */
  label: string
  title: ReactNode
  children: ReactNode
  className?: string
  /** `calc`: a calculator instead of the "i", for a dialog that shows how a number was calculated. */
  icon?: 'info' | 'calc'
}) {
  const { m } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  return (
    <>
      <button
        type="button"
        className={cx(styles.button, props.className)}
        aria-label={props.label}
        aria-haspopup="dialog"
        title={props.label}
        onClick={() => dialog.current?.showModal()}
      >
        {props.icon === 'calc' ? <CalcIcon /> : <InfoIcon />}
      </button>
      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-labelledby={titleId}
        // A click on the backdrop lands on the <dialog> itself; clicks on its content land on children.
        onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      >
        <div className={styles.inner}>
          <div className={styles.head}>
            <h3 id={titleId} className={styles.title}>
              {props.title}
            </h3>
            <button type="button" className={styles.close} aria-label={m.close} onClick={() => dialog.current?.close()}>
              <CloseIcon />
            </button>
          </div>
          {props.children}
        </div>
      </dialog>
    </>
  )
}

/** Label / value rows inside an InfoDialog. */
export function InfoRows({
  rows,
}: {
  rows: readonly (readonly [label: ReactNode, value: ReactNode] | null | false)[]
}) {
  return (
    <dl className={styles.rows}>
      {rows
        .filter((r) => !!r)
        .map(([k, v], i) => (
          <div key={i}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
    </dl>
  )
}

/** A short labelled paragraph inside an InfoDialog: a small heading line, then the sentence under it. */
export function InfoNote({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <section className={styles.note}>
      <h4>{label}</h4>
      <p>{children}</p>
    </section>
  )
}
