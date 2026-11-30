import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vite-plus/test'
import { buildShapes, splitCsv } from './gtfsImport.ts'

async function* chunks(bytes: Uint8Array, size = 7) {
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size)
}

describe('splitCsv', () => {
  it('splits plain and quoted fields', () => {
    expect(splitCsv('a,b,,c')).toEqual(['a', 'b', '', 'c'])
    expect(splitCsv('1,"x, ""y""",2')).toEqual(['1', 'x, "y"', '2'])
  })
})

describe('buildShapes', () => {
  const zip = zipSync({
    'agency.txt': strToU8('agency_id\n1\n'),
    'trips.txt': strToU8(
      '﻿route_id,service_id,trip_id,trip_headsign,direction_id,shape_id\r\n' +
        '10,1,t1,"Somewhere, far",0,500\r\n' +
        '10,1,t2,x,0,500\r\n' +
        '11,1,t3,x,1,600\r\n' +
        '12,1,t4,x,1,\r\n',
    ),
    'shapes.txt': strToU8(
      'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n' +
        '500,32.1,34.8,1\n500,32.2,34.9,2\n' +
        '600,31.5,35.1,2\n600,31.4,35.0,1\n',
    ),
  })

  it('indexes routes to shapes and packs points in sequence order', async () => {
    const { index, bin } = await buildShapes(chunks(zip), 'feed-1')
    expect(index.feed).toBe('feed-1')
    expect(index.routes).toEqual({ '10': ['500'], '11': ['600'] })
    expect(index.shapes).toEqual({ '500': [0, 2], '600': [2, 2] })
    expect([...bin]).toEqual([
      34_800_000, 32_100_000, 34_900_000, 32_200_000, 35_000_000, 31_400_000, 35_100_000, 31_500_000,
    ])
  })

  it('fails when shapes.txt is missing', async () => {
    const noShapes = zipSync({ 'trips.txt': strToU8('route_id,trip_id,shape_id\n1,t,2\n') })
    await expect(buildShapes(chunks(noShapes), 'f')).rejects.toThrow('shapes.txt')
  })
})
