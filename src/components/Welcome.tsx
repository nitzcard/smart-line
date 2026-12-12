import { useState } from 'react'
import { useI18n } from '../i18n/useI18n'
import { Button } from '../ui/Button'
import buttons from '../ui/Buttons.module.css'
import { Modal } from '../ui/Dialog'
import styles from './Welcome.module.css'

/** Remembered in this browser once the welcome has been closed, so it shows on the very first open only. */
const WELCOMED_KEY = 'fb.welcomed'

function seen() {
  try {
    return localStorage.getItem(WELCOMED_KEY) === '1'
  } catch {
    return true // storage blocked: it could never be remembered, so don't show it on every open
  }
}

/** "Why Smart Line?": a short pitch on the first open, closed with one tap (the button, ✕, a tap outside, Back). */
export function Welcome() {
  const { m } = useI18n()
  const [open, setOpen] = useState(() => !seen())
  if (!open) return null
  const close = () => {
    setOpen(false)
    try {
      localStorage.setItem(WELCOMED_KEY, '1')
    } catch {}
  }
  return (
    <Modal title={m.welcome.title} isOpen onOpenChange={(o) => !o && close()} className={styles.box}>
      <p className={styles.lead}>{m.welcome.lead}</p>
      <ul className={styles.points}>
        {m.welcome.points.map(([head, line]) => (
          <li key={head}>
            <b>{head}</b> {line}
          </li>
        ))}
      </ul>
      <p className={styles.noAds}>{m.welcome.noAds}</p>
      <Button className={buttons.primary} onPress={close}>
        {m.welcome.start}
      </Button>
    </Modal>
  )
}
