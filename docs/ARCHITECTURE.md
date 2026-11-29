# Architecture

How Smart Line (קו חכם) fits together. How each number is calculated: [HOW-IT-WORKS.md](HOW-IT-WORKS.md). Which providers to move to: [DATA-PROVIDERS.md](DATA-PROVIDERS.md).

## 1. The big picture

```
 ┌──────────────────── phone / desktop browser ────────────────────┐
 │  React 19 app (src/)                                             │
 │   Router ── the screen is the URL      zustand ── UI-only state  │
 │   Query  ── every /api call, polling   MapLibre ── the map       │
 └────────┬─────────────────────────────────────────┬──────────────┘
          │ /api/*  (same origin)                    │ direct from browser
          ▼                                          ▼
 ┌─────────────────────────────┐        ┌───────────────────────────┐
 │  Node server (server/)      │        │ OpenFreeMap  tiles+styles │
 │   node:http, no framework   │        │ unpkg        Hebrew labels│
 │   runs .ts directly         │        │ Google Fonts              │
 │   serves dist/ + the API    │        └───────────────────────────┘
 │   in-memory cache           │
 └──┬────────┬────────┬────────┬┘
    ▼        ▼        ▼        ▼
 ┌──────┐ ┌───────┐ ┌───────┐ ┌──────────┐
 │Stride│ │curlbus│ │MOT    │ │Nominatim │
 │      │ │       │ │GTFS   │ │(+TomTom, │
 │times,│ │live   │ │zip    │ │ optional)│
 │GPS   │ │ETAs   │ │shapes │ │addresses │
 └──────┘ └───────┘ └───┬───┘ └──────────┘
                        ▼
                 data/  (generated, gitignored)
```

## 2. Processes: dev vs production

```
 npm run dev                                 npm run build && npm start
 ───────────                                 ──────────────────────────
 browser ─► :5173 Vite+ dev server           browser ─► :PORT (default 5173)
              │  hot reload                               one Node process
              │  /api/* proxied                           ├─ /api/*  → handlers
              ▼                                           └─ else   → dist/ files
            :8787 Node API (--watch)
```

Static files: `/assets/*` (hashed) cache for a year, everything else `no-cache`. A path with no file (`/stop/123`) gets `index.html` and the client router takes over.

## 3. Code layout

```
 shared/types.ts ◄──────── imported by both sides: one source of API shapes
     ▲          ▲
     │          │
 server/      src/
  index.ts      router.tsx ─ URL ⇄ screen
   │            App.tsx    ─ map + search card + sheet
   │            views/     ─ one per screen (home, stop, line, plan, compare)
   │            components/, map/, lib/, i18n/
   ▼
 e2e/ ─ Playwright against the real app      scripts/ ─ dev runner, screenshots
 public/ ─ icon, manifest                    data/ ─ generated, never edit
```

## 4. Server modules

```
                      index.ts  (routes + query validation → 400 on bad input)
      ┌─────────┬──────────┼───────────┬────────────┬───────────┐
      ▼         ▼          ▼           ▼            ▼           ▼
  transit.ts planner.ts myroute.ts insights.ts  traffic.ts  geocode.ts
  lines,     direct +   user's own  history,     traffic     address
  rides,     1 change   line chain  replay,      along a     search
  vehicles                          risk, live   path        │
      │         │          │           │         trafficBus  │
      └─────────┴────┬─────┴───────────┘         trafficGeo  │
                     ▼                               │       ▼
                 stops.ts ── daily stops index       │   Nominatim
                     │       + spatial grid          │   (+TomTom)
                     ▼                               ▼
                 stride.ts ── cache · de-dup · concurrency limit
                     │
            ┌────────┴────────┐
            ▼                 ▼
         Stride            curlbus

  gtfsShapes.ts + stopBearings.ts ── MOT GTFS zip → data/gtfs/  (used by transit.ts)
```

### API

| Endpoint                  | Returns                                       |
| ------------------------- | --------------------------------------------- |
| `GET /api/stops`          | stops in a map box                            |
| `GET /api/stops/near`     | stops around a point                          |
| `GET /api/search`         | lines, stops and addresses matching a text    |
| `GET /api/reverse`        | the address at a point                        |
| `GET /api/stop`           | lines and next arrivals at a stop             |
| `GET /api/line`           | a line's path, stops and live buses           |
| `GET /api/line/timetable` | a line's departures from a stop               |
| `GET /api/ride`           | one ride's stops and shape                    |
| `GET /api/plan`           | trip options between two points               |
| `GET /api/plan/lines`     | trips on the user's own lines                 |
| `POST /api/insights`      | history, replay, transfer risk, live estimate |
| `POST /api/traffic/path`  | traffic pieces along a path                   |
| `POST /api/feedback`      | opens a GitHub issue from the feedback form   |

## 5. The browser app

```
 URL  /stop/21378 ──► router.tsx ──► StopView
                                        │ useQuery
                                        ▼
                               lib/queries.ts ── cache key + refresh rate
                                        │         (buses 15 s, arrivals 20–30 s)
                                        ▼
                               lib/api.ts ── fetch /api/...

 zustand store.ts ── trip ends, sheet height, selection, overlays (not in URL)
 localStorage     ── language, destinations and lines you go back to
                     (browser only: no accounts, nothing about users on the server)
 i18n/messages    ── every string, Hebrew + English; Hebrew mirrors RTL
```

## 6. One request, end to end (tap a stop)

```
 browser               server                     Stride            curlbus
    │ GET /api/stop        │                          │                 │
    │ ?code=21378          │                          │                 │
    │─────────────────────►│ stops index: code → stop │                 │
    │                      │── rides next 2 h ───────►│                 │
    │                      │── live ETAs ─────────────┼────────────────►│
    │                      │◄─────────────────────────│   (in parallel) │
    │                      │◄─────────────────────────┼─────────────────│
    │                      │ merge: live ETA if any,  │                 │
    │                      │ else timetable           │                 │
    │◄─────────────────────│ (cached: the next user   │                 │
    │  render              │  asking costs nothing)   │                 │
    │ ... refresh every 20–30 s while the screen is open ...           │
```

## 7. Outside services

```
            server calls                         browser calls
 ┌──────────────┬──────────────────────┐  ┌──────────────┬──────────────────┐
 │ Stride   ★★★ │ timetable, GPS now + │  │ OpenFreeMap  │ map tiles/styles │
 │              │ history: almost all  │  │ unpkg        │ RTL label plugin │
 │ curlbus  ★★  │ live "next bus" ETAs │  │ Google Fonts │ fonts            │
 │ MOT GTFS ★★  │ route shapes, stop   │  └──────────────┴──────────────────┘
 │              │ arrows (no key)      │
 │ Nominatim ★  │ address search       │   ★ = how much breaks without it
 │ TomTom   opt │ house numbers (key)  │
 └──────────────┴──────────────────────┘
```

| Service                                 | If it's down                                          |
| --------------------------------------- | ----------------------------------------------------- |
| **Stride** (Hasadna)                    | almost everything stops working                       |
| **curlbus.app**                         | arrivals fall back to the timetable                   |
| **MOT GTFS zip** (`gtfs.mot.gov.il`)    | lines drawn stop-to-stop; stop arrows missing         |
| **Nominatim**                           | address search fails; line and stop search still work |
| **TomTom** (only with `TOMTOM_API_KEY`) | search uses Nominatim alone                           |
| **OpenFreeMap**                         | blank map; lists still work                           |
| **unpkg**                               | Hebrew map labels render reversed                     |
| **Google Fonts**                        | system font                                           |

Endpoints, freshness and gotchas per provider: [HOW-IT-WORKS.md §1](HOW-IT-WORKS.md#1-data-providers).

## 8. Generated data (`data/`)

```
 server start ──┬─► gtfsShapes: MOT zip changed? ──yes─► gtfs/shapes.bin, shapes.json,
                │    (then every 6 h)                    gtfs/stop-bearings.json
                │
 first request ─┴─► stops: today's file? ──no─► Stride /gtfs_stops ──ok──► stops-YYYY-MM-DD.json
 of the day                                          │ fails
                                                     ▼
                                    older file on disk? ─no─► yesterday's from Stride

 every TomTom call ─► tomtom-usage.json (monthly cap 19,000)
```

All of it can be deleted; the server rebuilds it. On a host that wipes its disk on restart, the first minutes after a restart are slower.

## 9. Feedback

```
 💬 button ─► form ─► POST /api/feedback ─► server/feedback.ts ─► GitHub API ─► issue in the private repo
 (map corner)  message, optional contact,    validates, fences the text         label "feedback"
               + the screen's URL, language, (no @-pings), ≤30 per hour
                 browser
```

The token is a fine-grained GitHub token with **Issues: read and write** on that one repo, kept only in Render's environment. Without it the form answers "not set up" and nothing is lost silently.

## 10. Configuration and deploy

| Variable               | Default                       | Meaning                             |
| ---------------------- | ----------------------------- | ----------------------------------- |
| `PORT`                 | 5173                          | port for the app and API            |
| `TOMTOM_API_KEY`       | unset                         | turns on TomTom house-number search |
| `TOMTOM_MONTHLY_LIMIT` | 19000                         | TomTom calls per month per API      |
| `GITHUB_TOKEN`         | unset                         | lets the feedback form open issues  |
| `FEEDBACK_REPO`        | the repo Render deployed from | `owner/name` that gets the issues   |

Read from `.env` if present (see `.env.example`).

```
 git push main ─► GitHub ─► Render (render.yaml, free, Frankfurt)
                              npm ci && npm run build ─► npm start
                              sleeps after 15 min idle; disk wiped on restart
```
