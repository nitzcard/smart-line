# Data providers: what we use, what's better, and how to plan around disruptions

Reviewed 2026-11-26. "Verified" means checked against the provider's own docs or code; everything else is a lead to confirm before building on it. Rule: **free providers only, no card**.

## 1. Are we using the best provider for each job?

```
 JOB                     TODAY                          ──►  RECOMMENDED
 ─────────────────────── ────────────────────────────── ──── ───────────────────────────────
 timetable               MOT GTFS zip direct  ✔ done 12-02    keep (15 days ahead, in our files)
 stops                   MOT GTFS stops.txt   ✔ done 12-03    keep (was Stride, one file per day)
 route paths             MOT GTFS shapes.txt  ✔ done 11-28    keep
 live "next bus" ETAs    curlbus (hobby project)         ──►  MOT SIRI-SM direct   (built 12-23, waits for key)
 bus GPS, history        Stride                               keep + nightly segment stats
 trip planning           own planner (1 change, 75 min)  ──►  OpenTripPlanner 2 (~4 GB RAM)
 service changes         bus-alerts.com ✔ 12-11           ──►  MOT GTFS-RT Service Alerts direct
 road closures           ✗ nothing                       ──►  Waze for Cities (via a city)
 live traffic            own bus GPS on the viewed line       keep (no free provider has Israel data)
 trains                  MOT GTFS + Israel Railways ✔ 12-22   keep (unofficial: platforms, delays)
 address search          Nominatim ✔                          keep; GovMap to check
 holidays                @hebcal/core ✔ 12-11             keep (history skips them)
 weather                 ✗ nothing                       ──►  Open-Meteo (or IMS)
```

Details per job:

| Job             | Why                                                                                                                                                                                                                                                                                                                                              | Cost / access                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Timetable       | `https://gtfs.mot.gov.il/gtfsfiles/israel-public-transportation.zip` (verified, used by bus-alerts) has the coming weeks of service. Done 2 Dec 2026: the hourly data job, when MOT publishes a new feed, writes the next 15 days into static files, and every screen reads them at once (Stride's copy of 2 Dec came without most rides' stops) | Free, public, no key. ~170 MB zip, imported in ~35 s by the data job; ~2.5 MB gzipped of static files                          |
| Route paths     | The operator's own path: no guessing through the road network                                                                                                                                                                                                                                                                                    | Free                                                                                                                           |
| Live ETAs       | Same data at the source, no third party. curlbus already returns 500 for some stops                                                                                                                                                                                                                                                              | Free, needs registration and a whitelisted server IP                                                                           |
| Bus GPS         | Stride is the only public archive of every SIRI ping. A nightly job storing per-segment travel times by hour and weekday makes history instant and months long                                                                                                                                                                                   | Free                                                                                                                           |
| Trip planning   | 2+ transfers, any date, walking on real streets, alerts handled natively                                                                                                                                                                                                                                                                         | Self-hosted                                                                                                                    |
| Service changes | Start/end period, affected routes/stops/trips, cause, effect, Hebrew text. [ICD spec](https://www.gov.il/BlobFolder/generalpage/special_notices_to_developers/he/ICD_Service_Alerts_2_2.pdf); [bus-alerts.com](https://bus-alerts.com/) ([code](https://github.com/dvorakroth/bus-alerts)) shows it's usable                                     | Free. URL and key from MOT's [developer registration](https://www.gov.il/he/departments/general/special_notices_to_developers) |
| Road closures   | Waze has the best Israeli coverage, but its [feed](https://www.waze.com/ccp) is only for public authorities and partners (Tel Aviv, Haifa are partners). HERE lists roadworks but is paid; TomTom has no Israel data                                                                                                                             | Waze: free via a city partner                                                                                                  |
| Live traffic    | **No free provider has Israel data** (TomTom: none): empty flow tiles, `flowSegmentData` says "point too far" everywhere, 0 incidents for Tel Aviv (checked 2026-11-28; Istanbul works with the same key). HERE and Google cost money                                                                                                            | Free                                                                                                                           |
| Trains          | No official public API; rail.co.il's JSON (platforms, delays) works but can change without notice. Done 22 Dec 2026, through the Edge's `/api/rail`                                                                                                                                                                                              | Free, fragile                                                                                                                  |
| Walking routes  | OpenStreetMap's public foot router (routing.openstreetmap.de, OSRM) through the Edge's `/api/walk`: street distance and path for the walks of the options shown                                                                                                                                                                                  | Free, fair use; answers cached a day, 3 s timeout, straight-line fallback                                                      |
| Address search  | Nominatim (OpenStreetMap) for search and reverse (`worker/geocode.ts`). TomTom was tried and removed: it finds exact houses better, but needs a key and has quotas                                                                                                                                                                               | Nominatim: free, low volume; answers cached a day                                                                              |
| Holidays        | Holidays change timetables and traffic: leave them out of "same weekday" history, or compare with other holidays                                                                                                                                                                                                                                 | Free                                                                                                                           |
| Weather         | Rain slows buses; a correction factor once there's enough history                                                                                                                                                                                                                                                                                | Free                                                                                                                           |

**Priority** (value for effort):

```
 1 MOT service alerts ─► 2 MOT GTFS direct ─► 3 Hebcal in history ─► 4 SIRI-SM direct ─► 5 OpenTripPlanner ─► 6 road closures
   (shapes ✔, future days left)
```

## 2. Planning around blocked roads and other problems, including future ones

```
                   ┌─────────────────────────────┐
                   │ what kind of problem?       │
                   └──┬────────┬────────┬────────┬┘
        announced     │        │ planned│        │ recurring
        service change│        │ closure│ now    │
                      ▼        ▼        ▼        ▼
  source      MOT alerts   Waze/HERE   our live   our history
                           incidents   GPS        replay ✔
                      │        │        │        │
  effect      drop / penalty  penalty   slow the   "usually / busy day"
              + flag         + warning  estimate   (minus holidays)
```

| Kind                                                      | Example                                                            | Source                                                                            | What the planner does                                                                                                                                                                                                                                             |
| --------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Announced service change**                              | "Line 5 detours via Ibn Gvirol 28.11–3.12", "stop 21378 cancelled" | MOT service alerts (`active_period`, `informed_entity` route/stop/trip, `effect`) | Check each leg against alerts **at the time of that leg**, future trips too. `NO_SERVICE` / stop cancelled: drop the option. `DETOUR` / `STOP_MOVED`: keep, add a penalty, flag it. The alert becomes the card's key fact and its text goes in the details dialog |
| **Planned road closure** (works, marathon, demonstration) | "Allenby closed Friday 06:00–14:00"                                | Waze via a city (or HERE, paid), with geometry and start/end                      | Intersect with each leg's shape (30 m buffer) during the leg's time. Hit = "may be diverted": penalty, warning, prefer routes that avoid it                                                                                                                       |
| **Unplanned, now**                                        | accident, police closure                                           | our live GPS: buses > 150 m off their shape, or several stopped on one segment    | Live speed ratio already slows the estimate. Add off-route detection: "line disrupted now" when 2+ buses of a line deviate                                                                                                                                        |
| **Recurring**                                             | Ayalon jam at 08:00                                                | our history replay (built)                                                        | Already "usually / busy day". Improve: leave holidays out, compare eve-of-holiday with eve-of-holiday                                                                                                                                                             |

### Scoring with disruptions

The score today (HOW-IT-WORKS §2.9) gets one more term:

```math
\begin{aligned}
\text{score} &= \text{live arrival} + 0.25 \times \text{busy-day spread} \\
&+ \text{missed-transfer cost} \\
&+ \sum_{\text{legs}} P(\text{disruption hits the leg}) \times \text{extra minutes}
\end{aligned}
```

| Disruption               | $P$                                     | Extra minutes                                      |
| ------------------------ | --------------------------------------- | -------------------------------------------------- |
| announced cancellation   | 1                                       | option removed                                     |
| announced detour         | 1                                       | learned from past detours of the line (default 10) |
| planned closure on route | 0.7                                     | 10 until measured                                  |
| live off-route buses     | share of the line's buses off-route now |                                                    |

### What it takes

```
 1 register with MOT ─► 2 src/engine/alerts.ts ─► 3 API ─► 4 UI ─► 5 later
   (human step: forms,   poll every 2 min,     /plan and   alert outranks    closure provider,
    server IP; SIRI-SM   decode protobuf       /insights   the key fact;     off-route detection
    at the same time)    (gtfs-realtime-       attach      details dialog    in src/engine/traffic.ts
                          bindings), index     alerts[];   shows the text;
                          by route/stop/period  Alert type  line + stop
                                               in shared/  screens too
```
