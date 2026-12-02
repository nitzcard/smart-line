import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vite-plus/test'
import { lineStopsFile, MOT_LINES, MOT_STOPS, motFiles, type LineStopsFile } from './dataFormat.ts'
import { importMot } from './gtfsImport.ts'
import { gtfsSeconds, rideFromPatterns } from './linePatterns.ts'

async function* chunks(bytes: Uint8Array, size = 11) {
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size)
}

// As in MOT's zip, stop_times.txt comes before trips.txt.
const zip = zipSync({
  'stop_times.txt': strToU8(
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
      // line 10: two rides on one timing, one ride on a slower one
      'a1,07:00:00,07:00:00,1,1\na1,07:05:00,07:05:00,2,2\na1,07:12:30,07:12:30,3,3\n' +
      'a2,08:00:00,08:00:00,1,1\na2,08:05:00,08:05:00,2,2\na2,08:12:30,08:12:30,3,3\n' +
      'a3,17:00:00,17:00:00,1,1\na3,17:09:00,17:09:00,2,2\na3,17:20:00,17:20:00,3,3\n' +
      // line 11: numbered with a gap, rows out of order, after midnight
      'b1,24:10:00,24:10:00,3,7\nb1,24:00:00,24:00:00,2,5\n',
  ),
  'stops.txt': strToU8('stop_id,stop_code,stop_name,stop_lat,stop_lon\n1,101,A,32,34\n2,102,B,32,34\n3,103,C,32,34\n'),
  'trips.txt': strToU8('route_id,service_id,trip_id,shape_id\n10,1,a1,\n10,1,a2,\n10,2,a3,\n11,1,b1,\n12,1,nothing,\n'),
  'shapes.txt': strToU8('shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n'),
})

describe('line stops from the MOT feed', () => {
  it('keeps each line’s stops and ride times, the commonest timing first, in the file the Engine reads', async () => {
    const files = motFiles('feed', await importMot(chunks(zip)))
    const read = (route: number) => (JSON.parse(JSON.stringify(files[lineStopsFile(route)])) as LineStopsFile)[route]
    expect(read(10)).toEqual([
      {
        c: [101, 102, 103],
        t: [
          [0, 300, 450],
          [0, 540, 660],
        ],
        s: [[gtfsSeconds('07:00:00'), gtfsSeconds('08:00:00')], [gtfsSeconds('17:00:00')]],
      },
    ])
    expect(read(11)).toEqual([{ c: [102, 103], q: [5, 7], t: [[0, 600]] }])
    expect(read(12)).toBeUndefined()
  })
})

describe('the timetable window from the MOT feed', () => {
  // Window: Tue 1 – Thu 3 Dec 2026. Service 1 runs Sun–Thu, service 2 only on Wednesdays from 2 Dec.
  const timetableZip = zipSync({
    'agency.txt': strToU8('agency_id,agency_name\n5,דן\n'),
    'calendar.txt': strToU8(
      'service_id,sunday,monday,tuesday,wednesday,thursday,friday,saturday,start_date,end_date\n' +
        '1,1,1,1,1,1,0,0,20261101,20261231\n2,0,0,0,1,0,0,0,20261202,20261231\n3,0,0,0,0,0,1,1,20261101,20261231\n',
    ),
    'routes.txt': strToU8(
      'route_id,agency_id,route_short_name,route_long_name,route_type\n10,5,10,A-X<->C-X-1#,3\n11,5,11,B-X<->C-X-1#,3\n',
    ),
    'stop_times.txt': strToU8(
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
        'a1,07:00:00,07:00:00,1,1\na1,07:05:00,07:05:00,2,2\n' +
        'a2,08:00:00,08:00:00,1,1\na2,08:05:00,08:05:00,2,2\n' +
        'b1,09:00:00,09:00:00,2,1\nb1,09:10:00,09:10:00,3,2\n',
    ),
    'stops.txt': strToU8(
      'stop_id,stop_code,stop_name,stop_desc,stop_lat,stop_lon\n' +
        '1,101,A ,רחוב: הרצל 1 עיר: תל אביב יפו רציף:  קומה: ,32,34\n' +
        '2,102,B,רחוב: הרצל עיר: חולון רציף:  קומה: ,32.1,34.1\n3,103,C,,32,34\n',
    ),
    'trips.txt': strToU8('route_id,service_id,trip_id,shape_id\n10,1,a1,\n10,2,a2,\n11,3,b1,\n'),
    'shapes.txt': strToU8('shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n'),
  })

  it("gives each ride the window's days it runs on, and lists the running lines and their stops", async () => {
    const files = motFiles('feed', await importMot(chunks(timetableZip), { from: '2026-12-01', days: 3 }))
    const lines = JSON.parse(JSON.stringify(files)) as Record<string, unknown>
    expect((lines[lineStopsFile(10)] as LineStopsFile)['10']![0]!.w).toEqual([
      gtfsSeconds('07:00:00'),
      0b111,
      0,
      gtfsSeconds('08:00:00'),
      0b010,
      0,
    ])
    // line 11 runs only at weekends: no ride in the window
    expect((lines[lineStopsFile(11)] as LineStopsFile)['11']![0]!.w).toBeUndefined()
    expect(lines[MOT_LINES]).toEqual({
      feed: 'feed',
      from: '2026-12-01',
      days: 3,
      agencies: { '5': 'דן' },
      routes: { '10': [5, '10', 'A-X<->C-X-1#', 3] },
      stops: { '101': [10], '102': [10] },
    })
  })

  it('lists the stops the rides in the window call at, with their city from stop_desc', async () => {
    const files = motFiles('feed', await importMot(chunks(timetableZip), { from: '2026-12-01', days: 3 }))
    // stop 103 is called at only by line 11, which has no ride in the window
    expect(files[MOT_STOPS]).toEqual([
      { id: 1, code: 101, name: 'A', city: 'תל אביב יפו', lat: 32, lon: 34 },
      { id: 2, code: 102, name: 'B', city: 'חולון', lat: 32.1, lon: 34.1 },
    ])
  })

  it('writes no timetable without a window', async () => {
    const files = motFiles('feed', await importMot(chunks(timetableZip)))
    expect(files[MOT_LINES]).toBeUndefined()
    expect(files[MOT_STOPS]).toBeUndefined()
    expect((files[lineStopsFile(10)] as LineStopsFile)['10']![0]!.w).toBeUndefined()
  })
})

describe('rideFromPatterns', () => {
  const line10 = [
    {
      c: [101, 102, 103],
      t: [
        [0, 300, 450],
        [0, 540, 660],
      ],
      s: [[25_200, 28_800], [61_200]],
    },
  ]

  it('tells a whole ride from one call, on the timing of rides that leave when this one did', () => {
    const at = (daySec: number) => rideFromPatterns(line10, { code: 102, seq: 2, daySecs: [daySec] })
    expect(at(25_200 + 300)).toEqual([
      { seq: 1, code: 101, after: -300 },
      { seq: 2, code: 102, after: 0 },
      { seq: 3, code: 103, after: 450 },
    ])
    expect(at(61_200 + 540)!.map((s) => s.after)).toEqual([-540, 0, 660])
    // a ride the feed doesn't list: the commonest timing
    expect(at(40_000)!.map((s) => s.after)).toEqual([-300, 0, 450])
  })

  it('finds nothing when the line no longer calls there with that number', () => {
    expect(rideFromPatterns(line10, { code: 102, seq: 3, daySecs: [0] })).toBeNull()
    expect(rideFromPatterns(line10, { code: 999, seq: 2, daySecs: [0] })).toBeNull()
  })

  it('reads stop numbers with gaps', () => {
    expect(
      rideFromPatterns([{ c: [102, 103], q: [5, 7], t: [[0, 600]] }], { code: 103, seq: 7, daySecs: [0] }),
    ).toEqual([
      { seq: 5, code: 102, after: -600 },
      { seq: 7, code: 103, after: 0 },
    ])
  })
})
