# Schedules

When the app's data is refreshed, and which days it covers. Code: `.github/workflows/deploy.yml`,
`scripts/build-data.ts`, `src/engine/stops.ts`, `src/engine/mot.ts`, `src/engine/planner.ts`.

## Where each piece of data comes from

| Source                                            | What the app takes from it                                                                                                                                                                                           | When it changes                                                                                                                   |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **MOT GTFS zip** (`gtfs.mot.gov.il`)              | everything scheduled: the stops, the timetable of the next two weeks, the lines' names, route shapes, the way traffic faces at each stop. Read by the data job into our files (`public/data/`), never by the browser | about once a day, around 20:00 Israel time (`Last-Modified` 29 Nov 18:01 GMT, 30 Nov 17:50 GMT). Each feed holds the coming weeks |
| **Stride** (`open-bus-stride-api.hasadna.org.il`) | only what MOT doesn't publish: where the buses are now, and where they were on past days (GPS), asked by the browser while a screen is open                                                                          | every minute or so, ~7 min behind                                                                                                 |
| **curlbus** (through our Worker)                  | live "next bus" arrival times at a stop                                                                                                                                                                              | live                                                                                                                              |

Every screen and the planner answer from our files at once. Stride's and curlbus's parts fill in when they come;
if they don't come, the screen still has the timetable.

## The timetable window

The data job writes the rides of 15 service days, from yesterday (a ride after midnight belongs to the day before):

```
   yesterday  today  +1  +2  …                                   +13
  ─────┬───────┬─────┬───┬──────────────────────────────────────────┬────►
       └──────────────── /data/line-stops/, mot-lines.json ─────────┘
        imported again when MOT publishes a new feed, or when fewer than 8 days are left
```

| You ask for…                            | What the engine does                                                                                                 | Code                                                     |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| a trip now, or on any day in the window | plans on that day's rides, straight from the files                                                                   | `planner.ts` `timetableFor`, `mot.ts` `motCallsAt`       |
| a trip just after midnight (e.g. 00:10) | rides after midnight count on the day before, which the window has                                                   | `mot.ts` `serviceDays`                                   |
| a trip on a day after the window        | the same weekday one or more weeks back, same local clock time (DST-safe), every time moved forward to the asked day | `planner.ts` `timetableFor`, `stops.ts` `sameClockShift` |
| the stops on the map, nearby, in search | `stops.json`: every stop a ride calls at in the window, read once                                                    | `stops.ts` `getStops`                                    |

There is no midnight gap any more: Stride knows a service day only once it has started, but MOT's feed has the
coming weeks, so today and tomorrow are always in the files.

## The data job (GitHub Actions, `.github/workflows/deploy.yml`)

```
 trigger                      when                                  what happens
 ───────────────────────────  ────────────────────────────────────  ────────────────────────────────────────────
 schedule  cron '7 2 * * *'   every day at 02:07 UTC: 04:07 Israel  npm run data, build, deploy
                              time in winter, 05:07 in summer
                              GitHub often starts it minutes late
 push to main                 every push                            the same
 workflow_dispatch            by hand (Actions tab)                 the same
```

**Why daily.** MOT doesn't say when it publishes (around 20:00 so far), so the early-morning run picks up the
evening's feed before the day's rides: a new feed reaches the site at most about a day late. Hourly polling cost
~720 runs a month of GitHub Actions minutes, almost all of them finding nothing new. The timetable covers 15 days
and is imported again with fewer than 8 left, so a failed run just retries the next day, with a week still left.

What one run of `npm run data` (`scripts/build-data.ts`) does:

```
  restore public/data from the Actions cache (last run's files)
          │
          └── MOT: HEAD the zip ──► same Last-Modified as last time, every file there, and 8+ days left in the
                                    window?  yes → "unchanged"
                                             no  → download, rebuild stops.json, line-stops/*, mot-lines.json,
                                                   shapes/*, stop-bearings.json  (new data, ~35 s)
          │
  save the cache, build, deploy to Cloudflare
  the import failed? ── deploy the last good files, then fail the run (red in Actions)
```

### Timers inside the app

| What                                                       | How often                                                | Code                 |
| ---------------------------------------------------------- | -------------------------------------------------------- | -------------------- |
| `stops.json`, `mot-lines.json`, a line's `line-stops` file | read once per tab (the site caches `/data/` for an hour) | `stops.ts`, `mot.ts` |
| a line's buses (Stride GPS)                                | every 15 s while its screen is open                      | `lib/queries.ts`     |
| a stop's arrivals (curlbus)                                | every 20–30 s while its screen is open                   | `lib/queries.ts`     |

## Watching it

Every run leaves a "Data" annotation and a summary table with one line per fetch. A failed import makes the run red.

```sh
npm run data:log          # last 48 runs, Israel time, newest first
npm run data:log -- 200   # more
```

```
Israel time        trigger   result       fetches
2026-12-02, 20:07  schedule  ✓ new data   MOT feed Wed, 02 Dec 2026 17:50:58 GMT: 31302 stops, 6700 shapes, … (new, 34s)
```
