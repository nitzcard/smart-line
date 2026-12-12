// English names for the Hebrew ones MOT's feed gives stops, cities and operators. The data job writes them to
// public/data/NAMES_EN_FILE from the feed's translations.txt (gtfsImport.ts); the app loads that file only in
// English (src/lib/names.ts) and shows a name in Hebrew when the feed has no English for it.

export const NAMES_EN_FILE = 'names-en.json'

/** Hebrew name → English name. */
export type EnglishNames = Record<string, string>

/**
 * The key a Hebrew name is looked up by: MOT writes ת"א in one file and ת''א in another, with stray spaces.
 */
export const hebrewKey = (s: string) => s.replaceAll("''", '"').replace(/\s+/g, ' ').trim()

/** MOT writes some English names with stray spaces around a slash ("TA University /Disembark"). */
export const tidyEnglish = (s: string) => s.replace(/\s*\/\s*/g, '/').trim()

/**
 * A name in English when the feed has one, else as it is. A line's destination joins a stop and its city
 * ("stop-city", from the line's long name) and a stop name may join two streets ("a/b"): when the whole has no
 * English name, it is put together from its parts', if every part has one.
 */
export function englishName(he: string, en: EnglishNames): string {
  const t = hebrewKey(he)
  const whole = en[t]
  if (whole) return whole
  // The first split at a dash where both halves have English names: city names hold dashes too.
  for (let i = t.indexOf('-'); i > 0; i = t.indexOf('-', i + 1)) {
    const stop = en[hebrewKey(t.slice(0, i))] ?? slashed(t.slice(0, i), en)
    const city = en[hebrewKey(t.slice(i + 1))]
    if (stop && city) return `${stop}, ${city}`
  }
  return slashed(t, en) ?? he
}

function slashed(t: string, en: EnglishNames) {
  const parts = t.split('/').map((p) => en[hebrewKey(p)])
  return parts.length > 1 && parts.every(Boolean) ? parts.join('/') : undefined
}
