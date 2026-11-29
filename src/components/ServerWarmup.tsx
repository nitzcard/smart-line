import { useEffect, useRef } from 'react'
import { useI18n } from '../i18n/useI18n'
import { useServerWarmingUp } from '../lib/queries'
import styles from './ServerWarmup.module.css'

/**
 * While the server is still loading its data, a modal over everything: the app behind it is dimmed and
 * can't be used (a modal dialog makes the rest of the page inert), and it can't be dismissed. It closes by
 * itself once the server answers that it's ready.
 */
export function ServerWarmup() {
  const { m } = useI18n()
  const warmingUp = useServerWarmingUp()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = dialog.current
    if (!d) return
    if (warmingUp && !d.open) d.showModal()
    else if (!warmingUp && d.open) d.close()
  }, [warmingUp])
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="warmup-title"
      aria-describedby="warmup-text"
      // Escape would otherwise close it: the app isn't usable yet.
      onCancel={(e) => e.preventDefault()}
    >
      <span className={styles.spinner} aria-hidden="true" />
      <h2 id="warmup-title" className={styles.title}>
        {m.warmingUp.title}
      </h2>
      <p id="warmup-text" className={styles.text} role="status">
        {m.warmingUp.text}
      </p>
      <p className={styles.checking}>{m.warmingUp.checking}</p>
    </dialog>
  )
}
