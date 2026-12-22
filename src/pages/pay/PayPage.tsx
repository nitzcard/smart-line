import { useEffect } from 'react'
import { BackLink } from '../../components/BackLink'
import { HeadRow, SheetBody, SheetHead } from '../../components/Sheet'
import { useI18n } from '../../i18n/useI18n'
import { openPayApp, PAY_APPS, payTarget, phoneOf, usePay } from '../../lib/pay'
import { NO_OVERLAY, useStore } from '../../store'
import { Button } from '../../ui/Button'
import { CheckIcon } from '../../ui/Icons'
import rows from '../../ui/Rows.module.css'

/** The payment apps: a tap picks one and opens it. From then on the bar's Pay button opens it at once. */
export function PayPage() {
  const { m } = useI18n()
  const picked = usePay((s) => s.app)
  const pick = usePay((s) => s.pick)
  const phone = phoneOf()
  useEffect(() => useStore.getState().setOverlay(NO_OVERLAY), [])
  return (
    <>
      <SheetHead>
        <HeadRow back={<BackLink to="/" />} title={m.payTitle} subtitle={picked ? m.payChange : m.payPick} />
      </SheetHead>
      <SheetBody>
        <ul className={rows.list}>
          {PAY_APPS.map((app) => (
            <li key={app.id}>
              <Button
                className={rows.row}
                aria-current={picked?.id === app.id || undefined}
                onPress={() => {
                  pick(app)
                  openPayApp(app)
                }}
              >
                <span className={rows.main}>
                  <span className={rows.title}>{m.payApp[app.id]}</span>
                  <span className={rows.meta}>{payTarget(app, phone).direct ? m.payDirect : m.payViaStore}</span>
                </span>
                <span />
                <span className={rows.lead}>{picked?.id === app.id ? <CheckIcon /> : null}</span>
              </Button>
            </li>
          ))}
        </ul>
      </SheetBody>
    </>
  )
}
