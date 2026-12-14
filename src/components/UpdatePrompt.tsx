import { useEffect, useState } from 'react'
import { useI18n } from '../i18n/useI18n'
import { BUILT_AT } from '../lib/dataStatus'
import { applyUpdate, useAppUpdate } from '../lib/pwa'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Dialog'
import { CloseIcon } from '../ui/Icons'
import styles from './UpdatePrompt.module.css'

type Change = { time: string; he: string; en: string }

/** What the waiting version changed: the commits newer than the one running (public changelog.json, made at build). */
function useChanges(ready: boolean) {
  const [changes, setChanges] = useState<Change[]>([])
  useEffect(() => {
    if (!ready) return
    let stale = false
    fetch('/changelog.json', { cache: 'no-store' })
      .then((res) => (res.ok ? (res.json() as Promise<Change[]>) : []))
      .then((all) => !stale && setChanges(all.filter((c) => Date.parse(c.time) > Date.parse(BUILT_AT)).slice(0, 8)))
      .catch(() => {}) // no list is fine: the prompt still works
    return () => void (stale = true)
  }, [ready])
  return changes
}

/**
 * A new version's two steps (lib/pwa.ts), in the map's small pills above its buttons (MapControls), so neither
 * covers the search or the sheet: a quiet "Updating in the background…" pill while it downloads, then one compact
 * row, "Update ready" with "What's new" under it, "Install update" and "Later", once it can be switched to.
 * Installing reloads the app; nothing reloads by itself.
 */
export function UpdatePrompt() {
  const { m, lang, dir } = useI18n()
  const state = useAppUpdate((s) => s.state)
  const changes = useChanges(state === 'ready')
  const [later, setLater] = useState(false)
  const [open, setOpen] = useState(false)
  if (state === 'downloading')
    return (
      <div className={styles.pill} role="status">
        <span className={styles.spinner} aria-hidden="true" />
        {m.appUpdate.downloading}
      </div>
    )
  if (state !== 'ready' || later) return null
  return (
    <>
      <aside className={styles.ready} role="status">
        <Button className={styles.install} onPress={applyUpdate}>
          {m.appUpdate.action}
        </Button>
        <p className={styles.text}>
          <b>{m.appUpdate.ready}</b>
          {changes.length ? (
            <Button className={styles.more} onPress={() => setOpen(true)}>
              {m.appUpdate.whatsNew} ({changes.length})
            </Button>
          ) : (
            <span>{m.appUpdate.hint}</span>
          )}
        </p>
        <Button
          className={styles.close}
          aria-label={m.appUpdate.later}
          title={m.appUpdate.later}
          onPress={() => setLater(true)}
        >
          <CloseIcon />
        </Button>
      </aside>
      <Modal title={m.appUpdate.whatsNew} isOpen={open} onOpenChange={setOpen}>
        <ul className={styles.list} dir={dir} lang={lang}>
          {changes.map((c) => (
            <li key={c.time}>{c[lang]}</li>
          ))}
        </ul>
        <p className={styles.note}>{m.appUpdate.hint}</p>
      </Modal>
    </>
  )
}
