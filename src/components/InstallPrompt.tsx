import { useState } from 'react'
import { useI18n } from '../i18n/useI18n'
import { useInstall } from '../lib/install'
import { Banner } from '../ui/Banner'

/** "Install Smart Line": shown while the browser offers installing, until the user closes it (remembered). */
export function InstallPrompt() {
  const { m } = useI18n()
  const install = useInstall()
  const [later, setLater] = useState(() => {
    try {
      return localStorage.getItem('fb.install-later') === '1'
    } catch {
      return false
    }
  })
  if (!install || later) return null
  return (
    <Banner
      label={m.installApp}
      title={m.appName}
      hint={m.installWhy}
      action={m.installApp}
      onAction={install}
      closeLabel={m.installLater}
      onClose={() => {
        setLater(true)
        try {
          localStorage.setItem('fb.install-later', '1')
        } catch {}
      }}
    />
  )
}
