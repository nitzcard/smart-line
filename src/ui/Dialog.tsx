import type { FormEvent, ReactNode } from 'react'
import { Dialog as AriaDialog, DialogTrigger, Heading, Modal as AriaModal, ModalOverlay } from 'react-aria-components'
import { useI18n } from '../i18n/useI18n'
import { cx } from '../lib/cx'
import { Button } from './Button'
import styles from './InfoDialog.module.css'
import { CloseIcon } from './Icons'

// The app's one dialog: react-aria's modal, so every dialog opens, closes and holds focus the same way. Focus moves
// in and stays in while it is open; Escape, a tap outside, or its close button closes it; focus goes back to the
// button that opened it. It is drawn at the end of <body>, so it never takes the text style of where it sits (a
// card's one-line minutes, a subtitle).
//
//   <DialogTrigger>
//     <Button …>Open</Button>
//     <Modal title="…">…</Modal>
//   </DialogTrigger>
//
// For one opened from code, give the Modal `isOpen` and `onOpenChange` instead of wrapping it in a trigger.

export { DialogTrigger }

export function Modal(props: {
  /** The dialog's heading and accessible name. Without one, give `label`. */
  title?: ReactNode
  label?: string
  children: ReactNode
  /** Classes for the dialog's padded inner box. */
  className?: string
  isOpen?: boolean
  onOpenChange?: (open: boolean) => void
  /** A form instead of the plain box: the dialog's content and its submit button live in it. */
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void
}) {
  const { m } = useI18n()
  const head = (
    <div className={cx(styles.head, !props.title && styles.headless)}>
      {props.title ? (
        <Heading slot="title" level={3} className={styles.title}>
          {props.title}
        </Heading>
      ) : null}
      <Button slot="close" className={styles.close} aria-label={m.close}>
        <CloseIcon />
      </Button>
    </div>
  )
  return (
    <ModalOverlay className={styles.overlay} isDismissable isOpen={props.isOpen} onOpenChange={props.onOpenChange}>
      <AriaModal className={styles.dialog}>
        <AriaDialog aria-label={props.title ? undefined : props.label} className={styles.box}>
          {props.onSubmit ? (
            <form className={cx(styles.inner, props.className)} onSubmit={props.onSubmit}>
              {head}
              {props.children}
            </form>
          ) : (
            <div className={cx(styles.inner, props.className)}>
              {head}
              {props.children}
            </div>
          )}
        </AriaDialog>
      </AriaModal>
    </ModalOverlay>
  )
}
