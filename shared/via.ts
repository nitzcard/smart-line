// One line of the user's own route in the URL (`via=26~10234,1~31455`): its name, and optionally the
// direction as the line's stable line_ref ("26" alone = either direction, as older links have it).
// The line_ref also tells the light-rail "1" apart from bus 1.

export interface ViaLine {
  name: string
  lineRef?: number
}

export function parseViaLine(token: string): ViaLine {
  const [name = '', ref] = token.trim().split('~')
  const lineRef = Number(ref)
  return ref && Number.isInteger(lineRef) && lineRef > 0 ? { name: name.trim(), lineRef } : { name: name.trim() }
}

export const formatViaLine = (v: ViaLine) => (v.lineRef ? `${v.name}~${v.lineRef}` : v.name)
