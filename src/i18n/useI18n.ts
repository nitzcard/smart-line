import { createContext, use } from 'react'
import type { Lang } from '../types'
import type { Messages } from './messages'

export interface I18n {
  lang: Lang
  dir: 'rtl' | 'ltr'
  m: Messages
  setLang: (lang: Lang) => void
  time: (iso: string | null | undefined) => string
  day: (ymd: string) => string
}

export const I18nContext = createContext<I18n | null>(null)

export function useI18n() {
  const ctx = use(I18nContext)
  if (!ctx) throw new Error('useI18n must be used inside <I18nProvider>')
  return ctx
}
