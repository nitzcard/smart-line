import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Navigate,
  Outlet,
  parseSearchWith,
  stringifySearchWith,
} from '@tanstack/react-router'
import { App } from './App'
import { replaceStepsWithScreens } from './lib/back'
import { parseCompareSearch, parseLineSearch, parsePlanSearch, useTripFromUrl } from './lib/nav'
import { HomePage } from './pages/home/HomePage'
import { LinePage } from './pages/line/LinePage'
import { PayPage } from './pages/pay/PayPage'
import { PlanPage } from './pages/plan/PlanPage'
import { StopPage } from './pages/stop/StopPage'
import { useStore } from './store'

// The current screen lives in the URL, so the phone's back button and shared links work:
//   /                      home
//   /stop/25609            a stop (by the code on its sign; ids change daily)
//   /line?ref=…&op=…       a line
//   /plan?from=…&to=…      trip options
//   /plan/compare?…&a&b    two options side by side
//   /pay                   the payment apps
//   /docs/README.md        the project's Markdown files (from the info dialog), a page of their own
// In the app (all but /docs) the map, search card and sheet stay mounted; only the sheet content changes.

const rootRoute = createRootRoute({ notFoundComponent: () => <Navigate to="/" replace /> })

/** The app shell (map, search card, sheet) around every screen but the docs. */
const appRoute = createRoute({ getParentRoute: () => rootRoute, id: 'app', component: App })

const homeRoute = createRoute({ getParentRoute: () => appRoute, path: '/', component: HomePage })

const stopRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/stop/$code',
  params: { parse: (p) => ({ code: Number(p.code) }), stringify: (p) => ({ code: String(p.code) }) },
  component: function StopRoute() {
    return <StopPage code={stopRoute.useParams().code} />
  },
})

const lineRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/line',
  validateSearch: parseLineSearch,
  // A line is shown instead of a trip: the trip's destination goes, so the search shows the line, not an old
  // trip. (Browser Back to the plan brings it back from the address.) No re-plan: with no destination there is
  // nothing to plan.
  onEnter: () => {
    if (useStore.getState().to) useStore.setState({ to: null })
  },
  component: function LineRoute() {
    const search = lineRoute.useSearch()
    // Another direction is a fresh screen: its path, stops and camera are drawn again.
    return <LinePage key={search.dir} search={search} />
  },
})

const planRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/plan',
  validateSearch: parsePlanSearch,
  component: function PlanLayout() {
    useTripFromUrl(planRoute.useSearch())
    return <Outlet />
  },
})

const planIndexRoute = createRoute({
  getParentRoute: () => planRoute,
  path: '/',
  component: function PlanIndexRoute() {
    return <PlanPage args={planRoute.useSearch()} />
  },
})

const compareRoute = createRoute({
  getParentRoute: () => planRoute,
  path: '/compare',
  validateSearch: parseCompareSearch,
  component: lazyRouteComponent(() => import('./pages/plan/compare/ComparePage'), 'CompareRoute'),
})

const payRoute = createRoute({ getParentRoute: () => appRoute, path: '/pay', component: PayPage })

// Linked from the info dialog: the project's Markdown files, as a page of their own (no map, no sheet).
// /docs lists them, /docs/<path> reads one, /docs/<path>#heading opens it at that heading.
const docsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/docs/$',
  // Lazy: Markdown rendering (marked) is only for this screen.
  component: lazyRouteComponent(() => import('./pages/docs/DocsPage'), 'DocsRoute'),
})

const routeTree = rootRoute.addChildren([
  appRoute.addChildren([
    homeRoute,
    stopRoute,
    lineRoute,
    payRoute,
    planRoute.addChildren([planIndexRoute, compareRoute]),
  ]),
  docsRoute,
])

export const router = createRouter({
  routeTree,
  // Plain query strings (?from=32.1,34.8) instead of the default JSON-encoded values; validateSearch parses them.
  parseSearch: parseSearchWith((v) => v),
  stringifySearch: stringifySearchWith(JSON.stringify),
})

replaceStepsWithScreens(router.history)

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
