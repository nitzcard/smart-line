import type { ReactNode } from 'react'
import { I18nProvider } from 'react-aria-components'
import { useI18n } from '../i18n/useI18n'

/**
 * react-aria takes direction, keyboard behaviour and formats from this locale. Used only inside the
 * lazily loaded screens that use react-aria, so the library stays out of the first page load.
 */
export function AriaLocale({ children }: { children: ReactNode }) {
  const { lang } = useI18n()
  return <I18nProvider locale={lang === 'he' ? 'he-IL' : 'en-GB'}>{children}</I18nProvider>
}
