import { useState } from 'react'
import { useI18n } from '../i18n/useI18n'
import { applyUpdate, useAppUpdate } from '../lib/pwa'
import { CloseIcon, UpdateIcon } from '../ui/Icons'
import styles from './UpdatePrompt.module.css'

/**
 * "A new version is ready · Update": shown once a new version has downloaded (lib/pwa.ts). Laid out like the
 * update snackbars of Android apps: a bar at the bottom in the inverse colours (it stands apart from the cards on
 * the map), an update icon, one action, and a close button for "later".
 */
export function UpdatePrompt() {
  const { m } = useI18n()
  const ready = useAppUpdate((s) => s.ready)
  const [later, setLater] = useState(false)
  if (!ready || later) return null
  return (
    <div className={styles.update} role="status">
      <span className={styles.icon}>
        <UpdateIcon />
      </span>
      <span className={styles.text}>
        <b>{m.appUpdate.ready}</b>
        <span className={styles.hint}>{m.appUpdate.hint}</span>
      </span>
      <button type="button" className={styles.action} onClick={applyUpdate}>
        {m.appUpdate.action}
      </button>
      <button
        type="button"
        className={styles.later}
        aria-label={m.appUpdate.later}
        title={m.appUpdate.later}
        onClick={() => setLater(true)}
      >
        <CloseIcon />
      </button>
    </div>
  )
}
