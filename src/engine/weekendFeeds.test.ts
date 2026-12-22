import { strToU8, unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vite-plus/test'
import type { MotImport } from './dataFormat.ts'
import { addWeekendFeed, WEEKEND_FEEDS } from './weekendFeeds.ts'

const csv = (...rows: string[]) => strToU8(rows.join('\n'))

/** A feed as Sababus writes it: trips.txt last to matter, a shape's points scattered, a stop typed 111 km away. */
const feed = zipSync({
  'agency.txt': csv('agency_id,agency_name', '77,עיריית רמת גן'),
  'calendar.txt': csv(
    'service_id,sunday,monday,tuesday,wednesday,thursday,friday,saturday,start_date,end_date',
    'sat,0,0,0,0,0,0,1,20231214,20270430',
  ),
  'calendar_dates.txt': csv('service_id,date,exception_type', 'sat,20261226,2', 'sat,20261227,1'),
  'routes.txt': csv(
    'route_id,agency_id,route_short_name,route_long_name,route_type',
    '56146021,77,סבבוס לבן,לרמת גן,3',
  ),
  'shapes.txt': csv(
    'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence',
    'a,32.08,34.78,0',
    'b,32.00,34.70,0',
    'a,32.09,34.82,1',
  ),
  'trips.txt': csv('route_id,service_id,trip_id,shape_id', '56146021,sat,t1,a'),
  'stops.txt': csv(
    'stop_id,stop_code,stop_name,stop_desc,stop_lat,stop_lon',
    '1,101,ישן,רחוב: א עיר: תל אביב יפו רציף: קומה:,32.08,34.78',
    '2,102,טעות,רחוב: ב עיר: רמת גן רציף: קומה:,31.08,34.80',
    '3,103,וינטר,רחוב: ג עיר: רמת גן רציף: קומה:,32.09,34.82',
  ),
  'stop_times.txt': csv(
    'trip_id,stop_sequence,stop_id,arrival_time',
    't1,1,1,17:30:00',
    't1,2,2,17:35:00',
    't1,3,3,17:40:00',
  ),
})

const mot = (): MotImport => ({
  routes: {},
  shapes: {},
  bearings: {},
  lineStops: {},
  lines: { from: '2026-12-21', days: 15, agencies: {}, routes: {}, stops: { 101: [5] } },
  stops: [{ id: 1, code: 101, name: 'כרמלית', city: 'תל אביב יפו', lat: 32.08, lon: 34.78 }],
  english: {},
})

describe('addWeekendFeed', () => {
  it("adds the feed's lines to MOT's, on MOT's stops", async () => {
    const all = mot()
    await addWeekendFeed(all, feed, WEEKEND_FEEDS[0]!, { from: '2026-12-21', days: 15 })
    expect(all.lines!.routes).toEqual({
      1146021: [1_000_001, 'סבבוס לבן', 'כרמלית-תל אביב יפו<->וינטר-רמת גן', 3],
    })
    expect(all.lines!.agencies).toEqual({ 1000001: 'סבבוס' })
    expect(all.lines!.stops).toEqual({ 101: [5, 1146021], 103: [1146021] })
    expect(all.stops!.map((s) => s.name)).toEqual(['כרמלית', 'וינטר'])
    expect(all.routes).toEqual({ 1146021: ['sababus-a'] })
    // Without the misplaced stop, its time joined to the next. Runs Sunday 27 Dec instead of the 26th (day 5), and
    // Saturday 2 Jan (day 12).
    const w = [17.5 * 3600, (1 << 6) | (1 << 12), 0]
    expect(all.lineStops).toEqual({ 1146021: [{ c: [101, 103], q: [1, 3], t: [[0, 600]], w }] })
  })

  it("fills in what Na'im leaves out: a stop's number and its city", async () => {
    const all = mot()
    const bare = zipSync({
      ...unzipSync(feed),
      'stops.txt': csv(
        'stop_id,stop_code,stop_name,stop_desc,stop_lat,stop_lon',
        '1,101,ישן,,32.08,34.78',
        `2,70118,"זרחין, הנופר (70118)",,32.085,34.80`,
        `3,,"בית ""חולים"", אסותא",,32.09,34.82`,
      ),
    })
    await addWeekendFeed(all, bare, WEEKEND_FEEDS[1]!, { from: '2026-12-21', days: 15 })
    expect(all.stops!.slice(1).map((s) => [s.code, s.name, s.city])).toEqual([
      [70118, 'זרחין, הנופר', 'תל אביב יפו'],
      [3, 'בית "חולים", אסותא', 'תל אביב יפו'],
    ])
    expect(Object.keys(all.lines!.routes)).toEqual(['2146021'])
  })

  it('leaves out a line whose times were never filled in', async () => {
    const all = mot()
    const flat = zipSync({
      ...unzipSync(feed),
      'stop_times.txt': csv('trip_id,stop_sequence,stop_id,arrival_time', 't1,1,1,17:30:00', 't1,2,3,17:30:00'),
    })
    const { added, broken } = await addWeekendFeed(all, flat, WEEKEND_FEEDS[0]!, { from: '2026-12-21', days: 15 })
    expect([added, broken]).toEqual([0, ['סבבוס לבן (56146021)']])
    expect(all.lines!.stops).toEqual({ 101: [5] })
    expect(all.stops).toHaveLength(1)
  })

  it('leaves the import as it was when the feed has no rides in the window', async () => {
    const all = mot()
    await expect(addWeekendFeed(all, feed, WEEKEND_FEEDS[0]!, { from: '2028-01-01', days: 15 })).rejects.toThrow(
      'no rides',
    )
    expect(all).toEqual(mot())
  })
})
