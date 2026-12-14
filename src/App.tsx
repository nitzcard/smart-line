import { Outlet, useLocation, useNavigate, useRouterState } from '@tanstack/react-router'
import { lazy, Suspense, useEffect, useRef } from 'react'
import { MapControls, Toast } from './components/MapControls'
import { SearchCard, TripBar } from './components/SearchCard'
import { BoardSoonNotice } from './components/BoardSoonNotice'
import { GetOffNotice } from './components/GetOffNotice'
import { InstallPrompt } from './components/InstallPrompt'
import { UpdatePrompt } from './components/UpdatePrompt'
import { Welcome } from './components/Welcome'
import { Notices } from './ui/Banner'
import { Sheet } from './components/Sheet'
import { focusScreenTitle } from './lib/screenFocus'
import { useBreakpointSync, useIsDesktop } from './lib/sheetLayout'
import { useAutoPlan } from './lib/nav'
import { useHistory } from './lib/history'
import { useFavorites } from './lib/favorites'
import { useApplyTheme } from './lib/theme'
import { useSwipeBack } from './lib/swipeBack'
import { closeTopLayer, MAP_POPUP_RANK, useBack } from './lib/back'
import { MapView } from './map/MapView'
import { useStore } from './store'

const COMPARE = '/plan/compare'

// Opened on demand and the only users of react-aria besides the compare screen: keep them out of the first load,
// but fetch them once the app is idle, so a tap on the search box opens it at once instead of after a download.
const loadSearchOverlay = () => import('./components/SearchOverlay')
const SearchOverlay = lazy(() => loadSearchOverlay().then((mod) => ({ default: mod.SearchOverlay })))
function usePreloadOnIdle() {
  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 1500))
    idle(() => void loadSearchOverlay())
  }, [])
}

/**
 * The sheet reacts to the screen: full for comparing, back to half after it. With nothing of the person's own yet (no
 * places, no starred lines), the app opens on home folded, with the map and the destination field; with them, home's
 * half shows their next lines. The sheet comes up to half on the first screen after it.
 */
function useLayoutForScreen(pathname: string) {
  const prev = useRef<string | null>(null)
  useEffect(() => {
    const was = prev.current
    prev.current = pathname
    useStore.setState((s) => ({
      snap:
        pathname === COMPARE
          ? 'full'
          : was === COMPARE
            ? 'half'
            : was === null
              ? pathname === '/' && !useHistory.getState().destinations.length && !useFavorites.getState().lines.length
                ? 'min'
                : s.snap
              : s.snap === 'min'
                ? 'half'
                : s.snap,
    }))
  }, [pathname])
}

/** After in-app navigation, focus the new screen's heading so keyboard and screen-reader users land on it. */
function useFocusScreenTitle(href: string) {
  const last = useRef(href)
  useEffect(() => {
    if (last.current === href) return // first render: the page itself just loaded
    last.current = href
    focusScreenTitle()
  }, [href])
}

/**
 * Escape clears the search and goes back to the start: home, no destination, starting from here, leaving now.
 * (Back, the arrow at the start of the title row, still goes one screen back.) Anything that handles Escape
 * itself (a dialog, an open list, the search overlay, the route builder) goes first and marks the key as handled.
 */
function useEscapeReset() {
  const navigate = useNavigate()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
      // Open things Escape closes first: a dialog, an open list, a combobox or menu showing its popup. A plain
      // disclosure (a stop with its timetable open, `aria-expanded` with no popup) does not hold Escape.
      if (
        document.querySelector(
          'dialog[open], [role="dialog"], [role="listbox"], [role="combobox"][aria-expanded="true"], [aria-haspopup][aria-expanded="true"]',
        )
      )
        return
      // A popup on the map closes first, as Back would close it (lib/back.ts).
      if (closeTopLayer(MAP_POPUP_RANK)) return e.preventDefault()
      const s = useStore.getState()
      const initial = !s.to && !!s.from?.me && s.when.mode === 'now' && !s.pickFor
      if (initial && window.location.pathname === '/') return
      e.preventDefault()
      void navigate({ to: '/' })
      s.resetTrip()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [navigate])
}

/**
 * Leaving a screen (Back, the system back button, a link) also closes the trip panel and the search list,
 * which would otherwise stay open over the new screen. Keyed on the screen, not the whole address: a new
 * time re-plans on the same screen, and the panel it was typed in stays open.
 */
function useCloseSearchOnNavigate(pathname: string) {
  const last = useRef(pathname)
  useEffect(() => {
    if (last.current === pathname) return
    last.current = pathname
    useStore.setState({ searchFor: null, tripOpen: false })
  }, [pathname])
}

/** The app shell: map, search card and sheet stay mounted; the router fills the sheet. */
/** Away this long, coming back to the app counts as opening it again. */
const REOPEN_AFTER_MS = 10 * 60_000

/**
 * The app opens on where you are: at start, and again when it comes back to the front after a long while (a phone
 * keeps an installed app alive in the background, so opening it is often a resume, not a start). Only on the home
 * screen with nothing in progress: a stop, a line or a trip being planned stays as it was.
 */
function useLocateOnOpen() {
  useEffect(() => {
    useStore.getState().locate(true, true)
    let hiddenAt = 0
    const onVisibility = () => {
      if (document.hidden) return void (hiddenAt = Date.now())
      const away = hiddenAt && Date.now() - hiddenAt >= REOPEN_AFTER_MS
      hiddenAt = 0
      const s = useStore.getState()
      if (away && !s.to && !s.searchFor && !s.tripOpen) s.locate(true, true)
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])
}

export function App() {
  const pathname = useLocation({ select: (l) => l.pathname })
  const href = useLocation({ select: (l) => l.href })
  // The screen on show, not the address just typed: the router changes the address a moment before it swaps
  // the screens, and keying on the address remounted the old screen (home) with the new key, re-running its
  // on-mount reset (home deselects the stop the map had just focused).
  const screenKey = useRouterState({
    select: (s) => {
      const leaf = s.matches.at(-1)
      return leaf ? `${leaf.pathname}${JSON.stringify(leaf.search)}` : s.location.href
    },
  })
  const searchFor = useStore((s) => s.searchFor)
  const desktop = useIsDesktop()
  useBreakpointSync()
  useApplyTheme()
  useAutoPlan()
  useCloseSearchOnNavigate(pathname)
  useLayoutForScreen(pathname)
  useFocusScreenTitle(href)
  useEscapeReset()
  usePreloadOnIdle()
  useBack()
  useSwipeBack(pathname !== '/')
  useLocateOnOpen()
  return (
    <>
      <MapView />
      <SearchCard />
      <MapControls />
      <Sheet bottom={desktop ? null : <TripBar />}>
        {/* A new screen starts fresh (scroll position, local state). */}
        <Outlet key={screenKey} />
      </Sheet>
      {searchFor ? (
        <Suspense fallback={null}>
          <SearchOverlay end={searchFor} />
        </Suspense>
      ) : null}
      <Notices>
        <BoardSoonNotice />
        <GetOffNotice />
        <Toast />
        <UpdatePrompt />
        <InstallPrompt />
      </Notices>
      <Welcome />
    </>
  )
}
