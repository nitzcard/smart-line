# Data providers: what we use, what's better, and how to plan around disruptions

Reviewed 2026-11-26. "Verified" means checked against the provider's own docs or code; everything else is a lead to confirm before building on it. Rule: **free providers only, no card**.

## 1. Are we using the best provider for each job?

```
 JOB                     TODAY                          ──►  RECOMMENDED
 ─────────────────────── ────────────────────────────── ──── ───────────────────────────────
 timetable               Stride's copy of today's GTFS   ──►  MOT GTFS zip direct  (planned)
 route paths             MOT GTFS shapes.txt  ✔ done 11-28    keep
 live "next bus" ETAs    curlbus (hobby project)         ──►  MOT SIRI-SM direct   (needs registration)
 bus GPS, history        Stride                               keep + nightly segment stats
 trip planning           own planner (1 change, 75 min)  ──►  OpenTripPlanner 2 (~4 GB RAM)
 service changes         ✗ nothing                       ──►  MOT GTFS-RT Service Alerts
 road closures           ✗ nothing                       ──►  Waze for Cities (via a city)
 live traffic            own bus GPS on the viewed line       keep (TomTom: no Israel data)
 trains                  timetable only                  ──►  Israel Railways (unofficial)
 address search          TomTom (house nos.) + Nominatim ✔    keep; GovMap to check
 holidays                ✗ nothing                       ──►  Hebcal
 weather                 ✗ nothing                       ──►  Open-Meteo (or IMS)
```

Details per job:

| Job             | Why                                                                                                                                                                                                                                                                                                                  | Cost / access                                                                                                                         |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Timetable       | `https://gtfs.mot.gov.il/gtfsfiles/israel-public-transportation.zip` (verified, used by bus-alerts) has the coming weeks of service. Today the planner fakes future days by moving another day's timetable                                                                                                           | Free, public, no key. ~200 MB unzipped; needs a nightly import (SQLite or Postgres)                                                   |
| Route paths     | The operator's own path: no guessing through the road network                                                                                                                                                                                                                                                        | Free                                                                                                                                  |
| Live ETAs       | Same data at the source, no third party. curlbus already returns 500 for some stops                                                                                                                                                                                                                                  | Free, needs registration and a whitelisted server IP                                                                                  |
| Bus GPS         | Stride is the only public archive of every SIRI ping. A nightly job storing per-segment travel times by hour and weekday makes history instant and months long                                                                                                                                                       | Free                                                                                                                                  |
| Trip planning   | 2+ transfers, any date, walking on real streets, alerts handled natively                                                                                                                                                                                                                                             | Self-hosted                                                                                                                           |
| Service changes | Start/end period, affected routes/stops/trips, cause, effect, Hebrew text. [ICD spec](https://www.gov.il/BlobFolder/generalpage/special_notices_to_developers/he/ICD_Service_Alerts_2_2.pdf); [bus-alerts.com](https://bus-alerts.com/) ([code](https://github.com/dvorakroth/bus-alerts)) shows it's usable         | Free. URL and key from MOT's [developer registration](https://www.gov.il/he/departments/general/special_notices_to_developers)        |
| Road closures   | Waze has the best Israeli coverage, but its [feed](https://www.waze.com/ccp) is only for public authorities and partners (Tel Aviv, Haifa are partners). HERE lists roadworks but is paid; TomTom has no Israel data                                                                                                 | Waze: free via a city partner                                                                                                         |
| Live traffic    | **TomTom has no Israel data**: empty flow tiles, `flowSegmentData` says "point too far" everywhere, 0 incidents for Tel Aviv (checked 2026-11-28; Istanbul works with the same key). HERE and Google cost money                                                                                                      | Free                                                                                                                                  |
| Trains          | No official public API; rail.co.il JSON works but changes without notice                                                                                                                                                                                                                                             | Free, fragile                                                                                                                         |
| Address search  | TomTom found the exact house in 4 of 5 test addresses where Nominatim missed 2 (~1 km off). TomTom guesses badly on landmarks ("עזריאלי" → a street in Zikhron Ya'akov), so only text with a house number goes to it (score ≥ 0.8). Reverse: TomTom first, Nominatim when TomTom has no street (`server/geocode.ts`) | TomTom: 20,000 geocodes + 20,000 reverse a month free, no card; server caps at 19,000 each, caches a day. Nominatim: free, low volume |
| Holidays        | Holidays change timetables and traffic: leave them out of "same weekday" history, or compare with other holidays                                                                                                                                                                                                     | Free                                                                                                                                  |
| Weather         | Rain slows buses; a correction factor once there's enough history                                                                                                                                                                                                                                                    | Free                                                                                                                                  |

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

```
 score = live arrival + 0.25 × busy-day spread + missed-transfer cost
       + Σ legs  P(disruption hits the leg) × extra minutes

   announced cancellation     P = 1    → option removed
   announced detour           P = 1    extra = learned from past detours of the line (default 10)
   planned closure on route   P = 0.7  extra = 10 until measured
   live off-route buses       P = share of the line's buses off-route now
```

### What it takes

```
 1 register with MOT ─► 2 server/alerts.ts ─► 3 API ─► 4 UI ─► 5 later
   (human step: forms,   poll every 2 min,     /plan and   alert outranks    closure provider,
    server IP; SIRI-SM   decode protobuf       /insights   the key fact;     off-route detection
    at the same time)    (gtfs-realtime-       attach      details dialog    in server/traffic.ts
                          bindings), index     alerts[];   shows the text;
                          by route/stop/period  Alert type  line + stop
                                               in shared/  screens too
```
