# Schedules and the midnight window

When the app's data is refreshed, what it can't have yet at a given hour, and how each part of the app covers the
gap. Code: `.github/workflows/deploy.yml`, `scripts/build-data.ts`, `src/engine/stops.ts`, `src/engine/planner.ts`,
`src/engine/transit.ts`.

## The two sources

| Source | What the app takes from it | When it changes | Limit |
|---|---|---|---|
| **Stride** (`open-bus-stride-api.hasadna.org.il`) | each service day's stops; timetables, routes, rides, live and past bus GPS (asked for at runtime) | a service day's GTFS appears **only once that day has started**, some time after midnight Israel time (not yet at 00:50 on 2026-12-01) | no future days, ever. Stop ids change every day. A day can be broken (2026-11-29: one stop with a NaN coordinate made every page holding it fail with HTTP 500) |
| **MOT GTFS zip** (`gtfs.mot.gov.il`) | route shapes and the way traffic faces at each stop (build time only) | about once a day, around 20:00 Israel time (`Last-Modified` 29 Nov 18:01 GMT, 30 Nov 17:50 GMT) | about 200 MB unzipped, too big for the browser. It holds the coming weeks, but the app doesn't use its timetable yet (see `DATA-PROVIDERS.md`) |

## The window problem

Stride is the only timetable source the app uses, and it knows only days that have already started:

```
                        Stride knows ───────────────────────────►│
   ... 29 Nov    30 Nov    1 Dec (today)                         │   2 Dec    3 Dec ...
  ─────┬─────────┬─────────┬──────────────────────────────────────┼─────────────────────────►
       ✓         ✓         ✗ 00:00 → Stride publishes             │   ✗ never, until that day starts
                           (today's stops, routes, stop ids       │
                            don't exist yet)                      │
```

That leaves two holes:

1. **Just after midnight**: today has started on the clock but not in Stride. Every "today" query comes back empty.
2. **Any later day**: a trip planned for tomorrow, or for next Tuesday, has no timetable at all.

On top of that, a stop id is valid for one service day only, so mixing days (yesterday's stop ids, today's
timetable) doesn't work.

## How each hole is covered

```
 user asks for…                 what the engine does                                   code
 ─────────────────────────────  ─────────────────────────────────────────────────────  ───────────────────────────
 map / nearby stops / search    newest published day ≤ today, at once, from /data      stops.ts getStops, load
                                (stops barely change day to day). Re-reads the tiny
                                stops/index.json every 5 min; downloads the new day's
                                file once it appears. Asks Stride only when nothing is
                                published at all.

 a trip now, after midnight     service day = time − 3h: a 00:10 ride belongs to the   planner.ts timetableFor
 (e.g. 00:10)                   day that started yesterday, which Stride has.

 a trip on a later day,         same weekday 1, 2, 3 or 4 weeks back, same local      planner.ts timetableFor,
 or today before Stride         clock time (DST-safe), then every time is shifted     stops.ts sameClockShift
 publishes                      forward to the asked day. 30 days of stops are kept
                                so 4 weeks back is always there.

 line search / a line's page    today's routes; when empty, yesterday's. An empty     transit.ts searchLines,
                                "today" is cached only 5 min so the new day shows up   routeOf
                                soon after Stride publishes it.

 a day Stride can't fully send  the failing page is split in halves down to the bad   stops.ts stopRows
                                row, which alone is skipped (about 30 small requests)
```

The planner's fallback, drawn for a trip planned at 00:10 on Tuesday 1 Dec for 08:00 the same day:

```
  asked: Tue 1 Dec 08:00
          │  service day = 08:00 − 3h → 1 Dec ── Stride: not published ✗
          ▼
  try Tue 24 Nov 08:00 (1 week back) ── /data/stops/2026-11-24.json ✓
          │
          ▼
  plan on 24 Nov's timetable, then shift every time +7 days → shown as Tue 1 Dec
```

## Schedules

### The data job (GitHub Actions, `.github/workflows/deploy.yml`)

```
 trigger                      when                                  what happens
 ───────────────────────────  ────────────────────────────────────  ────────────────────────────────────────────
 schedule  cron '7 * * * *'   every hour at :07 UTC, which is :07   npm run data; build + deploy only if new
                              Israel time too (UTC+2 / UTC+3 are     data came in, otherwise done in ~1 min
                              whole hours): 00:07, 01:07, …
                              GitHub often starts it minutes late
 push to main                 every push                            data, build and deploy, always
 workflow_dispatch            by hand (Actions tab)                 same as a push
```

**Why hourly.** Neither source says when it publishes: Stride's new day lands at an unknown hour after midnight,
and MOT's feed around 20:00. Polling bounds the delay to about an hour, and a run that finds nothing costs about a
minute and deploys nothing. The data isn't urgent (every gap above has a fallback), so the gain is small: trips
later today get the real timetable instead of last week's shifted one about an hour sooner. Once `npm run data:log`
shows when Stride publishes, the schedule can shrink to a few runs after that hour plus one after 20:00 for MOT.

What one run of `npm run data` (`scripts/build-data.ts`) does:

```
  restore public/data from the Actions cache (last run's files)
          │
          ├── Stride: for each of the last 30 Israel dates without stops/<date>.json
          │      ask Stride ──► stops?  yes → write the file            (new data)
          │                             none, today → "not published yet" (expected)
          │                             none, older day → warning        (a gap)
          │                             error → failed
          │   delete files older than 30 days, rewrite stops/index.json
          │
          └── MOT: HEAD the zip ──► Last-Modified same as shapes/index.json?
                                     yes → "unchanged"
                                     no  → download, rebuild shapes/* + stop-bearings.json + line-stops/* (new data, ~35 s)
          │
  new data? ── save the cache, build, deploy to Cloudflare
  a fetch failed? ── deploy what did succeed, then fail the run (red in Actions)
```

### A typical night

```
 Israel time   GitHub job                                    open app tabs
 ───────────   ───────────────────────────────────────────   ───────────────────────────────────────────────
 20:07         MOT feed changed at ~20:00 → import, deploy   new shapes on the next page load
 23:07         nothing new                                   —
 00:00                                                       "today" = new date; stops index stays on yesterday's
 00:07         Stride: today not published yet → nothing     map/search: yesterday's stops · trips now: yesterday's
               new, no deploy                                 service day (−3h) · later trips: last week's, shifted
 01:07         Stride published? → write today's stops,      within 5 min: re-read index.json, download today's
               deploy (~3 min)                                stops, switch to them
 02:07 …       nothing new                                   —
```

Stride's exact publishing hour isn't known yet. `npm run data:log` shows, run by run, when "not published yet"
turns into "(new)".

### Timers inside the app

| What | How often | Code |
|---|---|---|
| Look for today's stops while showing an older day | every 5 min (reads only `stops/index.json`, never cached) | `stops.ts` `RETRY_MS` |
| A published day's stops file | downloaded once, never changes | `stops.ts` `staticStops` |
| Stride routes for today, when empty | cached 5 min | `transit.ts` `searchLines` |
| Stride routes of yesterday (fallback) | cached 6 h | `transit.ts` `searchLines` |

## Watching it

Every run leaves a "Data" annotation and a summary table with one line per fetch. A failed fetch makes the run red.

```sh
npm run data:log          # last 48 runs, Israel time, newest first
npm run data:log -- 200   # more
```

```
Israel time        trigger   result       fetches
2026-12-01, 00:50  push      ✓ new data   Stride stops 2026-12-01: not published yet · MOT feed unchanged (…) · Stride stops 2026-11-29: 30628 stops (new)
```
