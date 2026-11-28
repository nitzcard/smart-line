# How routes get picked, scored and sorted (ELI5)

A plain-language walk through every number on the results screen, how the "מומלץ" (recommended) route is chosen, and the knobs you might want to change. Each section ends with **Knobs**: the values that are judgment calls, and where they live in the code.

The technical version is in [HOW-IT-WORKS.md](HOW-IT-WORKS.md), sections 2.3–2.9.

---

## The whole thing in 6 steps

1. **Find candidates.** The server looks at the timetable and finds up to ~7 trips: direct lines, plus trips with one change.
2. **Look at the past.** For each trip it checks GPS records from the same weekday and hour over the last few weeks: how long the ride really took and how late the buses were.
3. **Replay.** It pretends you left at this time on each of those past days and works out when you would have arrived.
4. **Look at right now.** It checks live bus arrival times and current traffic speed to estimate when you'd arrive _today_.
5. **Score.** Each trip gets one number: _when you'd probably arrive, plus a penalty for risk_. Lower is better.
6. **Sort.** Lowest score goes first and gets the "מומלץ" badge. The rest follow in score order.

---

## 1. Finding candidates (server, `server/plan.ts`)

Think of it as a travel agent with a timetable:

- Find stops you can walk to (bus ≤700 m, rail ≤1.2 km) at both ends.
- **Direct:** a bus that stops near you, and later stops near the destination.
- **One change:** bus A to a stop, walk ≤350 m to bus B. You need a **90-second** cushion to make the change.
- Keep the earliest arrivals. No more than 2 trips that start with the same line. Drop anything that arrives more than 50 min after the best one. Keep 6, plus the best train or light-rail trip if it's within 30 min of the fastest.

At this point the order is **by timetable arrival**. That was the order the cards used to appear in, and why the recommended one wasn't always first.

**Knobs:** walking distances (700 m / 1.2 km / 350 m), the 90 s change cushion, "max 2 per first line", the 50 min and 30 min cutoffs, how many trips to show (6).

---

## 2. Looking at the past (`server/insights.ts`, history)

For each bus in the trip: _"On the last 4 Thursdays (or the last 5 weekdays), around this hour, how did this line actually do between these two stops?"_

From the GPS records we get:

| Name                         | Plain meaning                                                           |
| ---------------------------- | ----------------------------------------------------------------------- |
| **Usual ride time** (p50)    | Half the days it was faster than this, half slower.                     |
| **Busy-day ride time** (p90) | Only 1 day in 10 was worse than this.                                   |
| **Delay at boarding**        | How late the bus usually reaches your stop compared with the timetable. |
| **On-time rate**             | How often it arrived between 1.5 min early and 5 min late.              |

**Knobs:** how many past days (4 same-weekday, or 5 recent), the ±45 min window around your time, the "on time" range (−1.5 to +5 min).

---

## 3. Replaying past days

For each past day, play the trip out like a story:

> You leave home and walk to the stop. The first bus of your line that really came after you got there, you get on. It takes as long as it really took that day. You walk to the next stop, and catch the next bus the same way. You arrive.

That gives one arrival time per past day. From those:

- **"Usually" (בדרך כלל)** = the middle one (median).
- **"On a busy day" (ביום עמוס)** = the 9th worst out of 10 (90th percentile).
- **Reliability** = on how many days the story worked at all. If no bus came that day, it counts as a failure. _"On 1 of the last 4 days no bus came on time"_ in your screenshot comes from here.
- **Transfer wait** = average minutes spent standing at the change stop.

---

## 4. Will I make the change? (transfer success)

For trips with a change: take every past "how late did bus A arrive" and pair it with every past "how late did bus B leave". Count the pairs where you'd make it, i.e. bus A arrived, you walked across, and bus B hadn't left yet.

> 100 pairs, 80 of them work → **80% chance** you make the change.

It counts the lucky case too: when bus B is also late, that saves you.

---

## 5. Right now (live estimate, "לפי המצב עכשיו")

> Walk to the stop. When does the live feed say your bus will actually come? (No live data: use timetable + its usual lateness.) The ride takes the usual time, stretched or shrunk by today's traffic. Then the next bus, the same way.

Traffic adjustment: compare the line's speed right now with its usual speed at this hour. Slower than usual → longer ride, but we only apply **half** the difference, because the line's overall speed is only a rough guess for your part of it. The stretch is capped between ×0.8 and ×1.6.

### The big green number on each card

That's **minutes from now until you arrive**, not the ride length. It includes walking and waiting for the bus. In order:

1. Live estimate, if there is one (shown as "לפי המצב עכשיו").
2. Otherwise the replay's "usually" (shown as "בדרך כלל").
3. Otherwise the timetable (shown as "לפי הלו״ז").

That's why a trip with a 33-min ride can show **55**: you also wait for a bus that leaves at 11:30.

**Knobs:** the "half the difference" factor (0.5), the 0.8–1.6 cap.

---

## 6. The score: one number per trip

```
score = when you'd probably arrive
      + ¼ × (busy-day minutes − usual minutes)          ← "how unpredictable is it?"
      + chance of missing the change × wait for the next bus B   ← "what does a missed change cost?"
```

**Lower is better.** In plain words:

- **Start with the arrival time.** The live estimate if we have one, else "usually", else the timetable. (Measured beats the timetable: a trip timetabled at 15 min that usually takes 30 shouldn't win on paper.)
- **Add an unpredictability penalty.** If it usually takes 40 min but 50 on a bad day, add ¼ × 10 = **2.5 min**. A steady trip beats a gamble.
- **Add a missed-change penalty.** If you miss the change 30% of the time and the next bus B comes 20 min later, add 0.3 × 20 = **6 min**. If we don't know when the next bus comes, we assume 12 min.

### Example

|                       | Trip A (bus 55) | Trip B (bus 116)   |
| --------------------- | --------------- | ------------------ |
| Probably arrive       | 12:12           | 12:08              |
| Usual 50, busy day 58 | +2 min          |                    |
| Usual 45, busy day 49 |                 | +1 min             |
| Change                | none            | none               |
| **Score**             | **12:14**       | **12:09** ← winner |

**Knobs (the big ones):**

- **¼ weight on unpredictability.** Higher = prefer steady trips more, even if a bit slower. `server/insights.ts` → `riskScore`, the `0.25`.
- **12 min fallback wait** when the next bus is unknown. Same function.
- Changes are treated as independent (two changes at 80% each = 64%).
- None of these weights have been tested against real outcomes yet. They're educated guesses.

---

## 7. Sorting and the badge (client)

- **`recommend`** (`src/lib/itinerary.ts`): the lowest score gets "מומלץ". It waits until at least two trips have their numbers.
- **`rankItineraries`** (same file): sorts the cards by the same score, so the badge is always on the top card.
  - While numbers are still arriving, the list keeps the planner's order, so cards don't jump around. Once every trip has its numbers, it re-sorts once.
  - A trip whose numbers failed to load goes to the bottom.
  - **Your own route ("המסלול שלי") stays pinned on top**, above the sorted list (`src/views/PlanView.tsx`).

**Decisions you might revisit:**

- Should your own route be sorted in with the others instead of pinned?
- Should trips whose numbers failed go last, or keep their timetable position?
- Sorting happens once, when the last trip's numbers arrive. On a slow connection the list visibly reshuffles then. The alternative is to show a loading state until every number is in.

---

## 8. The text under the badge (why it's recommended)

Compares the winner with the **runner-up** (2nd-lowest score) and says up to two reasons, strongest first:

| Shown                                                                               | When                                                                                                |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| "מגיע X דק׳ מוקדם יותר" (arrives X min earlier)                                     | Winner arrives ≥1 min earlier.                                                                      |
| "ב־… מפספסים את ההחלפה ב־X%" (on the other trip you miss the change X% of the time) | The runner-up's change fails ≥10% of the time, and at least 10 points more often than the winner's. |
| "פחות עיכובים בימים עמוסים" (fewer delays on busy days)                             | Winner's busy-day extra is ≥1 min smaller.                                                          |
| "בלי החלפה" (no change)                                                             | Winner is direct, runner-up has a change.                                                           |
| "החלפה קצרה יותר" (shorter change)                                                  | Winner waits ≥3 min less at the change.                                                             |
| "הכי מוקדם כשסופרים עיכובים" (earliest once delays are counted)                     | None of the above applied.                                                                          |
| "מגיע X דק׳ מאוחר יותר, אבל …" (arrives X min later, but …)                         | Winner actually arrives later but won on risk. Always shown first, so the badge never hides that.   |
| "כמעט תיקו עם …" (close call with …)                                                | Scores are less than 2 min apart.                                                                   |

**Knobs:** the thresholds (1 min, 10%, 3 min, 2 min "close call").

---

## 9. The one warning line on each card (`keyFact`)

At most one line, the most important problem first:

1. 🔴 A line is stuck in heavy traffic right now (moving under 60% of its usual speed).
2. 🔴 A bus didn't come on time on some recent days (reliability below 80%, with at least 3 days of data).
3. 🟠 A line is moving slowly right now (under 85% of its usual speed).
4. 🟠 Long wait at the change (over 10 min).
5. 🟠 The first bus is usually late (on time less than 40% of the time, and usually ≥3 min late).
6. Otherwise: when the next bus arrives (live).

**Note:** this line is only a warning. It does **not** change the score or the sorting. In your screenshot both top trips show "on 1 of the last 4 days no bus came on time". That count only reaches the score indirectly, through the busy-day time.

**Knobs:** the 60% / 85% speed limits, 80% reliability, 10 min wait, 40% on-time.

---

## Open questions to decide

1. **Should reliability affect the score directly?** Right now "no bus came on 1 of 4 days" only shows as a warning. One option: add `(1 − reliability) × some penalty`.
2. **Is ¼ the right weight for unpredictability?** It's a guess.
3. **Pin "my route" on top, or sort it with the others?**
4. **Sort immediately, or wait for all the numbers?** (see section 7)
5. **Should the big number be ride length instead of "minutes from now"?** Right now a trip that leaves later looks slower even when the ride itself is shorter.
