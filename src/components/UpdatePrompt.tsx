import { useState } from 'react'
import { useI18n } from '../i18n/useI18n'
import { applyUpdate, useAppUpdate } from '../lib/pwa'
import styles from './UpdatePrompt.module.css'

/** "A new version is ready · Update": shown once a new version has downloaded (lib/pwa.ts). */
export function UpdatePrompt() {
  const { m } = useI18n()
  const ready = useAppUpdate((s) => s.ready)
  const [later, setLater] = useState(false)
  if (!ready || later) return null
  return (
    <div className={styles.update} role="status" data-ripple-local>
      <span className={styles.text}>{m.appUpdate.ready}</span>
      <button type="button" className={styles.later} onClick={() => setLater(true)}>
        {m.appUpdate.later}
      </button>
      <button type="button" className={styles.action} onClick={applyUpdate}>
        {m.appUpdate.action}
      </button>
    </div>
  )
}
