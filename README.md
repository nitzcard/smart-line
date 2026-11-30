# קו חכם (Smart Line): prototype

A mobile-first Israeli public-transport app that picks the best way to your destination using **what actually happens on the road**, not just the timetable.

```
npm install
npm run dev          # http://localhost:5173: Vite+ dev server, proxies /api to the API on :8787 (auto-reload both)
npm run build        # type-check + production build into dist/
npm start            # serve dist/ and the API together on http://localhost:5173 (PORT=… to change)
npm run check        # typecheck, lint, tests and build, all at once
```

Hebrew and English: the round **EN / עב** map button switches language. The choice is saved in the browser.
Hebrew is right-to-left, so the whole layout mirrors: the side panel sits on the right (desktop) and the map buttons sit on the right (phone). In English both move to the left.

## What it does

| Feature                                                         | How                                                                                                                                                                                                                          |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tap a stop → lines + next arrivals                              | GTFS ride-stops for the next 2h (Stride) merged with **live ETAs** (SIRI via curlbus)                                                                                                                                        |
| Tap a line → path + live buses                                  | Ride's stop sequence as the path; SIRI vehicle positions (last ~20 min: the feed lags ~7 min), refreshed every 15s                                                                                                           |
| Trip planning (direct, bus+bus, train+bus, light rail+bus, BRT) | Own planner over today's GTFS: bus stops ≤700m, rail/light-rail stations ≤1.2km → direct rides, then one-transfer combos (≤350m walk, 90s buffer)                                                                            |
| **"Usually takes" / "busy day" (ביום עמוס)**                    | Same line, same stops, rides scheduled ±45 min of yours, same weekday for the last 4 weeks (or last 5 similar days), measured from GPS                                                                                       |
| **Replay**                                                      | For each past day: first bus that actually passed after you'd have arrived → actual ride time → transfer → next actual bus. Real door-to-door totals per day                                                                 |
| **Transfer success %**                                          | Pairs of observed leg-1 arrival delays × leg-2 departure delays                                                                                                                                                              |
| **Live congestion**                                             | Current average speed of the line's buses vs its usual speed at this hour                                                                                                                                                    |
| **Traffic on your line**                                        | Only on the line you're viewing: its path cut into ~150 m pieces, each read from buses that just drove it (vs last week). The line splits lengthwise: half its own colour, half traffic (green / orange / red, grey unknown) |
| Search by line                                                  | **Find a line or stop** on the home screen (or type a line number in "Where to?") to see its path and where its vehicles are now                                                                                             |
| Live vs past comparison                                         | Pick 2 routes → "Now" tab (live ETA + risk-adjusted recommendation) and "Past" tab (day-by-day replay)                                                                                                                       |

## Data sources (all free, no keys)

- **Open Bus Stride API** (Hasadna), `open-bus-stride-api.hasadna.org.il`: GTFS (stops, routes, rides) + SIRI history and near-real-time positions (~1 min lag). The government's GTFS/SIRI endpoints don't work directly; Stride mirrors them.
  - Max 15,000 rows per request.
  - ⚡ Filter vehicle locations by `siri_rides__scheduled_start_time_*`, **not** `recorded_at_time_*`: 0.3s vs 40s+.
  - Some rows have bogus 2038 timestamps, and coverage has gaps (rides that stop reporting, `distance_from_journey_start=0`). Insights treat missing data as "no data", not "no bus".
- **curlbus.app**: live SIRI StopMonitoring ETAs per stop code. `route_id` == Stride `line_ref`.
- **OpenFreeMap** vector tiles rendered with **MapLibre GL** (smooth zoom, Hebrew labels), route paths from the **Ministry of Transport GTFS** `shapes.txt`, **Nominatim** for address search.

Full explanation of every data source and calculation: **[docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md)**.
How the pieces fit together (processes, modules, API, every outside service): **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.
Which providers to move to, and how to plan around closures and service changes: **[docs/DATA-PROVIDERS.md](docs/DATA-PROVIDERS.md)**.

## Layout

```
shared/
  types.ts     API response shapes. The server is type-checked against them and the UI imports them
server/        Node, plain node:http, no framework. Node runs the .ts files directly (type stripping)
  index.ts     HTTP server + routes (/api/stops, /stop?code, /line, /ride, /plan, /insights, /traffic/path, /search), query validation
  stride.ts    Stride/curlbus client: cache, request de-dup, concurrency limit; Stride row types
  stops.ts     national stops index (~30k, cached to data/stops-YYYY-MM-DD.json) + spatial grid
  transit.ts   lines at stop, ride stop sequences, live vehicles
  planner.ts   itinerary search
  insights.ts  history, replay, transfer risk, live estimate
  geocode.ts   address search + reverse lookup: TomTom for house numbers (optional key, free plan), Nominatim for places
  traffic.ts   traffic along a ride path: cuts it into pieces, asks each source, smooths
  trafficBus.ts / trafficGeo.ts   bus-GPS source, shared path geometry
src/           React 19 + TypeScript frontend (Vite+)
  router.tsx     TanStack Router: the current screen is the URL (/, /stop/:code, /line?…, /plan?…, /plan/compare?…)
  App.tsx        shell: map, trip search (side card on desktop, bar + panel on phones), sheet (the router fills it)
  store.ts       UI state only (zustand): trip ends, time, sheet height, selection, map overlays
  i18n/          he/en copy (messages.tsx), provider that sets <html lang dir>
  map/           MapLibre wrapper (layers, markers, long-press) and camera helpers
  views/         home, stop, line, plan (+ loading/error), compare
  components/    trip search + overlay, sheet, chips, map buttons (incl. theme), icons (lucide)
  lib/           queries.ts (TanStack Query: every request, cache key and refresh rate), nav.ts (URL params,
                 planning on every trip change), API client, formatting, itinerary logic (+ tests)
public/        icon + web manifest (copied as-is)
scripts/browser.mjs   drive a Chromium (Helium) over CDP for screenshots (VIEWPORT=1400x900, ORIGIN=…)
scripts/dev.mjs       runs the API and the Vite+ dev server together
```

Libraries: **TanStack Query** (server data: caching, polling, de-dup, abort), **TanStack Router** (URL state: back button, shareable links),
**react-aria-components** (search dialog/autocomplete and compare tabs: focus, keyboard, RTL; lazy-loaded with those screens), **lucide-react** (icons).

## Known limits / next steps

- Planner is limited to 1 transfer and today's GTFS (rides starting within ~75 min). For 2+ transfers, run **OpenTripPlanner** on the MOT GTFS feed and keep this insight layer on top.
- Cold plan ≈ 8–40s (Stride latency). Precompute per-line "segment duration by hour/weekday" nightly into SQLite to make history instant and cover more days.
- Train legs have no SIRI history (Israel Railways isn't in SIRI). Add the Israel Railways API for live delays.
- More signals worth adding: Waze for Cities jam feed (partner program), weather (rain ⇒ slower), holidays and school days, events (stadiums), and crowding (ride counts as a proxy).
