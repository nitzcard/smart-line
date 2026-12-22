import type { Messages } from '../i18n/messages'
import type { Itinerary, Mode } from '../types'

/** "Bus 172" / "Train": how a line is named inside a sentence. */
export const lineName = (m: Messages, mode: Mode, shortName: string) =>
  mode === 'train' || mode === 'cable' ? m.modes[mode] : `${m.modes[mode]} ${m.lineShort(shortName)}`

/** The legs of an itinerary as words, e.g. "Bus 5 then Light rail R". */
export const itinLabel = (m: Messages, it: Itinerary) =>
  it.legs.map((l) => lineName(m, l.route.mode, l.route.short_name)).join(m.joinThen)
