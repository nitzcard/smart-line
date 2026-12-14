import { useEffect, useState } from 'react'
import { useI18n } from '../i18n/useI18n'
import { BUILT_AT } from '../lib/dataStatus'
import { applyUpdate, useAppUpdate } from '../lib/pwa'
import { Banner, Notice } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Dialog'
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
 * A new version's two steps (lib/pwa.ts): "Updating in the background…" while it downloads, then "Update ready ·
 * Install update" (with its changelog under "What's new") once it can be switched to. Installing reloads the app.
 */
export function UpdatePrompt() {
  const { m, lang, dir } = useI18n()
  const state = useAppUpdate((s) => s.state)
  const changes = useChanges(state === 'ready')
  const [later, setLater] = useState(false)
  const [open, setOpen] = useState(false)
  if (state === 'downloading') return <Notice role="status">{m.appUpdate.downloading}</Notice>
  if (state !== 'ready' || later) return null
  return (
    <>
      <Banner
        role="status"
        title={m.appUpdate.ready}
        hint={
          changes.length ? (
            <Button className={styles.more} onPress={() => setOpen(true)}>
              {m.appUpdate.whatsNew} ({changes.length})
            </Button>
          ) : (
            m.appUpdate.hint
          )
        }
        action={m.appUpdate.action}
        onAction={applyUpdate}
        closeLabel={m.appUpdate.later}
        onClose={() => setLater(true)}
      />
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
