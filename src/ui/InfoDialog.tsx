import type { ReactNode } from 'react'
import { cx } from '../lib/cx'
import { Button } from './Button'
import { DialogTrigger, Modal } from './Dialog'
import { CalcIcon, InfoIcon } from './Icons'
import styles from './InfoDialog.module.css'

/** A small "i" (or calculator) button that explains a number, in the app's dialog (ui/Dialog.tsx). */
export function InfoDialog(props: {
  /** Accessible name of the button, e.g. "How 51 min was calculated". */
  label: string
  title: ReactNode
  children: ReactNode
  className?: string
  /** `calc`: a calculator instead of the "i", for a dialog that shows how a number was calculated. */
  icon?: 'info' | 'calc'
}) {
  return (
    <DialogTrigger>
      <Button
        className={cx(styles.button, props.className)}
        aria-label={props.label}
        aria-haspopup="dialog"
        title={props.label}
      >
        {props.icon === 'calc' ? <CalcIcon /> : <InfoIcon />}
      </Button>
      <Modal title={props.title}>{props.children}</Modal>
    </DialogTrigger>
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
