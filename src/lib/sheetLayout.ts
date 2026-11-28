import { useEffect } from 'react'
import { DESKTOP_MQ } from '../map/mapApi'
import { useStore, type Snap } from '../store'

export function sheetHeights(): Record<Snap, number> {
  const searchBottom = document.getElementById('search')?.getBoundingClientRect().bottom ?? 0
  const avail = Math.max(160, window.innerHeight - searchBottom - 10)
  return { min: Math.min(132, avail), half: Math.min(Math.round(window.innerHeight * 0.6), avail), full: avail }
}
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
