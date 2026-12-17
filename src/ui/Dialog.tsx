import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { Dialog as AriaDialog, DialogTrigger, Heading, Modal as AriaModal, ModalOverlay } from 'react-aria-components'
import { useI18n } from '../i18n/useI18n'
import { cx } from '../lib/cx'
import { Button } from './Button'
import styles from './InfoDialog.module.css'
import { CloseIcon } from './Icons'

// The app's one dialog: react-aria's modal, so every dialog opens, closes and holds focus the same way. Focus moves
// in and stays in while it is open; Escape, a tap outside, its close button, or (phones) pulling it down closes it; focus goes back to the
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

/**
 * While a dialog is open, the app's Back (the phone's back button, lib/back.ts) closes it before anything else, as
 * a window's would. ui/ can't reach that module, so the dialog announces itself with an `app:overlay` event.
 */
function AnnounceToBack({ close }: { close: () => void }) {
  const id = useId()
  const latest = useRef(close)
  useLayoutEffect(() => {
    latest.current = close
  })
  useEffect(() => {
    const announce = (detail: { id: string; close?: () => void }) =>
      window.dispatchEvent(new CustomEvent('app:overlay', { detail }))
    announce({ id, close: () => latest.current() })
    return () => void announce({ id })
  }, [id])
  return null
}

/** Phones: the dialog is a sheet from the bottom edge (InfoDialog.module.css). */
const PHONE_MQ = '(max-width: 899.98px)'

/**
 * On a phone, pulling the sheet down by its grip or title closes it, as a native bottom sheet does: past a quarter
 * of its height, or flicked down. Short of that it springs back. A tap on the close button is still a tap.
 */
function swipeDown(close: () => void) {
  return (e: ReactPointerEvent<HTMLElement>) => {
    if (!e.isPrimary || e.button !== 0 || !window.matchMedia(PHONE_MQ).matches) return
    const sheet = e.currentTarget.closest<HTMLElement>(`.${styles.dialog}`)
    if (!sheet) return
    const y0 = e.clientY
    let dy = 0
    let last = { y: y0, t: e.timeStamp }
    let speed = 0
    let dragging = false
    const move = (ev: PointerEvent) => {
      dy = Math.max(0, ev.clientY - y0)
      if (!dragging && dy < 6) return
      dragging = true
      const dt = ev.timeStamp - last.t
      if (dt > 0) speed = (ev.clientY - last.y) / dt
      last = { y: ev.clientY, t: ev.timeStamp }
      sheet.style.transition = 'none'
      sheet.style.transform = `translateY(${dy}px)`
    }
    const end = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      if (!dragging) return
      sheet.style.transition = ''
      // The close animation starts from where the finger left it (its keyframes give only the end).
      if (dy > sheet.offsetHeight / 4 || speed > 0.5) close()
      else sheet.style.transform = ''
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }
}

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
  const head = (close: () => void) => (
    <div className={cx(styles.head, !props.title && styles.headless)} onPointerDown={swipeDown(close)}>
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
          {({ close }) => (
            <>
              <AnnounceToBack close={close} />
              <div className={styles.grip} aria-hidden onPointerDown={swipeDown(close)}>
                <span />
              </div>
              {props.onSubmit ? (
                <form className={cx(styles.inner, props.className)} onSubmit={props.onSubmit}>
                  {head(close)}
                  {props.children}
                </form>
              ) : (
                <div className={cx(styles.inner, props.className)}>
                  {head(close)}
                  {props.children}
                </div>
              )}
            </>
          )}
        </AriaDialog>
      </AriaModal>
    </ModalOverlay>
  )
}
