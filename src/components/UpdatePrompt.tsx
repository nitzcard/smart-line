import { useState } from 'react'
import { useI18n } from '../i18n/useI18n'
import { applyUpdate, useAppUpdate } from '../lib/pwa'
import { Banner } from '../ui/Banner'

/** "A new version is ready · Update": shown once a new version has downloaded (lib/pwa.ts). Same bar as "install". */
export function UpdatePrompt() {
  const { m } = useI18n()
  const ready = useAppUpdate((s) => s.ready)
  const [later, setLater] = useState(false)
  if (!ready || later) return null
  return (
    <Banner
      role="status"
      title={m.appUpdate.ready}
      hint={m.appUpdate.hint}
      action={m.appUpdate.action}
      onAction={applyUpdate}
      closeLabel={m.appUpdate.later}
      onClose={() => setLater(true)}
    />
  )
}
