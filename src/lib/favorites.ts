import { create } from 'zustand'
import { lineKey, type SavedLine } from './history'

// Lines the user starred, each in one direction (each direction has its own line_ref, so it is starred on its own).
// Kept in this browser only (localStorage), in the order starred.

const KEY = 'future-bus:favorite-lines'

function load(): SavedLine[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(raw)
      ? raw.filter(
          (l: SavedLine | null) => !!l && Number.isFinite(l.ref) && Number.isFinite(l.op) && typeof l.name === 'string',
        )
      : []
  } catch {
    return []
  }
}

/** `line` added (at the end) if it isn't in `list`, removed if it is. Exported for tests. */
export function toggleLine(list: SavedLine[], line: SavedLine): SavedLine[] {
  const k = lineKey(line)
  return list.some((l) => lineKey(l) === k) ? list.filter((l) => lineKey(l) !== k) : [...list, line]
}

interface FavoritesState {
  lines: SavedLine[]
  toggle: (line: SavedLine) => void
}

export const useFavorites = create<FavoritesState>()((set, get) => ({
  lines: load(),
  toggle: (line) => {
    // Without the stop it was starred at, or the ride: a past day's ride id would go stale.
    const { stop: _s, ride: _r, ...saved } = line as SavedLine & { stop?: number }
    const lines = toggleLine(get().lines, saved)
    try {
      localStorage.setItem(KEY, JSON.stringify(lines))
    } catch {
      // Private mode or storage full: favorites just aren't remembered.
    }
    set({ lines })
  },
}))

/** Whether this direction of a line is starred. */
export const useIsFavorite = (line: Pick<SavedLine, 'op' | 'ref'>) =>
  useFavorites((s) => s.lines.some((l) => lineKey(l) === lineKey(line)))
