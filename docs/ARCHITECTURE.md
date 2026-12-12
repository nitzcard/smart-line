# Architecture

How Smart Line (קו חכם) fits together. How each number is calculated: [HOW-IT-WORKS.md](HOW-IT-WORKS.md). Which providers to move to: [DATA-PROVIDERS.md](DATA-PROVIDERS.md).

## 1. The big picture

There is no app server. The app answers its own API in the browser: everything scheduled (stops, timetable, lines,
paths) from static files the data job makes from the Ministry of Transport's GTFS feed, and only what MOT doesn't
publish (bus positions now and on past days) from live calls to Stride.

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
 │ unpkg   Hebrew labels   │                 │ bus GPS      │ │  static: the app + /data/    │
 │ Google Fonts            │                 └──────────────┘ │  Worker (worker/): /api/…    │
 └─────────────────────────┘                                  │   geocode, reverse ─► Nominatim
                                                              │   curlbus/<code>   ─► curlbus │
                                                              │   feedback         ─► GitHub  │
                                                              └──────────────▲───────────────┘
                                                                             │ deploy (push + nightly)
                                         GitHub Action: scripts/build-data.ts ┘
                                           MOT GTFS zip ─► /data/stops.json, /data/line-stops/, /data/mot-lines.json,
                                                           /data/shapes/, /data/stop-bearings.json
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
                 mot.ts ── the timetable (/data/line-stops/, mot-lines.json)
                 stops.ts ── stops index (/data/stops.json)
                     │       + spatial grid          │
                 shapes.ts ── route paths, stop directions (/data/)
                 stride.ts ── cache · de-dup · concurrency limit
                     │
            ┌────────┴────────┐
            ▼                 ▼
         Stride       curlbus (via the Worker)

  gtfsImport.ts + linePatterns.ts + stopBearings.ts ── MOT GTFS zip → public/data/  (build time, scripts/build-data.ts)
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

The engine itself calls the Worker's `GET /api/geocode` (addresses for a text), `GET /api/walk` (street walks) and
`GET /api/curlbus/<code>` (live ETAs).

Every `/api` endpoint, its URL and its answer type are one table in `shared/edge.ts`: the Worker types its answers
against it, and the app calls the endpoints only through its `askEdge`, which turns any failure into an `EngineError`
(the Worker's own `code`, else 4xx `bad-input`, anything else or no connection `unavailable`).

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
 page              engine (Web Worker)          /data/ (ours)     Worker ─► curlbus
    │ stop              │                            │                 │
    │ {code: 21378}     │                            │                 │
    │──────────────────►│ stops index: code → stop   │                 │
    │                   │── rides next 2 h ─────────►│ mot-lines.json, │
    │                   │                            │ line-stops/     │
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
 │ Stride   ★★  │ bus GPS now + past   │  │ MOT GTFS ★★★ │ stops, timetable,    │
 │              │ days: live buses,    │  │ (hourly job) │ lines, shapes, arrows│
 │              │ history, traffic     │  │ curlbus  ★★  │ live "next bus" ETAs │
 │ OpenFreeMap  │ map tiles/styles     │  │ Nominatim ★  │ address search       │
 │ unpkg        │ RTL label plugin     │  │ GitHub       │ feedback issues      │
 │ Google Fonts │ fonts                │  │              │                      │
 └──────────────┴──────────────────────┘  └──────────────┴──────────────────────┘
                                            ★ = how much breaks without it
```

| Service                              | If it's down                                                                                  |
| ------------------------------------ | --------------------------------------------------------------------------------------------- |
| **Stride** (Hasadna)                 | no live buses, history or traffic; stops, lines, timetables and plans still work              |
| **curlbus.app**                      | arrivals fall back to the timetable                                                           |
| **MOT GTFS zip** (`gtfs.mot.gov.il`) | the data job keeps the last files: the timetable covers 15 days, so nothing breaks for a week |
| **Nominatim**                        | address search fails; line and stop search still work                                         |
| **OpenFreeMap**                      | blank map; lists still work                                                                   |
| **unpkg**                            | Hebrew map labels render reversed                                                             |
| **Google Fonts**                     | system font                                                                                   |

Endpoints, freshness and gotchas per provider: [HOW-IT-WORKS.md §1](HOW-IT-WORKS.md#1-data-providers).

## 8. Generated data (`public/data/`)

```
 GitHub Action (every push, and every hour)
   ─► npm run data ─► npm run build ─► wrangler deploy
   (public/data/ restored from the last run's cache; the MOT feed is imported again only when it changed, or
    when fewer than 8 days are left in the timetable)

   all from the MOT GTFS zip:
   stops.json              every stop a ride calls at in the window: id, code, name, city, position
   line-stops/<n>.json     each line's stops, ride times between them, and its rides of the next 15 days
                           (route_id % 256 = n)
   mot-lines.json          the window, every running line's name, operator and type, the lines at each stop
   shapes/index.json       route → shape ids
   shapes/<id>.json        each shape delta-encoded in 1e-5 degrees
   stop-bearings.json      the way traffic faces at each stop
   status.json             when the data job last checked MOT, and what came of it (the map's info dialog)
```

The browser reads `stops.json` and `mot-lines.json` once, and a line's few-KB `line-stops` file when it needs it.
All of it can be deleted; `npm run data` rebuilds it in about a minute. Which days the timetable covers, and how a
later day is planned: [SCHEDULE.md](SCHEDULE.md).

## 9. Feedback

```
 💬 button ─► form ─► POST /api/feedback ─► worker/feedback.ts ─► GitHub API ─► issue in the private repo
 (map corner)  message, optional contact,    validates, fences the text          label "feedback"
               + the screen's URL, language, (no @-pings), ≤30 per hour
                 browser
```

The token is a fine-grained GitHub token with **Issues: read and write** on that one repo, kept only as a Worker secret. Without it the form answers "not set up" and nothing is lost silently.

**Screenshot.** A checkbox in the form ("Include a screenshot") takes a picture of the screen under the form when ticked (`src/lib/screenshot.ts`: modern-screenshot, loaded only then; the WebGL map is redrawn once and that frame stands in for its canvas). It is a JPEG under `MAX_SCREENSHOT`, previewed beside the box. The Worker keeps it in the `FeedbackImages` Durable Object (SQLite storage, `worker/feedbackImages.ts`; `wrangler deploy` creates it, no dashboard step) and the issue shows it from `/api/feedback-image/<key>`.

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

How a deploy reaches phones (`public/sw.js`, `src/lib/pwa.ts`): opening the app always loads the newest version
(pages come from the network first). An app left open finds a new version within 30 minutes or on coming back to it,
and switches to it unasked in the first 15 s after it opens or returns from 10+ minutes away; otherwise an "Update"
banner asks, since a reload drops a half-planned trip. "Check for updates" (info dialog, next to the build date; or a
long press on the app icon, which opens `/?update`) looks now and switches at once. The icon, name, shortcuts and the
colour under the app come from `manifest.webmanifest`, which the browser re-reads on its own schedule (about a day);
reinstalling applies it now. The service worker never caches a file fetched after install, and its cache name carries
the build version, so an old build's files cannot be poisoned by the SPA fallback's `index.html`. An open page that asks
for a chunk of a replaced build (`vite:preloadError`) reloads once per tab session instead of staying blank.
