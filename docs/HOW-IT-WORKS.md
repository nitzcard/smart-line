# How קו חכם works: data sources and calculations

Where each number in the app comes from, and how it's computed. Code layout and the full list of outside services: [ARCHITECTURE.md](ARCHITECTURE.md). Plain-language version of the ranking: [RANKING-ELI5.md](RANKING-ELI5.md).

```
                      ┌──────────── Israel Ministry of Transport (MOT) ────────────┐
                      │  GTFS timetable (daily file)     SIRI real-time feeds      │
                      │  public, no key                  (bus GPS + stop ETAs)     │
                      │                                  registered clients only   │
                      └───┬──────────────┬───────────────────┬────────────────────┘
                          │              │                   │
          downloaded by us│   archived by Hasadna      queried live by curlbus
 (stops, timetable, shapes)│             │                   │
                          │   ┌──────────▼───────────┐  ┌────▼──────────────┐
                          │   │ Open Bus Stride API  │  │ curlbus.app       │
                          │   │ every GPS ping,      │  │ "when does the    │
                          │   │ ~7 min behind real   │  │ next bus reach    │
                          │   │ time, and its history│  │ stop X"           │
                          │   └──────────┬───────────┘  └────┬──────────────┘
                          ▼              ▼                   ▼
     ┌──────────────────── the engine (in the browser, src/engine/) ───────────────────┐
     │ cache · trip planner · history & replay · transfer risk · live estimate · traffic│
     └──────────────────────────────────────┬──────────────────────────────────────────┘
                                            ▼
                         browser (MapLibre map, OpenFreeMap tiles, MOT paths)
```

---

## 1. Data providers

### Open Bus Stride API (Hasadna): live positions and history

`https://open-bus-stride-api.hasadna.org.il` (docs at `/docs`), run by the non-profit הסדנא לידע ציבורי.

```
 MOT GTFS ──daily──►┐
                    ├──► Hasadna database ──► Stride API ──► us
 MOT SIRI-VM ──────►┘     (public archive)
 (every bus's GPS,
  snapshot each minute,
  ~6,000 vehicles)
```

| Endpoint                                    | Used for                                                                                             |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `/siri_vehicle_locations/list`              | live positions (last ~20 min), past weeks' GPS, traffic                                              |
| `/gtfs_ride_stops/list`, `/gtfs_rides/list` | a Stride ride's stops, a Stride route's ride: only for links from before the timetable came from MOT |

**Stride is asked only for what MOT doesn't publish: where the buses are, and where they were.** The stops and
the timetable come from our own files of MOT's feed (next section). Stride's copy of a day's GTFS arrives only once
that day has started, can come broken (on 2 Dec 2026 most rides came without their stops), and its timetable
queries took up to half a minute; nothing on screen waits for it now. Bus positions and history fill in afterwards.

How many requests: a plan's route cards ask, per route and per ride of it, one history query for each past day (4,
or 5 by "last days") and one live-positions query for its line; the map's traffic colours ask two per ~2 km tile
along the drawn route. They wait in three lanes (`src/engine/stride.ts`: now, then history, then traffic; at most
10 at once), which is the "N waiting" on the loading card. To keep that small, queries are shaped to repeat:
history windows start and end on the half hour (routes on the same line a few minutes apart share them), live
positions on the whole minute (every route of a line and the map's buses share one), the traffic layer's
"usual speed" on a 10-minute grid; and a query still waiting is joined, never asked again, its cache time
counting from its answer. The loading card counts the traffic layer apart ("traffic on the map").

Freshness: positions run **~7 min behind** (measured 2026-11-26: newest row 6.8–7.7 min old on every line sampled). So the map's buses come from curlbus when it has them (next section, _Bus positions on the map_); Stride's positions are the fallback, and still give the line's average speed.

Gotchas:

| Problem                                                    | What we do                                                                                                                                |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| max 15,000 rows per request                                | page through                                                                                                                              |
| filter by `recorded_at_time`: 40 s+                        | filter by **`siri_rides__scheduled_start_time`**: ~0.3 s                                                                                  |
| bogus timestamps (year 2038)                               | ignore them                                                                                                                               |
| rides stop reporting, or `distance_from_journey_start = 0` | **missing data, not a missing bus**                                                                                                       |
| Stride's stop ids differ from MOT's and change daily       | we don't use them: stops are MOT's, joined by stop **code** (the number on the sign)                                                      |
| light rail / trains                                        | TA Red Line (operator 22) has GPS; Jerusalem LRT (21) none; trains have positions (`vehicle_ref` is the train's number), no arrival times |

### curlbus.app: live "next bus" times per stop

```
 MOT SIRI-SM (Stop Monitoring) ──► curlbus.app ──► us
  registered clients +              open source,     GET https://curlbus.app/<stop code>
  whitelisted IP only               Elad Alfassa     Accept: application/json, cached 10 s
```

- **Shown on every route card:** when its first line next reaches the boarding stop (the next two buses, live dot), always, beside any problem the card names; a known live arrival also replaces "usually runs late".
- **We read:** `route_id` (= Stride `line_ref`, the join key), `line_name`, `eta`, `vehicle_ref`, `location`. curlbus adds names from MOT's GTFS (`static_info`).
- **Limits:** hobby project, no SLA. HTTP 500 for some stops (e.g. Red Line stations), and HTTP 429 when asked for many stops at once → fall back to the timetable.
- **Called by the Worker, not the browser:** curlbus doesn't allow browser calls (no CORS header). The engine asks `/api/curlbus/<code>`; the Worker (`worker/index.ts`) fetches curlbus and keeps each answer 10 s in Cloudflare's edge cache, so visitors watching the same stop share one call (curlbus throttles the Worker for all users at once, #67).
- **Freshness (age of a shown ETA):** buses report to MOT about once a minute (Hasadna's retriever gets a GPS fix per bus ~every minute) → curlbus keeps each stop 30 s (`cache_ttl=30` in its `siri.py`) → our edge 10 s → the screen asks again every 10 s (stop screen, home's next ride, map buses) or 15 s (route cards' live estimate, while the trip leaves within the hour). So 0–50 s on top of MOT's own minute; faster polling would mostly repeat curlbus's same answer. Calling MOT SIRI directly would save only curlbus's 30 s.
- **The Ministry itself, before curlbus (Dec 23; off until the Ministry sends our key):** SIRI-SM answers one registered IP only, so our own server asks it ([siri-server/](../siri-server/README.md)): `SmQuery/2.8/json?MonitoringRef=<stop code>&PreviewInterval=PT1H`, each stop's arrivals in the next hour, kept 5 s. The Worker asks that server first and puts the answer in curlbus's shape (`worker/siri.ts`), under the same `/api/curlbus/<code>`, so stop times, route cards and the map's buses all use it with no change of their own. Cancelled arrivals are left out. The Ministry sends codes, not names or places: the engine takes the stop's place and the last stop's name from our own stops. If the server fails or takes over 4 s, the Worker asks curlbus, and then Stride's estimates stand in as below. The `SIRI_SECRET` Worker secret turns it on.
- **When curlbus refuses us: estimates from Stride.** Since Dec 21 curlbus answers our Worker 429/403 from every region (Frankfurt, Ireland, Tel Aviv). Then `stopLive` estimates the stop's arrivals itself (`src/engine/strideEta.ts`): one Stride `siri_vehicle_locations` query for buses pinged in the last 4 minutes within about 5 km of the stop (a closed time range and a box: ~3 s; without `recorded_at_time_to` it takes a minute or fails). Each bus on a line that calls at the stop is placed on the nearest segment of that line's stop sequence (our MOT files), and the timetable's ride time from there to the stop is added to its ping time. Buses past the stop (nearer the segment after it), off the route or over an hour away are left out. Stride's positions are about a minute old. They show as live (green), like curlbus's, with a small "estimated" on the line that says live: the stop's subtitle, home's nearby stops, the route card's live arrival.
- **When curlbus fails for a stop:** some stops get a 500 from curlbus.app itself (seen 2026-12-14: about 1 valid stop in 5, busy ones like Hashalom station and Azrieli among them; others answer with a timestamp hours old). A failed poll doesn't wipe live times: `stopLive` serves the stop's last answer for up to a minute, then fails. One failed try doesn't turn a stop's times grey: they keep flickering through a second try 3 s later, and only then settle once into the timetable's grey; the polls go on quietly, with no flicker, and the times turn green when one brings live (`liveAsking`, `pollLive` in `src/lib/queries.ts`). Every flicker on screen fades in step (`src/ui/flickerInStep.ts`), and home's stops stop flickering together: a stop that answers first shows its live minutes at once but flickers on until the others answer, 5 s at most (`useAskingTogether`). Home's next ride says "checking live…" or "live times unavailable now" at the end of its title's line, as each nearby stop does on its own. The stop screen's subtitle and each of home's nearby stops then say "live times unavailable now" (curlbus failing) or "no bus on its way" (curlbus answered with no bus), and the rows show the timetable. A stop with no ride at all in the next two hours takes no row for it: "no rides soon" stands on the stop's own line (home) or in the subtitle (stop screen, with today's other lines right under it, and the sheet only as high as they need). The Worker runs its `/api` in one place, Israel (`placement` in `wrangler.jsonc`; curlbus refuses every region alike), and on a curlbus 429, 500 or timeout it serves the stop's copy up to 60 s old. Home says "checking live…" until curlbus has first answered; on the stop screen, home's nearby stops and home's next ride, each row's timetable minutes flicker green, slowly and without a rest, until then (`Eta` `checking`). That green flicker (`liveFlicker`/`liveFlickerBar` in `ui/Status.module.css`) is the app's one cue for a live time still being asked, on every screen.
- **When curlbus throttles us (#67):** asked for many stops at once (a plan's routes, each its boarding stop), curlbus answers 429 to our Worker for most of them. The Worker then serves the stop's last answer up to 60 s old (a second edge-cache copy), else answers 503 `rate-limit`; the engine asks curlbus for at most 2 stops at a time and asks a throttled stop once more after 1.5 s (`curlbusLimited`, `src/engine/stride.ts`). Before this, a route whose stop was throttled lost its live bus, fell back to its planned ride and sank to the bottom of the list (116 on Dec 16).
- **Route cards (#68):** each card asks its boarding stop's live answer (`stopLive`, polled every 15 s while leaving now) on its own, so "comes in N min" shows within a second or two, long before the route's history from Stride; a flickering green bar (`liveFlickerBar`, the same cue as the stop rows) holds its place until then. The insights' live ETAs, from the same `stopLive` answer (Stride estimates included), replace it once they are in.
- **ETAs that can't be right are dropped:** MOT sometimes keeps a bus's ETA at a stop it already passed ("now", while the bus drives on away from it), or gives one far too soon for where the bus is (#63). Each visit carries its bus's position and curlbus the stop's: a bus farther from the stop, in a straight line, than 1.5 km plus 1.2 km a minute until its ETA (from when MOT made the prediction) can't make it, and its visit is left out of the stop's answer (`reachable`, `src/engine/stride.ts`).
- **Bus positions on the map (line screen, plan map):** each stop's arrivals carry the position of every bus heading there, so the Operation `vehiclesLive` asks curlbus (`https://curlbus.app/<stop code>`) for one stop only, the closest station: the line screen's stop (the one it was opened from, else the one nearest you), each plan leg's boarding stop (Emerald, Dec 16: one call, and the buses that matter are the ones on their way to you). Buses already past that stop are not shown. With no stop known, a third, two thirds and the end of each stop sequence (at most 6 stops; measured on line 56, Dec 16: those found 3 of the 5 buses all 50 stops did, and polling all 50 got curlbus to refuse a second burst), keeps the line's buses and refreshes every 10 s: the same age as an ETA. Merged on screen with Stride's (`src/lib/vehicles.ts`): when curlbus has any bus, its positions win (heading from the move since Stride's point), and buses only Stride has are dropped (minutes old, may have ended their ride); with none, Stride's on light rail and trains, and none on a bus line. A bus whose newest curlbus position is over 5 minutes old is left out: MOT keeps predicting arrivals for a bus that stopped reporting, such as one parked at night with its ride left open (#65). Stride's buses are not drawn before curlbus's first answer (else each refresh showed a bus where it was minutes ago, then jumped it ahead), and when no sample stop answers the poll fails, so the map keeps the last live positions; Stride's are used only once curlbus fails outright. curlbus gives no speed, so the line's "avg km/h" stays Stride's.
- **Line screen's open stop uses the stop's own ETAs (Dec 19):** the line screen used to work out a stop's live time only from a bus on its map (where the bus is, plus how late it runs). A bus with no fresh position (often one waiting at its first stop) wasn't on the map, so the stop list said "10 min" in green while the line screen showed only the timetable and "none running now", and when both had the bus the minutes could differ by two or three. Now the open stop also asks `stopLive` for itself (the stop list's own query, so one shared curlbus call) and its ETAs win: the followed bus's, a bus the map lacks added to the departures (`withStopEtas`, `src/lib/vehicles.ts`). Other stops' times still come from the map's buses.

### Israel Railways: train platforms and delays

`https://rail-api.rail.co.il/rjpa/api/v1/timetable/searchTrain`, the search behind rail.co.il. Free but unofficial: it can change without notice, and then stations say live times are unavailable and show the timetable.

- **What it gives:** every trip of a day between two stations: each train's platform at every station, and while it runs, how many minutes late it is (`etaDiffTimes` per station, else `trainPosition.calcDiffMinutes`). There is no "all trains at this station" question.
- **Called by the Worker** (`/api/rail?from&to&date`, `worker/rail.ts`): no CORS header, and it needs the site's key, the Worker secret `RAIL_API_KEY`. It cuts the ~400 KB answer down to what we use and keeps it 30 s at the edge.
- **At a station** (`stationLive`, `src/engine/transit.ts`): the rides due in the next 2 hours (or up to an hour ago: a late train is still coming) are covered with as few questions as possible, each to a later stop many of them share (2 for Savidor, 5 for Lod). `stopLive` answers from them, so the station screen, home, the route cards' live estimate and the "bus coming" bell all count the delay.
- **Which train is which** (`findTrain`, `src/engine/rail.ts`): MOT's timetable has no train numbers, so a train is ours only when it calls at exactly the same stations and leaves within 5 minutes after MOT's time (MOT gives the arrival, Israel Railways the departure: 2 minutes at Savidor). Checked on Dec 22 at 6 stations. No exact match shows no platform: a wrong one is worse than none.
- **Shown:** the platform under the destination on a station's rows, beside each station on the line screen, and at the boarding station in a route's steps; "4 min late" in red. A train that hasn't set off has no delay yet, so its time stays the grey timetable one.
- **Stations** are matched by a fixed list (MOT stop code → their id) in `src/engine/rail.ts`; a new station needs a line there.

### Shabbat buses: the GTFS feeds of Na'im and Sababus

The free municipal buses that run from Friday to Saturday night aren't in MOT's feed. The data job downloads their operators' own GTFS on every run (`WEEKEND_FEEDS` in `src/engine/weekendFeeds.ts`; under 1 MB together) and adds their lines, rides, stops and paths to MOT's files, so every screen and the planner treat them as any other line.

- **When it changes or fails:** the last good zip stays in `/data/weekend/<id>.zip`. A different zip triggers a new import; a failed download uses the kept copy and shows as a note in the info dialog, and never holds MOT's data back.
- **Line ids** start at 1,000,000 (`shared/weekendLines.ts`), made from the feed's own id so a starred line stays starred.
- **Stops** both feeds have are MOT's. A stop more than 60 km from the middle of the feed is a typo (Sababus has one, 111 km off) and is left out of its rides. Na'im gives no cities (we take the nearest stop's) and a few stops with no number (we use its own id).
- **Broken times:** a line with over 40% of its stops at the same minute as the one before is left out until its feed is fixed, and the data log names it (Dec 22: one direction each of Na'im's 706 and 707; 706 crossed the city in 6 minutes).
- **No live data:** the buses report to nobody, so we don't ask Stride about them, and the line screen says "no live location" instead of "none running now".
- **Search:** "נעים" or "סבבוס" ("naim", "sababus") lists an operator's lines; Na'im's are also found by number (705).

### Ministry of Transport GTFS zip: the timetable, route shapes and stop directions

`https://gtfs.mot.gov.il/gtfsfiles/israel-public-transportation.zip`: the official timetable feed, public, no key, ~170 MB.

We read the zip ourselves, in the hourly data job when MOT publishes a new feed, for:

- **The stops:** every stop a ride calls at in the coming two weeks: code, name, city, position.
- **The timetable:** every line, its stops, and every ride of the coming two weeks. Every screen and the planner
  show it at once, from our own files, without waiting for any outside service.
- **Route shapes:** the road a line really drives, instead of straight lines between its stops.
- **Stop directions:** which way traffic faces at each stop (the arrow on stop signs and on the map).

**Never from the browser.** MOT's firewall answers any request that carries an `Origin` header (every request a web page makes to another site) with a "Request Rejected" page instead of the zip, and the server sends no CORS header either. Even if it allowed it, 170 MB per visitor would be absurd. GitHub's servers download it fine, so the data build does:

```
 GitHub Action (.github/workflows/deploy.yml)
   every hour (MOT publishes in the evening; seen at 20:01), plus every push
     │
     ▼ HEAD gtfs.mot.gov.il/…/israel-public-transportation.zip
       Last-Modified same as last time? ──yes──► skip (a second)
              │ no
              ▼ stream-unzip (never held whole in memory), ~30 s
   trips.txt  ──► route_id → shape_id ─┐
   shapes.txt ──► points ──────────────┼─► /data/shapes/index.json + /data/shapes/<id>.json (6,700 shapes)
   stops.txt (with the stops rides call at) ──► /data/stops.json (~31k stops): code, name, city (from stop_desc), position
   stop_times.txt + stops.txt ─────────┴─► /data/stop-bearings.json
                              └────────────► /data/line-stops/<route_id % 256>.json (7,800 lines, ~2 MB gzipped):
   calendar.txt ──► days each ride runs ───┘  each line's stops in order, the ride times between them, and its
                                              rides from yesterday on, 15 days: [first departure, days, timing]
   agency.txt + routes.txt ─────────────────► /data/mot-lines.json (~480 KB gzipped): every running line's name,
                                              operator and type, and the lines that call at each stop
     │
     ▼ deployed with the site; the browser reads stops.json and mot-lines.json once and a line's few-KB files
       when it needs them (src/engine/stops.ts, src/engine/mot.ts, src/engine/shapes.ts)

   lookup: Stride line_ref == MOT route_id
   no shape (trains, ~4% of buses) → straight stop-to-stop lines
```

Code: `src/engine/gtfsImport.ts`, `src/engine/stopBearings.ts` and `src/engine/linePatterns.ts` (build time only), run by `scripts/build-data.ts`; read in the browser by `src/engine/mot.ts`.

**The timetable:** MOT gives every ride of a line the same times between stops (over the whole feed, 1.01 timings per line on average, at most 3), so a ride is just its first departure, the days it runs and which timing it keeps. `motCallsAt` works out what calls at given stops in a time window from that, in the shape of Stride's ride-stop rows, so the planner and the screens read it the same way. A ride from our files has a negative id that says which ride it is (line, stop sequence, day, first departure), so its stops and path need no lookup either.

**If MOT is down or blocks GitHub:** the build keeps the last files it made (they're cached between runs). The timetable covers 15 days from the import and is imported again when fewer than 8 are left, so a week without a new feed still plans on the right days. A day after the window is planned on the same weekday a week or more back, moved forward. A line whose shape is missing is drawn stop to stop.

### Map, paths and search

| Provider                                  | Called by  | Used for                                                                    | Notes                                                                                       |
| ----------------------------------------- | ---------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| **OpenFreeMap** (`tiles.openfreemap.org`) | browser    | vector tiles: Liberty, recoloured for light and dark (`src/map/basemap.ts`) | free, no key, OSM data, labels in Hebrew (`name:he`)                                        |
| **MapLibre GL JS**                        | browser    | the map renderer                                                            | version 6 draws Hebrew labels itself, with no RTL plugin; its worker is a file of our build |
| **MOT GTFS zip** (`gtfs.mot.gov.il`)      | data build | timetable, paths, arrows                                                    | public, no key. See above                                                                   |
| **Nominatim** (OpenStreetMap)             | Worker     | address search, Israel only                                                 | low volume, per its usage policy                                                            |
| **Google Fonts**                          | browser    | Noto Sans Hebrew, Roboto                                                    | system font if it fails                                                                     |

---

## 2. Calculations

Notation: _board_ = where you get on, _alight_ = where you get off, _leg_ = one ride on one line.

### 2.1 Lines at a stop

```
 our MOT files: rides passing the stop, next 2 h ──► by line ──┐
                                                               ├─► shown time =
 curlbus: live ETAs for the stop code ──► match route_id ──────┘   live ETA, else timetable
                                          == line_ref
 The timetable's lines show at once; curlbus's ETAs join them when they come.
 Lines not running now: every line with a ride at the stop today (our files).
```

**One row per line (#73, #74):** MOT gives each route variant of a line its own `line_ref` (Kiryat Ono's line 1 has one
that skips a few stops at night). Variants with the same operator, number and last stop are one row: it opens the variant
that comes first and counts the times of them all, and so does the line's timetable at a stop (`joinVariants`,
`sameSign` in `shared/stopLines.ts`). Live arrivals are still matched by `line_ref`, before the rows are joined.

**What a row says:** where the line goes, once and on one line: its last stop and that stop's city ("To Carmelit Terminal,
Tel Aviv-Yafo"), without the city when the stop already names it and without MOT's "/alighting" mark (`destinationLine`,
`shared/headsign.ts`; the line screen's title is the same). At its end, big, the minutes until the next vehicle, and under
them "Next: 33, 46", the two after it, always in minutes. Green is live, grey is the timetable, each number on its own. A live bus takes the
place of the timetable ride it stands for (the last one due before it, or up to 2 minutes after it), so it never shows
twice (`nextArrivals`, `shared/stopLines.ts`).

**Minutes or clock time (#69):** a bus you are waiting for says how many minutes away it is ("8 min"): each line's
next buses on a stop list, and every stop on the line screen that its ride is still to reach. From an hour away
(`AWAY_MAX_MIN`) it shows the clock time (except in a row's small "Next:", always minutes), which reads better than "95 min", and so does a stop the ride has already
passed. The line screen's open stop counts minutes up to two hours (`OPEN_AWAY_MAX_MIN`), and so does "Next: 26, 56 min"
under it, its line's other departures there (with none that soon: "3 h 20 min"). Clock times are for "Show all", the
whole day's list, and a trip's leave and arrive times stay clock times: there you
compare times or plan around them.

### 2.2 A line's path and live vehicles

```
 path:   MOT shape of the ride running now (or the next one)
           │ snap each stop to the shape near its shape_dist_traveled
           │ (loops and out-and-back roads snap to the right pass)
           ▼
         any stop > 250 m from the shape? ──yes──► straight stop-to-stop lines
           │ no                                    (also: no MOT shape at all)
           ▼
         draw the shape            never invented by a router

 buses:  latest GPS ping per ride, last ~20 min (feed lags ~7) → marker, arrow = bearing
```

**Opened from a stop, the map comes first** (#62): the sheet goes to its middle height, and that height shrinks to the line's title and the stop's own row with its times (`data-sheet-peek`, `src/lib/sheetLayout.ts`), the stop at the top of the list. Tapping another stop, or pulling the sheet up, shows the whole list.

Tapping a bus opens one label (a second tap, or another bus, replaces it; it follows the bus and goes when the bus does): the title has the line's number and the bus's id (`vehicle_ref`, MOT's vehicle number; a press copies it, to report a problem with); under it **left** and **scheduled** side by side, **N min late/early/on time** at departure, and how old the position is, counting on (`src/map/BusLabel.tsx`). When it really left comes from Stride's GPS of that ride (the Operation `rideDeparted`, asked on the tap; the rest shows at once): the first ping over 100 m along the route, less the time to drive that far at 15 km/h, but not before the last ping at the first stop (`departedAt`, `src/engine/transit.ts`). Pings come about once a minute, so it is good to a minute or so. When Stride can't tell (still standing, or first seen over 1.5 km along), only the scheduled time shows, asked again every minute.

**Live times come from the map's buses only (#66):** the line screen has one live source, the line's buses drawn on the map (`vehiclesLive`), so a live time always has its bus in sight; the stop's own curlbus arrivals are not asked here. Each bus is placed on the shown ride's stops and gaps, moved to its own planned start (`placeBus`, `src/lib/vehicles.ts`): the stop it is at (within 300 m) and how late it runs there.

**The stop list follows one bus** (`followBus`), ringed on the map: the bus tapped on the map; else the one within 200 m of you (you ride it, or it is at your stop); else the next to reach your stop; with no stop of yours, the shown ride's own. Every row shows that bus's planned time; from the stop it is at onward, green, with its delay added and the live dot where it is.

**The open stop's strip:** every other bus on the map not yet past that stop gives its time (planned + its delay) to its own departure there, the timetable's nearest within 5 min (`busesDue`, `withBuses` in `src/lib/timetable.ts`).

### 2.3 Trip planner (direct + one transfer)

Built only from MOT's timetable in our files (`src/engine/mot.ts`): no Stride query, no third-party planner. A plan takes about 0.1–0.2 s.

```
 origin                                                         destination
   │ bus stops ≤ 700 m (80 nearest: a dense centre has 25 in 300 m)  │ same radii
   │ rail / light-rail stations ≤ 1.2 km (queried separately)        │
   ▼                                                                 ▼
 departures in the next 75 min you can walk to in time

 DIRECT       ●══════ line X ══════●
            origin stop        destination stop (later in the same ride)
              or a bus whose nearest stop is 700 m–1 km away: the longer walk is
              added to the arrival (one ride, no change to miss)

 ONE CHANGE   ●══ line A ══●  ≤350 m walk  ●══ line B ══●
                     arrive A + walk + 90 s ≤ first B departure
              (up to 40 × 40 line pairs, rail always included,
               A must bring you closer to the destination;
               A's and B's stops from /data/line-stops/)

 The screen shows the direct routes first (operation planDirect) and
 the full plan when the transfers are found.

 KEEP         sort by arrival
              ≤ 2 options starting with the same line
              one option per stretch: the same first line, then another line
                between the same two stops (R1 / R3) → the earlier only
              drop > 50 min worse than the best
              show 6  + best rail/light-rail if within 30 min of the fastest
                      + best single ride (no change) if within 20 min of the fastest
```

```math
t_{\text{walk}} = \frac{1.3 \times \text{distance}}{1.2\ \text{m/s}}
```

The planner picks and ranks stops with that straight-line estimate (1.3 stands in for the street detour). The
options it returns are then re-timed with real street routes: each walk is asked from the Edge (`/api/walk`, OpenStreetMap's
foot router, answers cached a day), so the walk's distance is the street distance at 1.2 m/s and the map draws the walk
along the streets. You leave earlier or later because of it; an option whose street walk makes you miss a change, or
start before now, is dropped. A walk the router can't answer within 3 s keeps its straight-line estimate and line.

**On the screen.** Pressing a route draws it on the map and opens its card into the route step by step; the sheet
stays open. Each line: the walk to its stop, the estimated wait there (from the same live / usual / timetable
breakdown as the card's minutes), the line and its direction, the station to board at and the one to get off at with
their times (live when there is a live estimate), and the stops in between, folded behind their count. A station's
name shows it on the map. Pressing the card again folds the steps away. With no live estimate, the times after boarding follow the usual ride
times of past days, so the steps add up to the card's arrival.

**No route.** When nothing is found for now or later today (late at night, Shabbat), the foot of the screen offers
"Search tomorrow at 08:00": one press sets the departure time to 08:00 Israel time tomorrow and plans again.

### 2.3b "My route": the user's own lines (`src/engine/myroute.ts`)

The user names up to 5 lines in order. Both the plan and the suggestions walk a frontier of stops:

```
 frontier₀ = stops near origin (bus ≤700 m, rail ≤1.2 km)
     │
     ▼  line i: first catchable ride at a frontier stop (by route_short_name)
 every later stop on that ride
     │
     ▼  change: stops within 350 m, ready after walk + 90 s
 frontier_i ──► … next line …
     │
     ▼  last line: stops near destination + final walk → earliest arrival wins
```

Suggestions (the `nextLines` Operation): the chain up to the last chosen line, then every line boardable within 60 min from where it leaves you (same stop or across the street). Lines that also stop near the destination are marked "reaches your destination" and listed first.

### 2.4 History: how does this leg really behave at this hour?

```
 past days: same weekday × 4 weeks   (or last 5 days of the same kind)
     │
     ▼
 GPS pings of the same line, rides scheduled to start within ±45 min of ours
 (±45 / +100 min for second legs: room for a late first leg)
     │
     ▼  per ride: when did it pass board and alight?
 ┌───────────────────────────────────────────────────────────────┐
 │ preferred: distance_from_journey_start crosses the stop's      │
 │            shape_dist_traveled (interpolated)                  │
 │ fallback:  nearest ping within 300 m                           │
 │ reject:    < 45 % of scheduled time, or > 4× scheduled + 20 min│
 └───────────────────────────────────────────────────────────────┘
     │
     ▼
 ride time      = alight − board    ──►  p10 · p50 "usually" · p90 "busy day" (ביום עמוס)
 boarding delay = pass − (scheduled start + stop offset)
 on-time rate   = share between 1.5 min early and 5 min late
 usual speed    = distance along the route ÷ time driven in those windows (2.7)
```

**Holidays** (`src/engine/holidays.ts`): every date has a service kind: _workday_ (Sun–Thu), _eve_ (Friday, or the eve of a chag), _rest_ (Saturday, or a chag) or _break_ (chol hamoed, Purim). Past days of another kind than the trip's are skipped, so Rosh Hashana never counts as a usual Sunday. A trip on a holiday is compared day by day with days of its kind (a chag with Saturdays and other chagim). The dates come from `src/engine/holidayDates.ts`, generated from the Hebrew calendar by `npm run holidays` (a test fails once it reaches less than a year ahead).

### 2.5 Replay: if I had left at this time on each past day

```
 day 1  leave ─walk─► stop ··wait··► bus A (first real pass ≥ clock) ═ride═► walk ─► bus B ═► arrive 12:14
 day 2  leave ─walk─► stop ·····wait·····► bus A ═══ride═══► walk ─► bus B ═► arrive 12:22
 day 3  leave ─walk─► stop ··wait··► ✗ no bus came                          → counts against reliability
 day 4  (no data for the line that day)                                      → left out
                                                                              ─────────────
                                         usually = median · busy day = p90 of the arrivals
                                         reliability = completed days ÷ days with data
```

```
clock = leave time + walk to first stop
for each leg:
    bus  = first observed pass at the board stop with time ≥ clock
    ride = its real ride time (or that leg's median if the alight ping is missing → "~")
    clock = bus.board + ride + walk to next stop
```

A line with no GPS at all (Jerusalem LRT, trains) is assumed to run to timetable, marked "~".

### 2.6 Transfer success rate

Every past leg-1 arrival delay paired with every past leg-2 departure delay (same hour, all sampled days, typically 100–200 pairs):

```
                     leg-2 departure delay samples
                      −1   0   +1  +3  +5
 leg-1        +0   │  ✓   ✓   ✓   ✓   ✓
 arrival      +2   │  ✗   ✓   ✓   ✓   ✓       success = ✓ ÷ all pairs
 delay        +4   │  ✗   ✗   ✗   ✓   ✓
 samples      +7   │  ✗   ✗   ✗   ✗   ✓       ✓ when  plan arr₁ + delay₁ + walk
                                                     ≤ plan dep₂ + delay₂
```

It counts both "my first bus is late" and "the second bus is late too, which saves me".

### 2.7 Live congestion of a line

```
 speed ratio = line's average speed, last ~6 min ÷ its usual speed at this hour (2.4)
               both: distance along the route ÷ time between pings, summed over the line's buses
               (transit.ts `progress`), not speedometer readings, so a bus at a red light reading 0 km/h
               counts only for the seconds it stands there. Pings before a ride's start (terminal), jumps back,
               and gaps over 5 min are left out; under 3 min of driving in all: no reading.

 0 ────── 0.6 ────── 0.85 ────── 1.15 ──────►
   heavy     moderate     normal       light
```

### 2.8 Live arrival estimate ("לפי המצב עכשיו")

```
 now ─walk─► board ═══════ ride ═══════► walk ─► board ═══ ride ═══► arrive
              │                 │
              │                 └ usual ride (p50) × factor (below)
              └ live ETA from curlbus (first after you reach the stop)
                else scheduled time + usual boarding delay
```

```math
\text{factor} = 1 + 0.5\left(\frac{1}{\text{speed ratio}} - 1\right), \qquad 0.8 \le \text{factor} \le 1.6
```

Only half the congestion deviation is applied: a line-wide speed is a proxy for your segment.

**Ride minutes on screen are always measured, never the timetable's.** Each ride on the trip's time line shows:

```
 live estimate, on measured rides  →  usual ride (p50) × factor
 else measured on past days        →  p50 of (alight − board)
 else                              →  no minutes (the badge alone; the bar keeps the timetable's share only for proportion)
```

### 2.9 Recommendation ("מומלץ עכשיו" and the compare verdict)

```math
\begin{aligned}
\text{score} = A &+ w_{\text{badDay}}\,(T_{\text{busy}} - T_{\text{usual}}) \\
&+ \sum_{\text{changes}} (1 - p)\,h \\
&+ w_{\text{walk}}\,t_{\text{walk}} + w_{\text{transfer}}\,n \\
&+ \min(\text{directMaxMin},\; w_{\text{direct}}\,d)
\end{aligned}
```

| Symbol                               | Meaning                                                                                                             |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| $A$                                  | expected arrival: live, else usual on past days, else timetable                                                     |
| $T_{\text{busy}} - T_{\text{usual}}$ | unpredictability                                                                                                    |
| $p$                                  | chance of making a change; the term is 0 when that line comes every ≤ `safeHeadwayMin` (light rail, frequent lines) |
| $h$                                  | minutes to the next ride: the timetable's, else `USUAL_HEADWAY_MIN` by mode                                         |
| $t_{\text{walk}},\ n$                | walking minutes, number of changes                                                                                  |
| $d$                                  | extra minutes away from home, against the other routes (longer or less direct)                                      |

The lowest score wins.

Every weight lives in `shared/ranking.ts` (`DEFAULT_WEIGHTS`, `USUAL_HEADWAY_MIN`, `WALK_INSTEAD_MAX_MIN`). The Engine sends the facts (`Insights.facts`); the plan screen applies the weights, so a rider can change them in the list's calculator dialog (kept in `localStorage`, key `rank-weights`). Each card's calculator dialog prints the trip time as a sum (walk + wait + ride + … = total, door to door) and the score's terms.

The planner drops a ride that could be walked: with one change, if walking from the first ride's stop to the destination (or from the start to the second ride's stop) takes ≤ `WALK_INSTEAD_MAX_MIN` (10 min), the trip becomes one ride and a walk.

Cards are sorted by score (`rankItineraries`), so the recommended route is always first. The list re-sorts once, when every route's insights are in; failed ones go last; the user's own route stays pinned on top. The compare screen lists the reasons that drove it (live arrival, bad-day spread, risky transfer, a line stuck in traffic).

### 2.10 Traffic on the line you're viewing (🚦)

Only the ride drawn on the map is read. The client sends its path (the `trafficPath` Operation) every minute.

```
 1. cut     ●────┬────┬────┬────┬────┬────●   ~150 m pieces, exact path coordinates
 2. read    bus GPS segments (same bus, pings 20–200 s apart, < 400 m):
              piece read when 2+ segments within 22 m, pointing the same way (≤ 40°)
              level = speed ÷ same spot one week earlier (±12 min, ~250 m cells)
                      red < 60 %  ·  orange < 85 %  ·  green otherwise
 3. fill    ▓▓▓ ? ? ▓▓▓  →  ▓▓▓▓▓▓▓▓▓   gap ≤ 2 unread pieces between same levels
 4. draw    ════════════════════════   half: the line's own colour
            ▓▓▓▓▓▓▒▒▒▒░░░░▓▓▓▓▓▓▓▓▓▓   half: green / orange / red, grey = unread
```

Road traffic beyond buses: none yet; no free provider has flow or incident data for Israel. See [DATA-PROVIDERS.md](DATA-PROVIDERS.md).

### 2.11 Mode detection

```
 GTFS route_type:  0 light rail · 2 train · 3 bus · 5 cable car (Haifa) · 715 on-demand
 BRT (Haifa Metronit) is route_type 3 in the feed → detected by name "מטרונית"
```

### 2.12 Next ride on home

```
 where to:  the most frequent destination ≥ 1 km from me   (at home → work, at work → home)
 lines:     planDirect(me → there)  ── none? ──► plan (full)   our files, no Stride
            → first line of each route, at its boarding stop, once each, at most 4
 times:     each boarding stop's timetable + curlbus live ETAs (as §2.1), matched by line_ref
            until they come: the plan's boarding time
```

- Destinations come from trip history (`future-bus:destinations`, this browser only); nothing to set up.
- Shown only with a location fix and such a destination. The card's place isn't repeated in the list below.
- Code: `src/pages/home/likelyRide.ts` (choice), `NextRide.tsx` (card). Perf: `e2e/engine/perf/home.spec.ts`.

---

### 2.13 Service changes

MOT announces detours, cancelled and moved stops and changed times as GTFS-RT service alerts. MOT gives that feed only to registered servers with a fixed address, which a Cloudflare Worker doesn't have, so the Worker (`worker/alerts.ts`, `GET /api/alerts`) reads [bus-alerts.com](https://bus-alerts.com/) (public domain, it reads the MOT feed and resolves each alert to route ids and stop codes), keeps only alerts that name lines or stops and are not over, and caches the answer at the edge for 5 minutes. The app asks it every 5 minutes, quietly (`alerts` Operation); a failure shows nothing.

```
 alert: routes (line_ref) · removed / added stop codes · periods [start, end]
   line screen   its line_ref, on now or starting within 12 h  → one red line above the stops; removed stops crossed out
   stop screen   the stop removed or added there                → the same line; a line of the stop with an alert gets a mark
   route card    a ride's line during that ride, or its board / alight stop removed then → the same line on the card
```

On the line screen the note stays pinned at the top of the stop list while it scrolls. The line opens every alert's full text (`src/components/AlertNote.tsx`, matching in `src/lib/alerts.ts`). Not done yet: dropping or penalising a route the alert breaks (DATA-PROVIDERS §2).

### 2.14 Get off soon

The bell (on a line's open stop, at the start of its departures; on each ride's get-off station in a route's steps) watches the **phone's own location**: bus GPS reaches us about 7 minutes late, too late to wake anyone. `src/lib/getOff.ts`:

```
 each location fix ─► within 150 m of the stop before?  ─┐
                      within 500 m of the rider's stop?  ─┴─► buzz (vibrate), three beeps, a notification,
                                                              the notice turns gold: "your stop is next"
```

While it watches, the notice under the top edge shows the stop and the distance, with ✕ to stop; it stops by itself 10 minutes after waking. The screen is kept on (Wake Lock), because browsers stop location updates for a page in the background, so the app must stay open. iPhones don't vibrate for web pages: the beep and the notification stand in.

**Bus coming.** A second bell, on each ride's boarding station in a route's steps, watches that stop's live arrivals (curlbus, every 10 s) for the ride's line. `src/lib/boardSoon.ts` follows the line's live bus nearest the planned boarding time (by vehicle, so a later bus can't take its place) and buzzes, beeps and notifies twice: when it is **3 minutes** away (`NEAR_MIN`) and when it is at the stop (under 30 s, or gone from the stop's arrivals once near). Its notice shows the line, the stop and the minutes; it stops by itself 15 minutes after the bus came. Same rules as above: the app must stay open, the screen is kept on (`src/lib/alarm.ts`, shared by both bells).

### 2.15 Paying

Smart Line never handles the payment: only the apps the Ministry of Transport approved may scan the QR code on the bus
(Moovit, Rav-Pass, Pango, egg and Cello, [bus.gov.il](https://bus.gov.il/mobile-payment)). The **Pay** button (a QR code,
beside the location button on the map) opens `/pay`, where a tap picks an app and opens it; after that the button opens the picked app at once, over
that same screen, so another can be picked on the way back. The choice stays in this browser (`src/lib/pay.ts`).

How far the link goes depends on the payment app (Dec 2026). On Android every link names its app, so a missing app means
its store page, never a web page:

- **Rav-Pass and egg** open on their bus QR scanner: `/app_actions/pay/bus` on `app.ravpass.co.il` and `egg.hopon.co`
  (egg is built on Rav-Pass's system). Each site lists its app as the one that opens its links (`assetlinks.json`); the
  path is the one the open-source Kav app uses. On iPhone, Rav-Pass opens by `hopon://`, on its first screen.
- **Moovit** documents `moovit://` links, none to its payment screen: it opens on its nearby screen.
- **Cello** lists `/rav-pass/` among the addresses its app opens (`www.cellopark.co.il/apple-app-site-association`), so on
  Android it should open on public transport. On iPhone, through its store page.
- **Pango** has no link we know of, so its store page opens, where "Open" starts the app.

A new link goes in `PAY_APPS` as `androidLink` or `iosLink`.

### 2.16 Your location

`locate` in `src/store.ts`. At startup a quick rough fix shows the dot first, then a precise one (GPS, never a cached fix) takes over. A fix less sure than 2 km (`ROUGH_FIX_M`, from the browser's `coords.accuracy`) came from Wi-Fi or the IP address, which on a desktop without GPS is often another city: the app still uses it, but zooms out less, says it may be wrong (long-press or right-click the map to choose a point), and doesn't remember it as where the map opens next time.

The app always opens on where you are: the map starts on the last precise fix (`lastMe`) and moves to this visit's fix when it comes (a rough first one, then the precise one). It doesn't when the app opened on a link (a stop, a line, a plan), or when the map was moved by hand before the fix came. An installed app often resumes instead of starting, so every time it comes back to the front (`useLocateOnOpen` in `src/App.tsx`) counts as opening it, on the home screen with no trip in progress. With no location (denied, or none), the map stays on the default view.

## 3. Known limits

| Limit                                                          | Way out                                                                                                                                                                           |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 transfer, rides in the next ~75 min of today only            | OpenTripPlanner on the MOT GTFS, keep this insight layer on top                                                                                                                   |
| history sampled on demand (4–5 days)                           | nightly per-segment travel-time stats: months, instant                                                                                                                            |
| live estimate and score weights are untuned heuristics         | tune against real outcomes                                                                                                                                                        |
| curlbus: community service, no guarantees (fine for ~20 users) | direct MOT SIRI access before going wider                                                                                                                                         |
| the map needs WebGL; phones may drop it and never give it back | a context still lost 2 s after the page shows rebuilds the map on the same view; no WebGL at all shows a note with "Try again", the rest of the app works (`src/map/MapView.tsx`) |
