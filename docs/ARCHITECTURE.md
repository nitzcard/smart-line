# Architecture

How Smart Line (קו חכם) fits together. How each number is calculated: [HOW-IT-WORKS.md](HOW-IT-WORKS.md). Which providers to move to: [DATA-PROVIDERS.md](DATA-PROVIDERS.md).

## 1. The big picture

There is no app server. The app answers its own API in the browser, from static files and live calls to Stride.

```
 ┌──────────────────────────── phone / desktop browser ─────────────────────────────┐
 │  React 19 app (src/)                          engine (src/engine/, a Web Worker)  │
 │   Router ── the screen is the URL               the app's API: planner, insights, │
 │   Query  ── every /api call, polling  ───────►  lines, stops, traffic             │
 │   MapLibre ── the map                           in-memory cache                    │
 └───────┬───────────────────────────────────────────┬───────────────┬──────────────┘
         │ direct from browser                       │ direct        │ same origin
         ▼                                           ▼               ▼
 ┌─────────────────────────┐                 ┌──────────────┐ ┌──────────────────────────────┐
 │ OpenFreeMap tiles+styles│                 │ Stride       │ │ Cloudflare (smart)      │
 │ unpkg   Hebrew labels   │                 │ times, GPS   │ │  static: the app + /data/    │
 │ Google Fonts            │                 └──────────────┘ │  Worker (worker/): /api/…    │
 └─────────────────────────┘                                  │   geocode, reverse ─► Nominatim
                                                              │   curlbus/<code>   ─► curlbus │
                                                              │   feedback         ─► GitHub  │
                                                              └──────────────▲───────────────┘
                                                                             │ deploy (push + nightly)
                                         GitHub Action: scripts/build-data.ts ┘
                                           MOT GTFS zip ─► /data/shapes/, /data/stop-bearings.json, /data/line-stops/
                                           Stride       ─► /data/stops/<date>.json
```

Why these pieces stay off the browser: the MOT zip rejects requests from web pages (and is 170 MB); curlbus
doesn't allow browser calls; Nominatim's policy forbids search-as-you-type straight from browsers; the feedback
token is a secret.

## 2. Processes: dev vs production

```
 npm run data  (once; reruns fetch only what's new)  ─► public/data/

 npm run dev / npm run preview                     production (Cloudflare Workers)
 ─────────────────────────────                     ───────────────────────────────
 browser ─► :5173 Vite+ server                     browser ─► smart.scion-legible-tusk.workers.dev
              ├─ app (hot reload) + public/data/              ├─ /api/*  → worker/index.ts
              └─ /api/* → worker/index.ts (dev.ts)            └─ else   → dist/ (app + data)
```

Static files (`public/_headers`): `/assets/*` (hashed) cache for a year, `/data/*` for an hour. A path with no file (`/stop/123`) gets `index.html` and the client router takes over.

## 3. Code layout

```
 shared/types.ts, engine.ts ◄── imported everywhere: data shapes, and the table of Operations
     ▲             ▲                 ▲
 src/engine/     src/               worker/
  operations.ts   router.tsx ─ URL ⇄ screen        index.ts ─ the Cloudflare Worker
  worker.ts       App.tsx    ─ map + search + sheet dev.ts   ─ the same, inside Vite
                  pages/, components/, ui/, map/, lib/, i18n/

 e2e/ ─ Playwright, Operations faked over the network      scripts/ ─ data build, screenshots
 public/ ─ icon, manifest, _headers                  public/data/, data/ ─ generated, never edit
```

## 4. Engine modules

```
                 operations.ts  (one function per Operation), run by worker.ts
      ┌─────────┬──────────┼───────────┬────────────┬──────────────┐
      ▼         ▼          ▼           ▼            ▼              ▼
  transit.ts planner.ts myroute.ts insights.ts  traffic.ts     search: addresses
  lines,     direct +   user's own  history,     traffic        from the Worker's
  rides,     1 change   line chain  replay,      along a        /api/geocode
  vehicles                          risk, live   path
      │         │          │           │         trafficBus
      └─────────┴────┬─────┴───────────┘         trafficGeo
                     ▼                               │
                 stops.ts ── daily stops index       │
                     │       + spatial grid          │
                 shapes.ts ── route paths, stop directions (/data/)
                 stride.ts ── cache · de-dup · concurrency limit
                     │
            ┌────────┴────────┐
            ▼                 ▼
         Stride       curlbus (via the Worker)

  gtfsImport.ts + stopBearings.ts ── MOT GTFS zip → public/data/  (build time, scripts/build-data.ts)
```

### Operations

The screens ask everything through the Engine client (`src/lib/engine.ts`): `ask(operation, args)`, typed by the
table in `shared/engine.ts`. The client sends Engine Operations to the Web Worker as a message and Edge Operations
to the Worker over HTTP; in e2e tests it sends all of them to `/__engine/<op>`, which the test answers. A failure
comes back as an `EngineError` with a code (`bad-input`, `not-found`, `unavailable`, `feedback-off`,
`rate-limit`) that the screens translate.

| Operation     | Returns                                         | Answered by |
| ------------- | ----------------------------------------------- | ----------- |
| `stopsInArea` | stops in a map box (at most `STOP_CAP`)         | engine      |
| `nearStops`   | stops around a point                            | engine      |
| `search`      | lines, stops and addresses matching a text      | engine      |
| `stop`        | lines and next arrivals at a stop               | engine      |
| `line`        | a line's path, stops and live buses             | engine      |
| `vehicles`    | a line's live buses only                        | engine      |
| `timetable`   | a line's departures from a stop                 | engine      |
| `ride`        | one ride's stops and shape                      | engine      |
| `plan`        | trip options between two points                 | engine      |
| `planDirect`  | the trip options with no transfer (shown first) | engine      |
| `nextLines`   | lines that can come next in the user's route    | engine      |
| `insights`    | history, replay, transfer risk, live estimate   | engine      |
| `trafficPath` | traffic pieces along a path                     | engine      |
| `reverse`     | the address at a point                          | Worker      |
| `feedback`    | opens a GitHub issue from the feedback form     | Worker      |

The engine itself calls the Worker's `GET /api/geocode` (addresses for a text) and `GET /api/curlbus/<code>`
(live ETAs).

## 5. The browser app

```
 URL  /stop/21378 ──► router.tsx ──► StopPage
                                        │ useQuery
                                        ▼
                               lib/queries.ts ── refresh rate; cache key = [operation, args]
                                        │         (buses 15 s, arrivals 20–30 s)
                                        ▼
                               lib/engine.ts ── message to the engine (or fetch, for the Worker's Operations)

 zustand store.ts ── trip ends, sheet height, selection, overlays (not in URL)
 localStorage     ── language, destinations and lines you go back to
                     (browser only: no accounts, nothing about users anywhere else)
 i18n/messages    ── every string, Hebrew + English; Hebrew mirrors RTL
```

## 6. One request, end to end (tap a stop)

```
 page              engine (Web Worker)            Stride        Worker ─► curlbus
    │ stop              │                            │                 │
    │ {code: 21378}     │                            │                 │
    │──────────────────►│ stops index: code → stop   │                 │
    │                   │── rides next 2 h ─────────►│                 │
    │                   │── live ETAs ───────────────┼────────────────►│
    │                   │◄───────────────────────────│   (in parallel) │
    │                   │◄───────────────────────────┼─────────────────│
    │                   │ merge: live ETA if any,    │                 │
    │                   │ else timetable             │                 │
    │◄──────────────────│ (cached in this tab; the   │                 │
    │  render           │  Worker caches curlbus 15s │                 │
    │                   │  for everyone)             │                 │
    │ ... refresh every 20–30 s while the screen is open ...          │
```

## 7. Outside services

```
       from the browser                       from the Worker / the data build
 ┌──────────────┬──────────────────────┐  ┌──────────────┬──────────────────────┐
 │ Stride   ★★★ │ timetable, GPS now + │  │ curlbus  ★★  │ live "next bus" ETAs │
 │              │ history: almost all  │  │ Nominatim ★  │ address search       │
 │ OpenFreeMap  │ map tiles/styles     │  │ GitHub       │ feedback issues      │
 │ unpkg        │ RTL label plugin     │  │ MOT GTFS ★★  │ route shapes, stop   │
 │ Google Fonts │ fonts                │  │ (nightly)    │ arrows (no key)      │
 └──────────────┴──────────────────────┘  └──────────────┴──────────────────────┘
                                            ★ = how much breaks without it
```

| Service                              | If it's down                                                     |
| ------------------------------------ | ---------------------------------------------------------------- |
| **Stride** (Hasadna)                 | almost everything stops working                                  |
| **curlbus.app**                      | arrivals fall back to the timetable                              |
| **MOT GTFS zip** (`gtfs.mot.gov.il`) | the nightly build keeps the last shapes; nothing breaks for days |
| **Nominatim**                        | address search fails; line and stop search still work            |
| **OpenFreeMap**                      | blank map; lists still work                                      |
| **unpkg**                            | Hebrew map labels render reversed                                |
| **Google Fonts**                     | system font                                                      |

Endpoints, freshness and gotchas per provider: [HOW-IT-WORKS.md §1](HOW-IT-WORKS.md#1-data-providers).

## 8. Generated data (`public/data/`)

```
 GitHub Action (every push; 21:30 Israel for MOT's evening feed; 00:20, 01:20, 06:20 for Stride's new day)
   ─► npm run data ─► npm run build ─► wrangler deploy
   (public/data/ restored from the last run's cache, so only what's new is fetched)

   stops/<date>.json  ◄── Stride /gtfs_stops, each service date of the last 30 days (planning a later day
   stops/index.json        uses the same weekday up to 4 weeks back); a date isn't there until Stride has it
   shapes/index.json  ◄── MOT GTFS zip, only when its Last-Modified changes:
   shapes/<id>.json        route → shape ids; each shape delta-encoded in 1e-5 degrees
   stop-bearings.json      the way traffic faces at each stop
   line-stops/<n>.json     each line's stops and ride times (route_id % 256 = n): the planner's transfers
```

In the browser, the map, nearby stops and search use today's stops file, or until it's published (just after
midnight) the newest published day, at once: stop codes and positions barely change. They look for today's again
every 5 minutes. The planner needs the exact service day's stop ids: that file, or Stride directly if it isn't
published. All of it can be deleted; `npm run data` rebuilds it in about a minute.

## 9. Feedback

```
 💬 button ─► form ─► POST /api/feedback ─► worker/feedback.ts ─► GitHub API ─► issue in the private repo
 (map corner)  message, optional contact,    validates, fences the text          label "feedback"
               + the screen's URL, language, (no @-pings), ≤30 per hour
                 browser
```

The token is a fine-grained GitHub token with **Issues: read and write** on that one repo, kept only as a Worker secret. Without it the form answers "not set up" and nothing is lost silently.

## 10. Configuration and deploy

| Setting         | Where                                          | Meaning                            |
| --------------- | ---------------------------------------------- | ---------------------------------- |
| `GITHUB_TOKEN`  | Worker secret (dev: shell, or `gh auth token`) | lets the feedback form open issues |
| `FEEDBACK_REPO` | `wrangler.jsonc` vars (dev: the origin remote) | `owner/name` that gets the issues  |

```
 git push main ─► GitHub Action (.github/workflows/deploy.yml) ─► Cloudflare Workers (free)
   npm ci ─► npm run data ─► npm run build ─► npx wrangler@4 deploy
   secrets: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID
```

From a laptop: `npx wrangler login` once, then `npm run deploy`.
