import { useEffect, useSyncExternalStore } from 'react'
import { DESKTOP_MQ } from '../map/mapApi'
import { useStore, type Snap } from '../store'

/**
 * The sheet's snap heights. On phones the lowest one folds the sheet down to its grip and the trip bar at its foot, so
 * nearly the whole map shows; on desktop there is no bar and the sheet is a side panel anyway.
 */
export function sheetHeights(): Record<Snap, number> {
  const searchBottom = document.getElementById('search')?.getBoundingClientRect().bottom ?? 0
  const avail = Math.max(160, window.innerHeight - searchBottom - 10)
  // The bar sits at the foot of the sheet; folded, the sheet is its grip (the first child) over the bar.
  const bar = document.getElementById('trip-bar')
  const grip = document.getElementById('sheet')?.firstElementChild as HTMLElement | null | undefined
  const min = bar ? (grip?.offsetHeight ?? 15) + bar.offsetHeight : 132
  return { min: Math.min(min, avail), half: Math.min(Math.round(window.innerHeight * 0.6), avail), full: avail }
}

const desktopMq = window.matchMedia(DESKTOP_MQ)
const onDesktopChange = (fn: () => void) => {
  desktopMq.addEventListener('change', fn)
  return () => desktopMq.removeEventListener('change', fn)
}
/** True from 900px: the side-panel layout. */
export const useIsDesktop = () => useSyncExternalStore(onDesktopChange, () => desktopMq.matches)
export const setSheetHeight = (px: number) => document.documentElement.style.setProperty('--sheet-h', `${px}px`)

/** Keep `--sheet-h` right when the desktop/mobile breakpoint is crossed. */
export function useBreakpointSync() {
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_MQ)
    const onChange = () => setSheetHeight(sheetHeights()[useStore.getState().snap])
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
}
