# קו חכם (Smart Line): prototype

**Live: https://smart.scion-legible-tusk.workers.dev** (deployed from `main` by `.github/workflows/deploy.yml`)

A mobile-first Israeli public-transport app that picks the best way to your destination using **what actually happens on the road**, not just the timetable.

![Smart Line on a phone: routes ranked by real trips, how each time was calculated, and two routes compared](docs/screenshots/showcase.png)

```
npm install
npm run data         # build the static data into public/data/ (stops, route shapes): ~1 min, reruns fetch only what's new
npm run dev          # http://localhost:5173: Vite+ dev server, with the Worker's /api endpoints built in
npm run build        # type-check + production build into dist/
npm run preview      # build, then serve dist/ like production
npm run deploy       # build, then deploy to Cloudflare Workers (needs `npx wrangler login`)
npm run check        # typecheck, lint, tests and build, all at once
```

There is no app server. The app answers its own API in the browser (`src/engine/`, in a Web Worker). Everything
scheduled (stops, timetable, lines, route paths) comes from static files an hourly GitHub Action builds from the
Ministry of Transport's GTFS feed, and shows at once. Stride is asked only for what MOT doesn't publish: bus
positions now and on past days (live buses, history, traffic), which fill in after. A small Cloudflare Worker (`worker/`) does the
few things a browser can't: address search, live ETAs (curlbus) and feedback.

Hebrew and English: the round map button with a flag (an outline flag of the current language: Israel or the US) switches language. The choice is saved in the browser.
In English, stop, city and operator names and line destinations come from the English names in MOT's feed (`translations.txt`, written to `names-en.json` by the data job and loaded only in English); a name the feed has no English for, and service alerts MOT wrote only in Hebrew, stay in Hebrew.
Hebrew is right-to-left, so the whole layout mirrors: the side panel sits on the right (desktop) and the map buttons sit on the right (phone). In English both move to the left.

## What it does

| Feature                                                         | How                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **What is Smart Line? (first open)**                            | One short dialog on the very first open (`components/Welcome.tsx`): it goes by statistics plus real time, not just the schedule; one tap to close; remembered in the browser (`fb.welcomed`)                                                                                                                                                                                                                                                        |
| **Next ride on home**                                           | Your usual place that isn't here (at home: work, at work: home) → the first line of each route there, at its stop, with live minutes. See [HOW-IT-WORKS §2.12](docs/HOW-IT-WORKS.md#212-next-ride-on-home)                                                                                                                                                                                                                                          |
| Tap a stop → lines + next arrivals                              | MOT timetable for the next 2h (our files) merged with **live ETAs** (SIRI via curlbus) Each row's title is the destination's city, its last stop under it (`shared/headsign.ts`: MOT's "stop-city" cut at a city our stops know); the operator shows only when no city is known. Starred lines on home and the line screen's header show it the same way (`useDestination`).                                                                        |
| Tap a line → path + live buses                                  | Ride's stop sequence as the path; SIRI vehicle positions (last ~20 min: the feed lags ~7 min), refreshed every 15s The stop list follows one bus on the map (ringed; tap another to follow it), and its live times come only from the map's buses (#66)                                                                                                                                                                                             |
| **Train platforms and delays**                                  | Israel Railways' own search through the Worker's `/api/rail`: the platform and "4 min late" on a station's rows, a train's stops and a route's boarding station. See [HOW-IT-WORKS §1](docs/HOW-IT-WORKS.md#israel-railways-train-platforms-and-delays)                                                                                                                                                                                             |
| Switch a line's direction                                       | The ⇅ pill after the star on the line screen shows the same line the other way (the next stop sequence in our files with another last stop); the path, stops and vehicles redraw                                                                                                                                                                                                                                                                    |
| **Get off soon**                                                | The bell on a line's open stop, or on a ride's get-off station in a route's steps, watches the phone's own location and buzzes, beeps and notifies at the stop before (or 500 m out). The bell on a ride's boarding station buzzes when its live bus is 3 min away and again at the stop. See [HOW-IT-WORKS §2.14](docs/HOW-IT-WORKS.md#214-get-off-soon)                                                                                           |
| **Service changes**                                             | MOT's announced changes (detours, cancelled or moved stops), through bus-alerts.com and the Worker's `/api/alerts`: one red line above a line's stops (cancelled stops crossed out), a mark on the line's row at a stop, a line on a route card whose ride they touch. See [HOW-IT-WORKS §2.13](docs/HOW-IT-WORKS.md#213-service-changes)                                                                                                           |
| Tap a line's stop → next departures                             | A second line under the stop: **Show all** (opens the whole day in a dialog), then the next departures that fit, live times when known, without the ride the row already shows A line opened from a stop opens with that stop's departures, its row near the top of the list.                                                                                                                                                                       |
| Trip planning (direct, bus+bus, train+bus, light rail+bus, BRT) | Own planner over today's GTFS: bus stops ≤700m (≤1 km at the end of a single bus), rail/light-rail stations ≤1.2km → direct rides, then one-transfer combos (≤350m walk, 90s buffer)                                                                                                                                                                                                                                                                |
| **Route step by step**                                          | Press a route: it shows on the map and its card opens into walks, estimated waits, the stations to board and get off at with times, and the stops between. See [HOW-IT-WORKS §2.3](docs/HOW-IT-WORKS.md#23-trip-planner-direct--one-transfer)                                                                                                                                                                                                       |
| **"Usually takes" / "busy day" (ביום עמוס)**                    | Same line, same stops, rides scheduled ±45 min of yours, same weekday for the last 4 weeks (or last 5 similar days), measured from GPS                                                                                                                                                                                                                                                                                                              |
| **Replay**                                                      | For each past day: first bus that actually passed after you'd have arrived → actual ride time → transfer → next actual bus. Real door-to-door totals per day                                                                                                                                                                                                                                                                                        |
| **Transfer success %**                                          | Pairs of observed leg-1 arrival delays × leg-2 departure delays                                                                                                                                                                                                                                                                                                                                                                                     |
| **Live congestion**                                             | Current average speed of the line's buses vs its usual speed at this hour                                                                                                                                                                                                                                                                                                                                                                           |
| **Traffic on your line**                                        | Only on the line you're viewing: its path cut into ~150 m pieces, each read from buses that just drove it (vs last week). The line splits lengthwise: half its own colour, half traffic (green / orange / red, grey unknown)                                                                                                                                                                                                                        |
| Search by line                                                  | The **Line / stop** button, first in the bottom bar where the thumb starts, finds a line, nearest first (its path, where its vehicles are now, and a button to turn it the other way) or a stop (its departures). "Where to?" searches addresses and places only                                                                                                                                                                                    |
| **Pay for the ride**                                            | The **Pay** button (a QR code, beside the location button) opens the payment app you picked (Moovit, Rav-Pass, Pango, egg, Cello): directly where the app has a link for it, else through its store page ([how](docs/HOW-IT-WORKS.md#215-paying)). The payment itself happens there                                                                                                                                                                 |
| My location, stops near me                                      | The dot follows the phone's GPS (`watchPosition`, fresh fixes only); after the location button the map follows too until moved by hand (`mapApi.follow`). Home lists the 5 nearest stops with their next lines (timetable + live, as on the stop screen); on a stop screen the button goes back there                                                                                                                                               |
| Live vs past comparison                                         | Pick 2 routes → "Now" tab (live ETA + risk-adjusted recommendation) and "Past" tab (day-by-day replay)                                                                                                                                                                                                                                                                                                                                              |
| Map first, Back to the map                                      | With nothing saved yet, home opens folded: the map and "Where to?". Back is the browser's own history: it closes what is open, undoes trip changes (down to the empty fields) and goes to the screen before; on the first screen it folds the sheet and warns before leaving (code: `src/lib/back.ts`)                                                                                                                                              |
| App updates                                                     | `public/sw.js` keeps the app's files on the phone so it opens fast and offline; a deploy downloads in the background (a small "Updating in the background…" pill above the map buttons), then a compact row in the same place offers **Install update** with a "What's new" changelog (`src/lib/pwa.ts`, `components/UpdatePrompt.tsx`). Nothing reloads by itself, so a trip or a get-off alert is never dropped. "Check for updates" installs now |

## Data sources (all free, no keys)

- **Ministry of Transport GTFS zip** (`gtfs.mot.gov.il`): the source of everything scheduled: the stops, the timetable of the next two weeks, the lines, route shapes (`shapes.txt`) and which way traffic faces at each stop. Its firewall rejects requests from web pages, so the browser never calls it: the GitHub Action downloads it when MOT publishes a new one (evenings) and turns it into small files under `/data/`.
- **Na'im GTFS** (`opendatasource.tel-aviv.gov.il`) and **Sababus GTFS** (`hopon-gtfs.s3.eu-central-1.amazonaws.com`): the free Shabbat buses of Tel Aviv and its neighbours, and of Ramat Gan, which MOT's feed doesn't have. The data job adds them to the same files as MOT's lines. Timetable only: nobody publishes where they are.
- **Open Bus Stride API** (Hasadna), `open-bus-stride-api.hasadna.org.il`: only SIRI bus positions, now (~7 min behind) and on past days. The government's SIRI endpoints don't work directly; Stride archives them.
  - Max 15,000 rows per request.
  - ⚡ Filter vehicle locations by `siri_rides__scheduled_start_time_*`, **not** `recorded_at_time_*`: 0.3s vs 40s+.
  - Some rows have bogus 2038 timestamps, and coverage has gaps (rides that stop reporting, `distance_from_journey_start=0`). Insights treat missing data as "no data", not "no bus".
- **curlbus.app**: live SIRI StopMonitoring ETAs per stop code. `route_id` == Stride `line_ref`. Through the Worker (curlbus allows no browser calls).
- **OpenFreeMap** vector tiles rendered with **MapLibre GL** (smooth zoom, Hebrew labels), **Nominatim** for address search (through the Worker).

## Live data: how fresh it can get

Live times and live bus positions both come from MOT's SIRI feed, read through curlbus. Each hop adds a little delay, and every hop we own is kept as short as it can be:

```
buses → MOT SIRI (~1 min cadence) → curlbus (30 s per stop) → our Worker edge (10 s) → app polls (10 s)
```

| Hop               | Holds an answer for                                                                                  | Where                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| MOT SIRI          | updates about once a minute                                                                          | MOT, out of our hands                                                         |
| curlbus.app       | 30 s per stop                                                                                        | curlbus, out of our hands                                                     |
| Worker edge cache | 10 s, shared by everyone watching the same stop: curlbus throttles our Worker for all users at once  | `worker/index.ts` (`curlbus()`, `EDGE_SEC`)                                   |
| Engine cache      | 4 s, shorter than the poll so each poll gets a fresh answer                                          | `src/engine/stride.ts` (`curlbusStopOrFail`)                                  |
| App polling       | 10 s for stop times, Home's next ride, the timetable's live rows and map buses; 15 s for route cards | `src/lib/queries.ts` (`LIVE_POLL_MS`; `stopLive`, `vehiclesLive`, `insights`) |

**Worst case: about 50 s behind what MOT published** (30 + 10 + 10), and about 25 s on average. Route cards poll every 15 s.

When curlbus refuses us, a stop's times are estimated from Stride's bus positions instead (`src/engine/strideEta.ts`; [how](docs/HOW-IT-WORKS.md)).

- **Bus positions on the map** come from curlbus too (`vehiclesLive`, `lineVehiclesLive` in `src/engine/transit.ts`): each stop's arrivals carry the position of every bus heading there, so the app asks a few stops per line (`liveSampleStops`: a third, two thirds and the end of each stop sequence, at most `LIVE_MAX_STOPS`). Stride (~7 min behind) is only the fallback when curlbus has nothing, and the source of the line's average speed. `mergeVehicles` (`src/lib/vehicles.ts`) waits for curlbus's first answer before showing Stride's buses, and keeps the last positions on a curlbus hiccup, so a bus never shows minutes back and then jumps ahead.
- **"Get off soon"** uses the phone's own GPS (`src/lib/getOff.ts`), not SIRI: even 50 s late is too late to wake a rider one stop early.
- **MOT's SIRI directly:** built, off until MOT sends our key. Our own small server with a fixed IP ([siri-server/](siri-server/README.md)) asks SIRI-SM, and the Worker asks it before curlbus. It keeps an answer 5 s where curlbus keeps 30, so the worst case drops to about 25 s.
- **The floor:** no app can be fresher than MOT's own ~1 min cadence. Polling faster than 10 s or caching for less wouldn't help much, because curlbus's 30 s dominates.

Full explanation of every data source and calculation: **[docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md)**.
How the pieces fit together (processes, modules, API, every outside service): **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.
Which providers to move to, and how to plan around closures and service changes: **[docs/DATA-PROVIDERS.md](docs/DATA-PROVIDERS.md)**.
When data is refreshed and which days the timetable covers: **[docs/SCHEDULE.md](docs/SCHEDULE.md)**.

## Layout

```
shared/
  types.ts     data shapes. The engine is type-checked against them and the UI imports them
  engine.ts    the Operations (plan, insights, stop, line, …): each one's arguments, result and error codes
src/engine/    the Engine, run in the browser in a Web Worker (worker.ts); src/lib/engine.ts asks it the Operations
  operations.ts  one function per Operation
  data.ts      where the static data (/data/…) and the Worker's endpoints (/api/geocode, /api/curlbus/…) are
  stride.ts    Stride/curlbus client: cache, request de-dup, concurrency limit; Stride row types
  stops.ts     national stops index (~31k, /data/stops.json from MOT) + spatial grid
  shapes.ts    MOT route paths and stop directions from /data/shapes/ and /data/stop-bearings.json
  gtfsImport.ts / stopBearings.ts / linePatterns.ts   build time only: read the MOT GTFS zip (scripts/build-data.ts)
  mot.ts       the MOT timetable from /data/line-stops/ and /data/mot-lines.json: calls at stops, a ride's stops
  transit.ts   lines at stop, a line's ride and timetable, line search (all from mot.ts), live vehicles (Stride)
  planner.ts   itinerary search
  insights.ts  history, replay, transfer risk, live estimate
  traffic.ts   traffic along a ride path: cuts it into pieces, asks each source, smooths
  trafficBus.ts / trafficGeo.ts   bus-GPS source, shared path geometry
siri-server/   nginx on our fixed-IP server: passes the Ministry's live arrivals to the Worker
worker/        the Cloudflare Worker (wrangler.jsonc): /api/geocode, /api/reverse, /api/curlbus/<code>, /api/feedback
  dev.ts       runs the same handler inside `vp dev` / `vp preview`
src/           React 19 + TypeScript frontend (Vite+)
  router.tsx     TanStack Router: the current screen is the URL (/, /stop/:code, /line?…, /pay, /plan?…, /plan/compare?…)
  App.tsx        shell: map, trip search (side card on desktop, bar + panel on phones), sheet (the router fills it)
  store.ts       UI state only (zustand): trip ends, time, sheet height, selection, map overlays
  i18n/          he/en copy (messages.tsx), provider that sets <html lang dir>
  map/           MapLibre wrapper (layers, markers, long-press) and camera helpers
  pages/         one folder per route (home, stop, line, pay, plan, plan/compare) with the parts only it uses
  components/    app parts shared by pages: trip search + overlay, sheet, chips, timeline, map buttons
  ui/            generic base components: buttons, icons (lucide), dialog, sheet handle (pull down from anywhere), segmented, time field
  lib/           queries.ts (TanStack Query: every request, cache key and refresh rate), nav.ts (URL params,
                 planning on every trip change), API client, formatting, itinerary logic (+ tests)
public/        icon + web manifest + _headers (copied as-is); public/data/ is generated (`npm run data`), never edit it
scripts/build-data.ts builds public/data/ from the MOT GTFS feed: stops, timetable, lines, route shapes, stop directions
scripts/browser.mjs   drive a Chromium (Helium) over CDP for screenshots (VIEWPORT=1400x900, ORIGIN=…)
.github/workflows/deploy.yml   on every push to main and hourly: build the data, build, deploy to Cloudflare
```

Libraries: **TanStack Query** (server data: caching, polling, de-dup, abort), **TanStack Router** (URL state: back button, shareable links),
**react-aria-components** (the one component library: every button, link, dialog and choice, plus the search autocomplete and compare tabs: press, focus, keyboard, RTL), **lucide-react** (icons).

## Docs inside the app

A hidden page, `/docs`, lists every Markdown file of the project and reads them on a page of its own, without the map (links between files and to headings work, and diagrams in `docs/diagrams/` are drawn in the page's colours). Nothing links to it. The files are bundled at build time (`src/lib/docs.ts`), so it always shows the docs of the running version.

## Known limits / next steps

- Planner is limited to 1 transfer (rides starting within ~75 min). For 2+ transfers, run **OpenTripPlanner** on the MOT GTFS feed and keep this insight layer on top.
- A plan takes ~0.1–0.2 s (MOT timetable in our files); history still waits for Stride. Precompute per-line "segment duration by hour/weekday" nightly into SQLite to make history instant and cover more days.
- More signals worth adding: Waze for Cities jam feed (partner program), weather (rain ⇒ slower), holidays and school days, events (stadiums), and crowding (ride counts as a proxy).

## License

Copyright (C) 2026 Nitzan Bar. Source-available under the [MIT License with the Commons Clause](LICENSE): you may use, change and share it, but not sell it. No warranty.
