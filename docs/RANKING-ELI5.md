# How routes get picked, scored and sorted (ELI5)

Every number on the results screen, how the "מומלץ" (recommended) route is chosen, and the knobs you might want to change. Each section ends with **Knobs**: the judgment calls, and where they live. Technical version: [HOW-IT-WORKS.md](HOW-IT-WORKS.md) §2.3–2.9.

---

## The whole thing in 6 steps

```
 ① FIND           ② PAST            ③ REPLAY          ④ NOW            ⑤ SCORE         ⑥ SORT
 timetable:       GPS, same         "if I'd left      live ETAs +      arrival         lowest first,
 up to ~7 trips   weekday + hour,   now on each       today's          + risk          gets מומלץ
 (direct or       last few weeks    past day…"        traffic
 1 change)
 ┌────────┐      ┌────────┐       ┌────────┐       ┌────────┐       ┌────────┐      ┌────────┐
 │ A B C  │ ───► │ how    │ ────► │ arrive │ ────► │ arrive │ ────► │ one    │ ───► │ B ★    │
 │ D E F  │      │ long?  │       │ per day│       │ today? │       │ number │      │ A  C … │
 └────────┘      └────────┘       └────────┘       └────────┘       └────────┘      └────────┘
 server          server            server            server           server          browser
```

---

## 1. Finding candidates (`src/engine/planner.ts`)

```
   you                                                         destination
    ◉ ··· walk ≤700 m (bus) / ≤1.2 km (rail) ···  ···  same radii ··· ◎

  direct      ◉ ─► ●═════════ bus 55 ═════════● ─► ◎

  one change  ◉ ─► ●════ bus A ════●  walk ≤350 m  ●════ bus B ════● ─► ◎
                                    └─ need a 90 s cushion ─┘

  keep:  earliest arrivals · ≤2 trips per first line · drop >50 min after the best
         show 6 · plus the best train/light-rail if within 30 min of the fastest
```

The order at this point is **by timetable arrival**, which is why the recommended one used to not be first.

**Knobs:** 700 m / 1.2 km / 350 m, the 90 s cushion, "≤2 per first line", the 50 and 30 min cutoffs, 6 trips.

---

## 2. Looking at the past (`src/engine/insights.ts`)

_"On the last 4 Thursdays (or last 5 weekdays), around this hour, how did this line do between these two stops?"_

```
 ride times on past days (minutes), sorted:

   28  30  31 │32│ 33  34  35  38 │44│ 52
               ▲                   ▲
          p50 "usually"       p90 "busy day"
     half the days faster    only 1 day in 10 worse
```

| Name                    | Plain meaning                                               |
| ----------------------- | ----------------------------------------------------------- |
| **Usual ride** (p50)    | half the days faster, half slower                           |
| **Busy-day ride** (p90) | only 1 day in 10 was worse                                  |
| **Delay at boarding**   | how late the bus usually reaches your stop vs the timetable |
| **On-time rate**        | how often it came between 1.5 min early and 5 min late      |

**Knobs:** how many past days (4 same-weekday, or 5 recent), ±45 min around your time, the on-time range (−1.5 to +5).

---

## 3. Replaying past days

> You leave and walk to the stop. You get on the first bus of your line that really came after you got there. It takes as long as it really took that day. You walk to the next stop and catch the next bus the same way. You arrive.

```
 Thu 1   ─walk─► ··wait··► 🚌═══════► ─► 🚌═══► │ arrive 12:14
 Thu 2   ─walk─► ·····wait·····► 🚌═════════► ─► 🚌═══► │ arrive 12:22
 Thu 3   ─walk─► ··wait··► ✗ no bus came                  │ failure
 Thu 4   ─walk─► ··wait··► 🚌══════► ─► 🚌═══► │ arrive 12:12
                                                  ─────────────────────
                                usually  = middle arrival (median)
                                busy day = 9th worst of 10 (p90)
                                reliability = 3 of 4 days worked
                                transfer wait = average minutes at the change stop
```

_"On 1 of the last 4 days no bus came on time"_ comes from the ✗ row.

---

## 4. Will I make the change? (transfer success)

Pair every past "how late did bus A arrive" with every past "how late did bus B leave":

```
            bus B left … min late
             0    +2   +4
 bus A   0   ✓    ✓    ✓
 arrived +3  ✗    ✓    ✓        7 of 9 pairs work  →  78 % you make it
 … late  +6  ✗    ✗    ✓
```

It counts the lucky case too: when bus B is also late, that saves you.

---

## 5. Right now (live estimate, "לפי המצב עכשיו")

```
 now ─walk─► when does the live feed say the bus comes? ═══ usual ride × traffic ═══► next bus … ► arrive
                (no live data: timetable + usual lateness)

 traffic stretch:   line speed now ÷ usual speed at this hour
                    slower → longer ride, but only HALF the difference
                    (the line's overall speed is a rough guess for your part)
                    capped  ×0.8 ◄──────────► ×1.6
```

### The big green number on each card

**Minutes from now until you arrive**, walking and waiting included, not the ride length.

```
 live estimate? ──yes──► show it       "לפי המצב עכשיו"
      │ no
 replay "usually"? ──yes──► show it    "בדרך כלל"
      │ no
 timetable                             "לפי הלו״ז"
```

So a trip with a 33-min ride can show **55**: you also wait for a bus that leaves at 11:30.

**Knobs:** the half factor (0.5), the 0.8–1.6 cap.

---

## 6. The score: one number per trip

```math
\begin{aligned}
\text{score} &= \text{probable arrival} \\
&+ \tfrac14\,(\text{busy day} - \text{usual}) && \text{unpredictable?} \\
&+ P(\text{miss}) \times \text{wait for next B} && \text{cost of a miss}
\end{aligned}
```

```
 Trip A  ├──────────── arrive 12:12 ────────────┤├2┤          = 12:14
 Trip B  ├────────── arrive 12:08 ──────────┤├1┤               = 12:09  ★ wins
                                                 lower is better
```

- **Arrival:** live estimate, else "usually", else timetable. Measured beats the timetable: a trip timetabled at 15 min that usually takes 30 shouldn't win on paper.
- **Unpredictability:** usually 40, busy day 50 → $\tfrac14 \times 10 = 2.5$, so **+2.5 min**. Steady beats a gamble.
- **Missed change:** miss 30% of the time, next bus B 20 min later → $0.3 \times 20 = 6$, so **+6 min**. Next bus unknown → assume 12 min.

|                       | Trip A (bus 55) | Trip B (bus 116)   |
| --------------------- | --------------- | ------------------ |
| Probably arrive       | 12:12           | 12:08              |
| Usual 50, busy day 58 | +2 min          |                    |
| Usual 45, busy day 49 |                 | +1 min             |
| Change                | none            | none               |
| **Score**             | **12:14**       | **12:09** ← winner |

**Knobs (the big ones):**

- **¼ weight** on unpredictability: higher = prefer steady trips more. `src/engine/insights.ts` → `riskScore`, the `0.25`.
- **12 min fallback** wait when the next bus is unknown. Same function.
- Changes are treated as independent (two at 80% each = 64%).
- None of these weights have been tested against real outcomes. They're educated guesses.

---

## 7. Sorting and the badge (`src/lib/itinerary.ts`)

```
 numbers arriving …          all numbers in              shown
 ┌──────────────┐            ┌──────────────┐            ┌──────────────────┐
 │ planner order│  re-sort   │ by score     │  pin own   │ ★ my route (pin) │
 │ (no jumping) │ ── once ─► │ failed → end │ ─ route ─► │ B  מומלץ          │
 └──────────────┘            └──────────────┘            │ A                │
                                                         │ C  (failed)      │
                                                         └──────────────────┘
```

- **`recommend`:** lowest score gets "מומלץ", once at least two trips have numbers.
- **`rankItineraries`:** same score order, so the badge is always on the top card.
- **Your own route ("המסלול שלי")** stays pinned above the list (`src/pages/plan/PlanPage.tsx`).

**Decisions you might revisit:** sort your own route with the others? Keep failed trips in timetable position? On a slow connection the list reshuffles visibly when the last numbers arrive; the alternative is a loading state until all are in.

---

## 8. The text under the badge (why it's recommended)

Winner vs **runner-up** (2nd-lowest score), up to two reasons, strongest first:

| Shown                                                                   | When                                                                            |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| "מגיע X דק׳ מאוחר יותר, אבל …" (arrives X min later, but …)             | winner arrives later but won on risk. Always first, so the badge never hides it |
| "מגיע X דק׳ מוקדם יותר" (arrives X min earlier)                         | winner arrives ≥1 min earlier                                                   |
| "ב־… מפספסים את ההחלפה ב־X%" (on the other trip you miss the change X%) | runner-up's change fails ≥10%, and ≥10 points more often than the winner's      |
| "פחות עיכובים בימים עמוסים" (fewer delays on busy days)                 | winner's busy-day extra is ≥1 min smaller                                       |
| "בלי החלפה" (no change)                                                 | winner is direct, runner-up has a change                                        |
| "החלפה קצרה יותר" (shorter change)                                      | winner waits ≥3 min less at the change                                          |
| "הכי מוקדם כשסופרים עיכובים" (earliest once delays are counted)         | none of the above                                                               |
| "כמעט תיקו עם …" (close call with …)                                    | scores < 2 min apart                                                            |

**Knobs:** 1 min, 10%, 3 min, 2 min.

---

## 9. The one warning line on each card (`keyFact`)

First match wins:

```
 🔴 1 line in heavy traffic now        speed < 60 % of usual
 🔴 2 a bus didn't come on some days   reliability < 80 %, ≥ 3 days of data
 🟠 3 line moving slowly now           speed < 85 % of usual
 🟠 4 long wait at the change          > 10 min
 🟠 5 first bus usually late           on time < 40 % and usually ≥ 3 min late
    6 otherwise                        when the next bus arrives (live)
```

This line is **only a warning**: it doesn't change the score or the order. "No bus came on 1 of 4 days" reaches the score only indirectly, through the busy-day time.

**Knobs:** 60% / 85%, 80% reliability, 10 min, 40% on-time.

---

## Open questions to decide

1. **Should reliability affect the score directly?** e.g. add `(1 − reliability) × some penalty`.
2. **Is ¼ the right weight for unpredictability?** It's a guess.
3. **Pin "my route" on top, or sort it with the others?**
4. **Sort immediately, or wait for all the numbers?** (§7)
5. **Big number = ride length instead of "minutes from now"?** Today a trip that leaves later looks slower even when its ride is shorter.
