import { create } from 'zustand'
import { isSavedLine, lineKey, loadList, saveList, type SavedLine } from './history'

// Lines the user starred, each in one direction (each direction has its own line_ref, so it is starred on its own).
// Kept in this browser only (localStorage), in the order starred.

const KEY = 'future-bus:favorite-lines'

type LineId = Pick<SavedLine, 'op' | 'ref'> & Partial<Pick<SavedLine, 'mode' | 'name' | 'to'>>

/**
 * The same line in the same direction, wherever it was starred. One direction can run as several route variants
 * (each its own line_ref, e.g. a variant that skips a stretch), so a star given at one stop has to show at every
 * stop of that line and direction: same operator, mode, number and destination counts as the same line.
 */
export function sameLine(a: LineId, b: LineId) {
  if (lineKey(a) === lineKey(b)) return true
  const to = (l: LineId) => l.to?.trim()
  return !!a.name && a.op === b.op && a.mode === b.mode && a.name === b.name && !!to(a) && to(a) === to(b)
}

/** `line` added (at the end) if it isn't in `list`, removed (with its other variants) if it is. Exported for tests. */
export function toggleLine(list: SavedLine[], line: SavedLine): SavedLine[] {
  return list.some((l) => sameLine(l, line)) ? list.filter((l) => !sameLine(l, line)) : [...list, line]
}

interface FavoritesState {
  lines: SavedLine[]
  toggle: (line: SavedLine) => void
}

export const useFavorites = create<FavoritesState>()((set, get) => ({
  lines: loadList(KEY, isSavedLine),
  toggle: (line) => {
    // Without the stop it was starred at, or the ride: a past day's ride id would go stale.
    const { stop: _s, ride: _r, ...saved } = line as SavedLine & { stop?: number }
    const lines = toggleLine(get().lines, saved)
    saveList(KEY, lines)
    set({ lines })
  },
}))

/** Whether this direction of a line is starred (at any stop, in any of its route variants). */
export const useIsFavorite = (line: LineId) => useFavorites((s) => s.lines.some((l) => sameLine(l, line)))
