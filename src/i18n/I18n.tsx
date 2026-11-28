import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { fmtDay, fmtTime } from '../lib/format'
import type { Lang } from '../types'
import { MESSAGES } from './messages'
import { I18nContext, type I18n } from './useI18n'

const STORAGE_KEY = 'fb.lang'

function savedLang(): Lang {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'en' ? 'en' : 'he'
  } catch {
    return 'he'
  }
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(savedLang)
  const dir = lang === 'he' ? 'rtl' : 'ltr'

  // <html lang/dir> drives every logical CSS property, so the whole layout mirrors with it.
  useEffect(() => {
    const root = document.documentElement
    root.lang = lang
    root.dir = dir
    document.title = MESSAGES[lang].appName
  }, [lang, dir])

  const value = useMemo<I18n>(
    () => ({
      lang,
      dir,
      m: MESSAGES[lang],
      setLang: (next) => {
        setLangState(next)
        try {
          localStorage.setItem(STORAGE_KEY, next)
        } catch {
          // private mode: the choice just won't persist
        }
      },
      time: (iso) => fmtTime(iso, lang),
      day: (ymd) => fmtDay(ymd, lang),
    }),
    [lang, dir],
  )
  return <I18nContext value={value}>{children}</I18nContext>
}
