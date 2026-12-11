import { useI18n } from '../i18n/useI18n'
import { alertText } from '../lib/alerts'
import { cx } from '../lib/cx'
import type { ServiceAlert } from '../types'
import { Button } from '../ui/Button'
import { DialogTrigger, Modal } from '../ui/Dialog'
import { AlertIcon } from '../ui/Icons'
import styles from './AlertNote.module.css'

/**
 * Announced service changes (a detour, a cancelled stop) as one line: the first one's title, and how many more.
 * Pressing it opens the full text of each. Nothing when there are none.
 */
export function AlertNote({ alerts, className }: { alerts: ServiceAlert[]; className?: string }) {
  const { m, lang } = useI18n()
  const first = alerts[0]
  if (!first) return null
  return (
    <DialogTrigger>
      <Button className={cx(styles.note, className)} data-alert-note="">
        <AlertIcon />
        <span className={styles.title} dir="auto">
          {alertText(first.header, lang)}
        </span>
        {alerts.length > 1 ? <span className={styles.more}>{m.alerts.more(alerts.length - 1)}</span> : null}
      </Button>
      <Modal title={m.alerts.title}>
        <ul className={styles.list}>
          {alerts.map((a) => (
            <li key={a.id}>
              <b dir="auto">{alertText(a.header, lang)}</b>
              {a.description.he ? <p dir="auto">{alertText(a.description, lang)}</p> : null}
            </li>
          ))}
        </ul>
        <p className={styles.source}>{m.alerts.source}</p>
      </Modal>
    </DialogTrigger>
  )
}
