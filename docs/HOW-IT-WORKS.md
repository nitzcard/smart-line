# How קו חכם works: data sources and calculations

A reference for later: where each number in the app comes from, and how it's computed.

```
                      ┌──────────── Israel Ministry of Transport (MOT) ────────────┐
                      │  GTFS timetable (daily file)     SIRI real-time feeds      │
                      │                                  (bus GPS + stop ETAs)     │
                      └──────────┬─────────────────────────────┬──────────────────┘
                                 │                             │
               collected & archived by Hasadna        queried live by curlbus
                                 │                             │
                ┌────────────────▼───────────────┐   ┌────────▼─────────┐
                │ Open Bus Stride API             │   │ curlbus.app       │
                │ timetable + every GPS ping,     │   │ "when does the    │
                │ ~1 min behind real time         │   │ next bus arrive   │
                └────────────────┬───────────────┘   │ at stop X"        │
                                 │                    └────────┬─────────┘
                                 ▼                             ▼
     ┌─────────────────────────────── our server (Node) ───────────────────────────────┐
     │ cache · trip planner · history & replay · transfer risk · live estimate · traffic│
     └──────────────────────────────────────┬──────────────────────────────────────────┘
                                            ▼
                         browser (MapLibre map, OpenFreeMap tiles, MOT paths)
```

---

## 1. Data providers

### Open Bus Stride API (Hasadna): the backbone

- **What it is:** the "Open Bus" project of הסדנא לידע ציבורי (The Public Knowledge Workshop), a non-profit.
  API: `https://open-bus-stride-api.hasadna.org.il` (interactive docs at `/docs`).
- **Where its data comes from:** the Ministry of Transport publishes two feeds:
  1. **GTFS:** the official timetable for every operator (stops, routes, every scheduled ride and its stop times), published daily.
  2. **SIRI-VM (Vehicle Monitoring):** live GPS of every bus, as reported by the operators to MOT.

  Hasadna downloads the GTFS daily and takes a **SIRI snapshot every minute** (about 6,000 vehicles per snapshot), then stores everything in a public database. That archive is what lets us look back at how a line actually behaved on past days.

- **What we use from it:**

  | Endpoint                                | Used for                                                                                                       |
  | --------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
  | `/gtfs_stops/list`                      | all ~30k stops of today (loaded once a day, cached to `data/stops-YYYY-MM-DD.json`)                            |
  | `/gtfs_ride_stops/list`                 | "which rides pass these stops in this time window": lines at a stop, the trip planner, a ride's full stop list |
  | `/gtfs_routes/list`, `/gtfs_rides/list` | line search, finding the ride that's running now                                                               |
  | `/siri_vehicle_locations/list`          | live positions (last ~20 min, see Freshness), historical GPS (past weeks), traffic                             |

- **Freshness:** Stride's SIRI positions run about **7 minutes behind** reality (measured 2026-11-26: the newest row was 6.8–7.7 min old on every line sampled). Real-time positions only come from curlbus, and only for buses approaching a given stop.
- **Gotchas we hit:**
  - Max 15,000 rows per request.
  - Filtering GPS by `recorded_at_time` is very slow (40 s or more). Filtering by **`siri_rides__scheduled_start_time`** returns in about 0.3 s, so all history queries select "rides scheduled to start near our ride's start".
  - Some rows have nonsense timestamps (year 2038).
  - Coverage gaps: some rides stop reporting halfway, or report `distance_from_journey_start = 0` throughout. We treat that as **missing data, not a missing bus**.
  - Stop IDs change daily (they're per GTFS date); stop **codes** (the number on the sign) don't.
  - Light rail: the **Tel Aviv Red Line (operator 22, Tavel) has GPS**. The Jerusalem light rail (operator 21, Cfir) currently returns none. Israel Railways trains aren't in SIRI at all.

### curlbus.app: live "next bus" times per stop

- **What it is:** a small open-source service by Elad Alfassa (`github.com/elad661/curlbus`), built so you can run `curl curlbus.app/<stop code>` in a terminal and get the next arrivals.
- **Where its data comes from:** MOT's **SIRI-SM (Stop Monitoring)** real-time service, a separate official feed that answers "which buses will reach stop X, and when". MOT only gives access to registered clients (approved account plus whitelisted server IP), which is why we go through curlbus instead of calling MOT directly. curlbus also joins MOT's GTFS to add stop and destination names (`static_info` in its response).
- **What we read:** per visit: `route_id` (equals Stride's `line_ref`, so we can join them), `line_name`, `eta`, `vehicle_ref`, the bus's current `location`.
- **How we call it:** `GET https://curlbus.app/<stop code>` with `Accept: application/json`, cached 20 s.
- **Limits:** a hobby project with no SLA. It returns HTTP 500 for some stops (e.g. Red Line stations); when that happens we fall back to the timetable. Not affiliated with MOT.

### Map, paths and search

| Provider                                  | Used for                                  | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **OpenFreeMap** (`tiles.openfreemap.org`) | vector map tiles (positron / dark styles) | free, no key, OSM data. Labels switched to Hebrew (`name:he`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **MapLibre GL JS**                        | the map renderer                          | GPU vector map, smooth fractional zoom. RTL plugin draws Hebrew labels correctly                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **MOT GTFS feed** (`gtfs.mot.gov.il`)     | route paths (`shapes.txt`)                | The government's own geometry, the source of truth. Stride has no shapes, so `server/gtfsShapes.ts` downloads the zip when its Last-Modified changes (checked every 6 h), keeps `trips.txt` + `shapes.txt` as `data/gtfs/shapes.bin` + `shapes.json`, and finds a ride's shape by `line_ref` = MOT `route_id`. The same pass reads `stop_times.txt` + `stops.txt` to learn which way traffic faces at each stop (the shape near the stop, from the stop's own trips; `server/stopBearings.ts` → `data/gtfs/stop-bearings.json`), which is the arrow on the map's stop signs. Trains and ~4% of buses have no MOT shape and draw straight stop-to-stop lines |
| **Nominatim** (OpenStreetMap)             | address search, Israel only               | low volume only, per its usage policy                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

---

## 2. Calculations

Notation: _board_ = the stop where you get on, _alight_ = where you get off, _leg_ = one ride on one line.

### 2.1 Lines at a stop

1. Timetable: all rides passing the stop in the next 2 h (`gtfs_ride_stops`), grouped by line.
2. Live: curlbus ETAs for the stop code, matched to lines by `route_id == line_ref`.
3. Shown time = live ETA if there is one, else the next scheduled time.

### 2.2 A line's path and live vehicles

- **Path:** the MOT shape of the ride running now (or the next one). Each stop snaps to the shape near its `shape_dist_traveled`, so loops and out-and-back roads snap to the right pass. A shape is rejected if any stop is more than 250 m from it; then, as for routes MOT has no shape for (all trains, ~4% of buses), the path is straight stop-to-stop lines. No path is ever invented by a router.
- **Vehicles:** the latest GPS ping per ride in the last ~20 minutes (the feed lags ~7, so a shorter window comes back empty). The marker's arrow is the reported bearing.

### 2.3 Trip planner (direct + one transfer)

Built only from today's GTFS. No third-party planner.

1. **Nearby stops:** bus stops within **700 m** (25 nearest); rail and light-rail stations within **1.2 km** (queried separately by route type, since in dense areas the nearest stops are all bus stops).
2. **Departures:** rides leaving the origin stops in the next 75 min that you can reach on foot in time.
   Walking time = distance × 1.3 (street detour) ÷ 1.2 m/s.
3. **Direct:** a ride that passes an origin stop and, later in its sequence, a destination stop.
4. **One transfer:** for up to 18 origin lines × 18 destination lines (rail always included):
   - Downstream stops of line A × upstream stops of line B, within **350 m** of each other.
   - You're ready to board B at `arrival of A + walk + 90 s buffer`.
   - Take the first ride of B leaving the transfer stop after that.
   - Line A must actually bring you closer to the destination.
5. **Ranking:** by arrival time; max 2 options starting with the same line; drop options more than 50 min worse than the best; show 6, plus the best rail or light-rail option if it's within 30 min of the fastest.

### 2.3b "My route": the user's own lines (`server/myroute.ts`)

The user builds a route line by line (up to 5 lines, any number of changes). Both the plan and the suggestions walk a frontier of stops:

1. **Start:** stops near the origin (bus ≤700 m, rail ≤1.2 km), ready after the walk.
2. **Each line:** the first catchable ride of that line at a frontier stop (Stride ride-stops filtered by `gtfs_route__route_short_name`), then every later stop on that ride.
3. **Change:** from each of those stops, stops within 350 m, ready after the walk + 90 s.
4. **End:** stops near the destination + the final walk; the earliest arrival wins.

**Suggestions** (`GET /api/plan/lines?via=…`): the same chain up to the last chosen line, then every line you can board within 60 min from where it leaves you (same stop or across the street). Lines whose ride also stops near the destination are marked "reaches your destination" and listed first. So the builder only offers lines that actually connect.

### 2.4 History: "how does this leg really behave at this hour?"

For each leg, for each past day (same weekday × 4 weeks, or the last 5 days of the same kind: weekday vs weekend):

1. Fetch all GPS pings of the same line for rides **scheduled to start within ±45 min** of ours (±45/+100 min for second legs, to leave room for a late first leg).
2. For each ride, find the moment it passed the board stop and the alight stop:
   - **Preferred:** interpolate the time when `distance_from_journey_start` crossed the stop's `shape_dist_traveled` (both in meters along the route).
   - **Fallback:** time of the nearest GPS ping within 300 m.
   - Reject impossible segments (shorter than 45% of scheduled time, or over 4× scheduled + 20 min).
3. From those passes:
   - **Ride time** = alight − board → p10 / **p50 ("usually")** / **p90 ("busy day", ביום עמוס)**.
   - **Delay at boarding** = actual pass − (ride's scheduled start + scheduled offset of this stop).
   - **On-time rate** = share of passes between 1.5 min early and 5 min late.
   - **Usual line speed** = mean reported speed of all pings in those windows.

### 2.5 Replay: "if I had left at this time on each past day…"

For each past day, chain what really happened:

```
clock = leave time + walk to first stop
for each leg:
    bus  = first observed pass at the board stop with time ≥ clock
    ride = its real ride time (or that leg's median if the alight ping is missing → marked "~")
    clock = bus.board + ride + walk to next stop
arrival = clock
```

- No ride passed after `clock` that day while other rides were seen → **"no bus came"** (counts against reliability).
- No data at all for the line that day → **"no data"** (excluded from stats).
- A line with no GPS feed at all (Jerusalem LRT, trains) → assume it runs to timetable, marked "~".

**"Usually / busy day" for the whole trip** = median / 90th percentile of the replay totals.
**Reliability** = days where the chain completed ÷ days that had data.

### 2.6 Transfer success rate

Monte-Carlo over the observed history (same hour, all sampled days):

```
success = P( planned arrival of leg 1 + its observed arrival delay + walk
             ≤ planned departure of leg 2 + its observed departure delay )
```

Computed over every pair (leg-1 sample × leg-2 sample), typically 100–200 pairs. It captures both "my first bus is late" and "the second bus is late too, which saves me".

### 2.7 Live congestion of a line

```
speed ratio = mean speed of the line's pings in the last ~6 min
            ÷ usual speed of that line in the same hour on past days (2.4)
heavy < 0.6 ≤ moderate < 0.85 ≤ normal ≤ 1.15 < light
```

### 2.8 Live arrival estimate ("לפי המצב עכשיו")

```
clock = now + walk to first stop
for each leg:
    board  = live ETA from curlbus (first one after clock)
             else scheduled time + usual boarding delay
    ride   = usual ride time (p50) × factor
    factor = 1 + (1/speed ratio − 1) × 0.5      (clamped 0.8 – 1.6)
    clock  = board + ride + walk
```

Half of the congestion deviation is applied because a line-wide speed is only a proxy for your segment.

### 2.9 Recommendation ("מומלץ עכשיו" and the compare verdict)

```
score = live arrival estimate
      + 0.25 × (bad-day minutes − usual minutes)           ← unpredictability penalty
      + (1 − transfer success) × wait for the next bus of leg 2   ← expected cost of missing it
```

Lowest score wins, and the cards are sorted by score (`rankItineraries`), so the recommended route is always first. The list re-sorts once, when every route's insights are in; routes whose insights failed go last; the user's own route stays pinned on top. Plain-language walkthrough: [RANKING-ELI5.md](RANKING-ELI5.md).

The compare screen lists the reasons that drove it (live arrival, bad-day spread, risky transfer, a line stuck in traffic).

### 2.10 Traffic on the line you're viewing (🚦)

Only the ride drawn on the map is read, never the whole area. The client sends the ride's path (`POST /api/traffic/path`) and asks again every minute.

1. The path is cut into ~150 m pieces. The pieces keep the path's exact coordinates, so the line itself never moves.
2. Each source reads the pieces still unread, in order:
   - **Buses** (`server/trafficBus.ts`): consecutive GPS pings of the same bus (20–200 s apart, under 400 m) form short segments. Segment speed = distance ÷ time, stops and lights included. A piece is read when 2+ segments lie within 22 m of it and point the same way (≤40°). Its level is its speed ÷ the same spot one week earlier (±12 min, ~250 m cells): red < 60%, orange < 85%.
   - **Road traffic:** none yet. TomTom was tried and has no flow or incident data for Israel (checked 2026-11-28). See `docs/DATA-PROVIDERS.md`.
3. A gap of up to 2 unread pieces between two same-level stretches takes that level, and neighbours at the same level become one piece.
4. The map splits the line lengthwise along its whole path: one half in the line's own (operator) colour, the other in the traffic colour: green free-flowing, orange slow, red jammed, grey where nothing was read.

### 2.11 Mode detection

GTFS `route_type`: `0` light rail, `2` train, `3` bus, `5` cable car (Haifa), `715` on-demand.
BRT (Haifa **Metronit**) is labelled as a normal bus (`3`) in the feed, so it's detected by name (`מטרונית`).

---

## 3. Known limits

- One transfer at most, and only rides in the next ~75 min of today's timetable. For 2+ transfers, run OpenTripPlanner on the MOT GTFS and keep this insight layer on top.
- History windows are sampled on demand (4–5 days). A nightly job storing per-segment travel-time stats would allow months of history and instant answers.
- Live estimate and score weights are heuristics, not yet tuned against outcomes.
- curlbus is a free community service with no guarantees. Fine for ~20 users; get direct MOT SIRI access before going wider.
