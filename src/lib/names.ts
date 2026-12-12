// Stop, city and operator names in the screen's language. MOT names them in Hebrew; in English the app loads the
// English names the data job took from the feed (shared/names.ts) and keeps Hebrew where the feed has none.
import { useQuery } from '@tanstack/react-query'
import { useCallback } from 'react'
import { type EnglishNames, englishName, NAMES_EN_FILE } from '../../shared/names'
import { useI18n } from '../i18n/useI18n'

/** The English names; empty when the file can't be read (the names then stay in Hebrew). */
async function fetchEnglishNames(): Promise<EnglishNames> {
  try {
    const res = await fetch(`/data/${NAMES_EN_FILE}`)
    return res.ok ? ((await res.json()) as EnglishNames) : {}
  } catch {
    return {}
  }
}

/** `name(hebrew)`: a stop, city, operator or line destination as the screen shows it. */
export function useName() {
  const { lang } = useI18n()
  const { data } = useQuery({
    queryKey: ['names', 'en'],
    queryFn: fetchEnglishNames,
    enabled: lang === 'en',
    staleTime: Infinity,
    gcTime: Infinity,
  })
  return useCallback((he: string) => (lang === 'en' && data ? englishName(he, data) : he), [lang, data])
}
