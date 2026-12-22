import { useI18n } from '../i18n/useI18n'
import { openPayApp, usePay } from '../lib/pay'
import { PayIcon } from '../ui/Icons'
import { Link } from './Link'

/**
 * Pay for the ride: opens the payment app picked before, over the screen that lists them (so coming back, another can
 * be picked). With none picked yet, only that screen. Phones only: a computer can't scan the bus's code.
 */
export function PayButton({ className }: { className: string }) {
  const { m } = useI18n()
  const app = usePay((s) => s.app)
  return (
    <Link
      to="/pay"
      className={className}
      aria-label={app ? m.payWith(m.payApp[app.id]) : m.payTitle}
      onClick={() => {
        if (app) openPayApp(app)
      }}
    >
      <PayIcon />
    </Link>
  )
}
