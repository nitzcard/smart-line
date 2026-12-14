import { describe, expect, it } from 'vite-plus/test'
import { MESSAGES } from '../i18n/messages'
import type { Insights, Itinerary, LegHistory, Plan } from '../types'
import {
  fmtDay,
  fmtTime,
  israelDate,
  israelWall,
  israelWallAhead,
  israelWallToIso,
  minsUntil,
  parseAt,
  pct,
} from './format'
import { keyFact, liveArrival, rankItineraries, recommend, tripBreakdown } from './itinerary'
import { DEFAULT_WEIGHTS } from '../../shared/ranking'
import { itinLabel, lineName } from './labels'
import { matchLive, matchStopLive } from './timetable'

const leg = (mode: 'bus' | 'train' | 'lrt', short: string) => ({
  route: {
    mode,
    short_name: short,
    line_ref: 1,
    operator_ref: 1,
    long_name: '',
    headsign: '',
    agency: '',
    route_type: 3,
  },
  gtfs_ride_id: 1,
  ride_start: '2026-11-26T07:50:00Z',
  board: { stop_id: 1, code: 1, name: 'A', lat: 32, lon: 34.7, seq: 1, dist: 0, time: '2026-11-26T08:05:00Z' },
  alight: { stop_id: 2, code: 2, name: 'B', lat: 32.1, lon: 34.8, seq: 9, dist: 5000, time: '2026-11-26T08:25:00Z' },
  board_offset_sec: 900,
  alight_offset_sec: 2100,
  scheduled_min: 20,
})

const noHistory: LegHistory = { days: 0, samples: 0, duration: null, delay: null, lineSpeed: null, scheduledSec: 1200 }

const itin = (id: string, arrive: string, legs = [leg('bus', '5')]): Itinerary => ({
  id,
  legs,
  walks: [120, 60],
  walkMeters: [150, 80],
  leave: '2026-11-26T08:00:00Z',
  arrive,
  durationMin: 30,
  transfers: legs.length - 1,
})

const insights = (id: string, score: number, extra: Partial<Insights> = {}): Insights => ({
  id,
  basis: 'weekday',
  score,
  facts: {
    arrive: new Date(score).toISOString(),
    source: 'timetable',
    badDayExtraMin: null,
    transfers: [],
    walkMin: 0,
  },
  legs: [{ line: '5', mode: 'bus', gps: true, history: noHistory, live: null }],
  replay: [],
  summary: {
    typicalMin: null,
    badDayMin: null,
    bestMin: null,
    daysWithData: 0,
    reliability: null,
    transfer: null,
    transferWaitMin: null,
  },
  liveEstimate: null,
  ...extra,
})

describe('format', () => {
  it('formats times in Israel time for both languages', () => {
    expect(fmtTime('2026-11-26T06:05:00Z', 'he')).toBe('08:05')
    expect(fmtTime('2026-11-26T06:05:00Z', 'en')).toBe('08:05')
    expect(fmtTime(null, 'en')).toBe('—')
  })
  it('formats days per language', () => {
    expect(fmtDay('2026-11-26', 'en')).toMatch(/Thu/)
    expect(fmtDay('2026-11-26', 'he')).toMatch(/ה׳|יום ה/)
  })
  it('computes minutes and percentages', () => {
    expect(minsUntil('2026-11-26T08:10:00Z', Date.parse('2026-11-26T08:00:00Z'))).toBe(10)
    expect(pct(0.834)).toBe('83%')
    expect(pct(null)).toBe('—')
  })
  it('reads and writes departure times in Israel time, whatever the device timezone', () => {
    // Winter (UTC+2) and summer (UTC+3)
    expect(israelWall(Date.parse('2026-11-26T06:05:00Z'))).toBe('2026-11-26T08:05')
    expect(israelWallToIso('2026-11-26T08:05')).toBe('2026-11-26T06:05:00.000Z')
    expect(israelWallToIso('2026-07-01T08:05')).toBe('2026-07-01T05:05:00.000Z')
    // 23:30 UTC is already the next day in Israel
    expect(israelDate(0, Date.parse('2026-11-25T23:30:00Z'))).toBe('2026-11-26')
    expect(israelDate(1, Date.parse('2026-11-25T23:30:00Z'))).toBe('2026-11-27')
    expect(israelWallAhead(30, Date.parse('2026-11-26T06:02:00Z'))).toBe('2026-11-26T08:35')
  })
})

describe('parseAt', () => {
  const now = Date.parse('2026-11-26T10:00:00Z') // 12:00 in Israel
  it('keeps full ISO instants and reads zoneless times as Israel wall time', () => {
    expect(parseAt('2026-12-02T06:00:00.000Z', now)).toBe('2026-12-02T06:00:00.000Z')
    expect(parseAt('2026-12-02T08:00+02:00', now)).toBe('2026-12-02T08:00+02:00')
    expect(parseAt('2026-12-02T08:00', now)).toBe('2026-12-02T06:00:00.000Z')
    expect(parseAt('2027-07-01T08:00:30', now)).toBe('2027-07-01T05:00:00.000Z')
  })
  it('treats missing or unreadable values as now', () => {
    expect(parseAt(undefined, now)).toBeUndefined()
    expect(parseAt('', now)).toBeUndefined()
    expect(parseAt('tomorrow', now)).toBeUndefined()
    expect(parseAt('2026-13-45T99:99Z', now)).toBeUndefined()
  })
  it('turns a date before today into now, but keeps an earlier time today', () => {
    expect(parseAt('2026-11-25T08:00', now)).toBeUndefined()
    // 23:30 on the 25th in Israel is still yesterday
    expect(parseAt('2026-11-25T21:30:00Z', now)).toBeUndefined()
    expect(parseAt('2026-11-26T08:00', now)).toBe('2026-11-26T06:00:00.000Z')
    // 00:30 on the 26th in Israel is today, though still the 25th in UTC
    expect(parseAt('2026-11-25T22:30:00Z', now)).toBe('2026-11-25T22:30:00Z')
  })
})

describe('labels', () => {
  it('names lines per language and joins legs', () => {
    expect(lineName(MESSAGES.en, 'bus', '172')).toBe('Bus 172')
    expect(lineName(MESSAGES.en, 'train', 'רכבת')).toBe('Train')
    expect(lineName(MESSAGES.he, 'lrt', 'R')).toBe('רכבת קלה R')
    const it2 = itin('x', '2026-11-26T08:30:00Z', [leg('bus', '5'), leg('lrt', 'R')])
    expect(itinLabel(MESSAGES.en, it2)).toBe('Bus 5 then Light rail R')
    expect(itinLabel(MESSAGES.he, it2)).toBe('אוטובוס 5 ואז רכבת קלה R')
  })
})

describe('recommend', () => {
  const plan: Plan = {
    t0: '2026-11-26T08:00:00Z',
    itineraries: [itin('a', '2026-11-26T08:30:00Z'), itin('b', '2026-11-26T08:32:00Z')],
  }
  it('waits until at least two options have insights', () => {
    expect(recommend(plan, { a: insights('a', 10) })).toBeNull()
  })
  it('picks the lowest server risk score', () => {
    expect(recommend(plan, { a: insights('a', 20), b: insights('b', 10) })?.id).toBe('b')
  })
  it('ignores options whose insights failed', () => {
    const three = { ...plan, itineraries: [...plan.itineraries, itin('c', '2026-11-26T08:40:00Z')] }
    expect(recommend(three, { a: null, b: insights('b', 9), c: insights('c', 5) })?.id).toBe('c')
  })
  it('explains the win against the runner-up', () => {
    const summary = (typicalMin: number, badDayMin: number) => ({ ...insights('x', 0).summary, typicalMin, badDayMin })
    const r = recommend(plan, {
      a: insights('a', 1, { summary: summary(30, 33) }),
      b: insights('b', 2, { summary: summary(30, 45) }),
    })
    expect(r?.why).toEqual([
      { kind: 'earlier', min: 2, live: false },
      { kind: 'steadier', extra: 3, otherExtra: 15 },
      // scores 1 ms apart
      { kind: 'close', other: plan.itineraries[1] },
    ])
  })
  it('names a missing transfer, and falls back to the overall score', () => {
    const two = {
      ...plan,
      itineraries: [
        itin('a', '2026-11-26T08:32:00Z'),
        itin('b', '2026-11-26T08:30:00Z', [leg('bus', '5'), leg('bus', '7')]),
      ],
    }
    const far = 10 * 60_000
    expect(recommend(two, { a: insights('a', 1), b: insights('b', far) })?.why).toEqual([
      { kind: 'later', min: 2 },
      { kind: 'noTransfer' },
    ])
    const same = { ...plan, itineraries: [itin('a', '2026-11-26T08:30:00Z'), itin('b', '2026-11-26T08:30:00Z')] }
    expect(recommend(same, { a: insights('a', 1), b: insights('b', far) })?.why).toEqual([{ kind: 'overall' }])
  })
  it('admits a later arrival and names the often-missed transfer that cost the runner-up', () => {
    const two = {
      ...plan,
      itineraries: [
        itin('a', '2026-11-26T08:34:00Z'),
        itin('b', '2026-11-26T08:30:00Z', [leg('bus', '205'), leg('lrt', 'R3')]),
      ],
    }
    const missy = { ...insights('x', 0).summary, transfer: { successRate: 0.65, pairs: 16 } }
    const r = recommend(two, { a: insights('a', 1), b: insights('b', 10 * 60_000, { summary: missy }) })
    expect(r?.why).toEqual([
      { kind: 'later', min: 4 },
      { kind: 'missRisk', pct: 35, other: two.itineraries[1] },
      { kind: 'noTransfer' },
    ])
  })
})

describe('recommend: a more direct trip', () => {
  // Like 55 vs 116 from Kiryat Ono: 55 leaves 9 min sooner and gets there 4 min sooner.
  const at = (hm: string) => `2026-11-26T${hm}:00Z`
  const ride = (short: string, stops: number, km: number) => {
    const l = leg('bus', short)
    return { ...l, alight: { ...l.alight, seq: 1 + stops, dist: km * 1000 } }
  }
  const trip = (id: string, leave: string, arrive: string, stops = 20, km = 12) => ({
    ...itin(id, at(arrive), [ride(id, stops, km)]),
    leave: at(leave),
  })
  const byArrival = (its: Itinerary[]) =>
    Object.fromEntries(its.map((x) => [x.id, insights(x.id, Date.parse(x.arrive))]))

  it('wins over one arriving a few minutes sooner after a longer time away', () => {
    const its = [trip('55', '08:07', '08:56'), trip('116', '08:16', '09:00')]
    const r = recommend({ t0: at('08:00'), itineraries: its }, byArrival(its))
    expect(r?.id).toBe('116')
    expect(r?.why).toEqual([
      { kind: 'later', min: 4 },
      { kind: 'direct', leaveLater: 9 },
      { kind: 'close', other: its[0] },
    ])
    expect(rankItineraries(its, byArrival(its))[0]!.id).toBe('116')
  })
  it('counts far more stops or distance against a route', () => {
    // Same time away, 2 min sooner, but 15 more stops and 6 km more of winding.
    const its = [trip('long', '08:10', '08:58', 35, 18), trip('direct', '08:12', '09:00', 20, 12)]
    expect(recommend({ t0: at('08:00'), itineraries: its }, byArrival(its))?.id).toBe('direct')
    // A few more stops and a little more distance don't count.
    const near = [trip('long', '08:10', '08:58', 23, 13), trip('direct', '08:12', '09:00', 20, 12)]
    expect(recommend({ t0: at('08:00'), itineraries: near }, byArrival(near))?.id).toBe('long')
  })
  it('never gives up more than 5 min of earlier arrival', () => {
    const its = [trip('early', '08:00', '08:50', 40, 25), trip('direct', '08:20', '08:57', 20, 12)]
    expect(recommend({ t0: at('08:00'), itineraries: its }, byArrival(its))?.id).toBe('early')
  })
})

describe('rankItineraries', () => {
  const its = [itin('a', '2026-11-26T08:30:00Z'), itin('b', '2026-11-26T08:32:00Z'), itin('c', '2026-11-26T08:40:00Z')]
  const ids = (xs: Itinerary[]) => xs.map((x) => x.id)
  it('puts the lowest score (the recommended one) first', () => {
    const ins = { a: insights('a', 30), b: insights('b', 10), c: insights('c', 20) }
    expect(ids(rankItineraries(its, ins))).toEqual(['b', 'c', 'a'])
    expect(rankItineraries(its, ins)[0]!.id).toBe(recommend({ t0: '2026-11-26T08:00:00Z', itineraries: its }, ins)?.id)
  })
  it('keeps the given order while insights are loading', () => {
    expect(ids(rankItineraries(its, { a: insights('a', 30), b: insights('b', 10) }))).toEqual(['a', 'b', 'c'])
  })
  it('puts failed insights last', () => {
    expect(ids(rankItineraries(its, { a: null, b: insights('b', 10), c: insights('c', 5) }))).toEqual(['c', 'b', 'a'])
  })
})

describe('keyFact', () => {
  const live = (congestion: 'heavy' | 'moderate' | 'normal') => ({
    etas: [{ lat: 32, lon: 34.7, eta: new Date(Date.now() + 4 * 60_000).toISOString(), vehicle_ref: '1' }],
    activeVehicles: 2,
    liveSpeed: 9,
    usualSpeed: 18,
    speedRatio: 0.5,
    congestion,
  })
  it('says one thing: a problem first', () => {
    const fact = keyFact(MESSAGES.en, {
      ...insights('a', 0),
      summary: {
        typicalMin: 30,
        badDayMin: 40,
        bestMin: 28,
        daysWithData: 4,
        reliability: 0.5,
        transfer: null,
        transferWaitMin: 14,
      },
    })
    expect(fact).toEqual({ tone: 'bad', text: 'On 2 of the last 4 days no bus came in time' })
    const jam = keyFact(MESSAGES.en, {
      ...insights('a', 0),
      legs: [{ line: '5', mode: 'bus', gps: true, history: noHistory, live: live('heavy') }],
    })
    expect(jam).toEqual({ tone: 'bad', text: 'Bus 5 is stuck in traffic now' })
  })
  it('flags long transfer waits', () => {
    const wait = { ...insights('a', 0).summary, transferWaitMin: 14 }
    expect(keyFact(MESSAGES.en, { ...insights('a', 0), summary: wait })?.text).toBe('Long transfer wait, about 14 min')
  })
  it('always says when the first line reaches the stop, live, beside any problem', () => {
    const legs = [{ line: '5', mode: 'bus' as const, gps: true, history: noHistory, live: live('heavy') }]
    expect(liveArrival(MESSAGES.he, { ...insights('a', 0), legs })).toEqual({
      tone: 'live',
      text: 'אוטובוס 5 מגיע לתחנה בעוד 4 דק׳',
    })
    expect(keyFact(MESSAGES.en, { ...insights('a', 0), legs })?.text).toBe('Bus 5 is stuck in traffic now')
    expect(liveArrival(MESSAGES.en, insights('a', 0))).toBeNull()
  })
  it('drops "usually late" once the live arrival is known', () => {
    const history = { ...noHistory, delay: { p50: 600, p90: 900, onTimeRate: 0.2, earlyRate: 0 } }
    const late = [{ line: '5', mode: 'bus' as const, gps: true, history, live: null }]
    expect(keyFact(MESSAGES.en, { ...insights('a', 0), legs: late })?.text).toBe('Bus 5 usually runs about 10 min late')
    const known = [{ ...late[0]!, live: live('normal') }]
    expect(keyFact(MESSAGES.en, { ...insights('a', 0), legs: known })).toBeNull()
  })
  it('says nothing when there is nothing worth saying', () => {
    expect(keyFact(MESSAGES.en, insights('a', 0))).toBeNull()
    expect(keyFact(MESSAGES.en, null)).toBeNull()
  })
})

describe('frequent destinations', () => {
  it('counts repeat trips to the same place and ranks by count, then recency', async () => {
    const { addDestination, byFrequency } = await import('./history')
    let list = addDestination([], { lat: 32.0853, lon: 34.7818, label: 'Dizengoff' }, 1)
    list = addDestination(list, { lat: 31.7683, lon: 35.2137, label: 'Jerusalem' }, 2)
    list = addDestination(list, { lat: 32.08531, lon: 34.78182, label: 'Dizengoff Center' }, 3)
    const ranked = list.toSorted(byFrequency)
    expect(ranked.map((d) => [d.label, d.count])).toEqual([
      ['Dizengoff Center', 2],
      ['Jerusalem', 1],
    ])
  })
})

describe('frequent lines', () => {
  it("keeps no ride id, so a line reopened later shows the ride of that moment, not an old one's times", async () => {
    const { addLine } = await import('./history')
    const list = addLine([], { ref: 10, op: 3, mode: 'bus', name: '5', to: 'A', ride: -123456, stop: 21005 }, 1)
    expect(list[0]?.line).toEqual({ ref: 10, op: 3, mode: 'bus', name: '5', to: 'A' })
  })

  it('counts a line once per direction, whatever stop it was opened from', async () => {
    const { addLine, byFrequency } = await import('./history')
    const l5 = { ref: 10, op: 3, mode: 'bus' as const, name: '5', to: 'A' }
    let list = addLine([], { ...l5, stop: 21005 }, 1)
    list = addLine(list, { ...l5, ref: 11, to: 'B' }, 2)
    list = addLine(list, l5, 3)
    const ranked = list.toSorted(byFrequency)
    expect(ranked.map((f) => [f.line.to, f.count])).toEqual([
      ['A', 2],
      ['B', 1],
    ])
    expect(ranked[0]?.line).not.toHaveProperty('stop')
  })
})

describe('measured trip time', () => {
  it('prefers the live estimate, then the usual time, and the timetable only without data', async () => {
    const { measuredTrip, trafficLegs } = await import('./itinerary')
    const it1 = itin('a', '2026-11-26T08:30:00Z')
    const base = insights('a', 0)
    expect(measuredTrip(it1, undefined)).toMatchObject({ min: null, source: 'loading' })
    expect(measuredTrip(it1, null)).toMatchObject({ min: 30, source: 'timetable' })
    // leaves 08:00 (see itin), usually 42 min door to door
    expect(measuredTrip(it1, { ...base, summary: { ...base.summary, typicalMin: 41.6 } })).toEqual({
      min: 42,
      source: 'usual',
      arrive: '2026-11-26T08:42:00.000Z',
    })
    expect(
      measuredTrip(it1, { ...base, liveEstimate: { arrive: '2026-11-26T08:37:00Z', parts: [], totalMin: 37 } }),
    ).toEqual({
      min: 37,
      source: 'live',
      arrive: '2026-11-26T08:37:00Z',
    })
    const live = {
      etas: [],
      activeVehicles: 2,
      liveSpeed: 9,
      usualSpeed: 18,
      speedRatio: 0.5,
      congestion: 'heavy' as const,
    }
    const parts = trafficLegs(it1, { ...base, legs: [{ line: '5', mode: 'bus', gps: true, history: noHistory, live }] })
    expect(parts.map((p) => [p.kind, p.level])).toEqual([
      ['walk', 'unknown'],
      ['ride', 'heavy'],
      ['walk', 'unknown'],
    ])
  })
})

describe('ride minutes', () => {
  it('shows only measured ride times: live, else the usual measured ride, never the timetable', async () => {
    const { trafficLegs } = await import('./itinerary')
    const it1 = itin('a', '2026-11-26T08:30:00Z')
    const base = insights('a', 0)
    const ride = (ins: Parameters<typeof trafficLegs>[1]) => trafficLegs(it1, ins).find((p) => p.kind === 'ride')!
    const leg1 = (duration: typeof noHistory.duration) => ({
      line: '5',
      mode: 'bus' as const,
      gps: true,
      history: { ...noHistory, duration },
      live: null,
    })
    const d = { p10: 600, p50: 840, p90: 1200, min: 540, max: 1500 }
    // Nothing measured: no minutes, the bar keeps the timetable's share only for proportion.
    expect(ride(null)).toMatchObject({ min: null, span: it1.legs[0]!.scheduled_min })
    expect(ride({ ...base, legs: [leg1(null)] }).min).toBeNull()
    // Measured on past days: their median (840 s = 14 min).
    expect(ride({ ...base, legs: [leg1(d)] }).min).toBe(14)
    // Live, on measured rides: the usual ride × congestion.
    const part = { board: '2026-11-26T08:05:00Z', source: 'live' as const, rideMin: 18, factor: 1.3 }
    const liveEst = (measured: boolean) => ({
      arrive: '2026-11-26T08:40:00Z',
      parts: [{ ...part, measured }],
      totalMin: 40,
    })
    expect(ride({ ...base, legs: [leg1(d)], liveEstimate: liveEst(true) }).min).toBe(18)
    // A live estimate that fell back on the timetable for the ride is not shown as a real ride time.
    expect(ride({ ...base, legs: [leg1(null)], liveEstimate: liveEst(false) }).min).toBeNull()
  })
})

describe('trip parts', () => {
  it('gives each change its own walk on a route of three lines', async () => {
    const { trafficLegs } = await import('./itinerary')
    const it3 = { ...itin('my-3', '2026-11-26T09:30:00Z', [leg('bus', '1'), leg('bus', '2'), leg('bus', '3')]) }
    it3.walks = [120, 300, 0, 60] // to the first stop, two changes, from the last stop
    expect(trafficLegs(it3, null).map((p) => (p.kind === 'walk' ? `walk ${p.min}` : p.route!.short_name))).toEqual([
      'walk 2',
      '1',
      'walk 5',
      '2',
      '3',
      'walk 1',
    ])
  })
})

describe('matchLive', () => {
  const t = (hhmm: string) => `2026-11-26T${hhmm}:00Z`

  it('pairs a late bus with the departure it is running for', () => {
    const m = matchLive([t('07:10'), t('07:30'), t('07:50')], [t('07:34')])
    expect([...m]).toEqual([[t('07:30'), t('07:34')]])
  })

  it('uses each departure once, in order', () => {
    const m = matchLive([t('07:10'), t('07:30')], [t('07:12'), t('07:18')])
    expect([...m]).toEqual([
      [t('07:10'), t('07:12')],
      [t('07:30'), t('07:18')],
    ])
  })

  it('drops an estimate that is far from every departure', () => {
    expect(matchLive([t('07:10')], [t('09:00')]).size).toBe(0)
  })
})

describe('trip time breakdown', () => {
  const kinds = (b: ReturnType<typeof tripBreakdown>) => b.parts.map((p) => [p.kind, p.min])

  it('adds walking, waiting and riding up to the door-to-door time by the timetable', () => {
    // leave 08:00, walk 2 min, the bus 08:05 → 08:25, arrive 08:26
    const b = tripBreakdown(itin('a', '2026-11-26T08:26:00Z'), null)
    expect(kinds(b)).toEqual([
      ['walk', 2],
      ['wait', 3],
      ['ride', 20],
      ['walk', 1],
    ])
    expect(b.total).toBe(26)
  })

  it('live: starts when you leave home for the real ETA, not now', () => {
    const live = {
      arrive: '2026-11-26T08:30:00Z',
      parts: [{ board: '2026-11-26T08:07:00Z', source: 'live' as const, rideMin: 22, measured: true, factor: 1 }],
      totalMin: 25,
    }
    const b = tripBreakdown(itin('a', '2026-11-26T08:26:00Z'), { ...insights('a', 0), liveEstimate: live })
    expect(kinds(b)).toEqual([
      ['walk', 2],
      ['ride', 22],
      ['walk', 1],
    ])
    expect(b.total).toBe(25)
  })
})

describe('ranking weights', () => {
  const at = (hhmm: string) => `2026-11-26T${hhmm}:00.000Z`
  const two = [itin('change', at('08:30'), [leg('bus', '1'), leg('bus', '2')]), itin('direct', at('08:36'))]
  const ins = {
    change: {
      ...insights('change', Date.parse(at('08:30'))),
      facts: {
        arrive: at('08:30'),
        source: 'timetable' as const,
        badDayExtraMin: null,
        transfers: [{ successRate: 0.5, headwayMin: 20 }],
        walkMin: 0,
      },
    },
    direct: insights('direct', Date.parse(at('08:36'))),
  }

  it('prices a risky change at (1 − chance) × the wait for the next ride, unless that line comes often enough', () => {
    // 08:30 + 0.5 × 20 min = 08:40, later than 08:36
    expect(rankItineraries(two, ins).map((i) => i.id)).toEqual(['direct', 'change'])
    // a line every 20 min counted as frequent: the change is safe, 08:30 wins
    expect(rankItineraries(two, ins, two, { ...DEFAULT_WEIGHTS, safeHeadwayMin: 20 }).map((i) => i.id)).toEqual([
      'change',
      'direct',
    ])
  })
})

describe('matchStopLive', () => {
  const t = (hhmm: string) => `2026-11-26T${hhmm}:00Z`

  it("gives the ride on screen its own bus's estimate, however late it runs (#48)", () => {
    // The 07:10 ride's bus is 14 min late: by time alone its estimate is nearer the 07:30 departure.
    const live = [
      { eta: t('07:24'), vehicle_ref: 'A' },
      { eta: t('07:31'), vehicle_ref: 'B' },
    ]
    const { live: m, rideEta } = matchStopLive([t('07:10'), t('07:30')], live, { sched: t('07:10'), vehicle: 'A' })
    expect(rideEta).toBe(t('07:24'))
    expect([...m]).toEqual([
      [t('07:30'), t('07:31')],
      [t('07:10'), t('07:24')],
    ])
  })

  it('matches by time when the ride has no known bus', () => {
    const { live: m, rideEta } = matchStopLive([t('07:10')], [{ eta: t('07:12'), vehicle_ref: 'A' }], {
      sched: t('07:10'),
    })
    expect(rideEta).toBeNull()
    expect([...m]).toEqual([[t('07:10'), t('07:12')]])
  })
})
