// Stop, city and operator names in the screen's language. MOT names them in Hebrew; in English the app loads the
// English names the data job took from the feed (shared/names.ts) and keeps Hebrew where the feed has none.
import { useQuery } from '@tanstack/react-query'
import { type ReactNode, useCallback } from 'react'
import { destinationLine, headsignStop } from '../../shared/headsign'
import { type EnglishNames, englishName, NAMES_EN_FILE } from '../../shared/names'
import type { Route } from '../../shared/types'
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

/** `destination(line)`: a line's destination on one line, as every line row and the line screen show it. */
export function useDestination() {
  const { m } = useI18n()
  const name = useName()
  return useCallback(
    (l: Pick<Route, 'headsign' | 'to_city'>): ReactNode =>
      m.toward(destinationLine(name(headsignStop(l)), l.to_city ? name(l.to_city) : '')),
    [m, name],
  )
}
