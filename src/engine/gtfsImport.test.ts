import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vite-plus/test'
import { decodeShape, motFiles, SHAPES_INDEX, shapeFile } from './dataFormat.ts'
import { importMot, splitCsv } from './gtfsImport.ts'

async function* chunks(bytes: Uint8Array, size = 7) {
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size)
}

describe('splitCsv', () => {
  it('splits plain and quoted fields', () => {
    expect(splitCsv('a,b,,c')).toEqual(['a', 'b', '', 'c'])
    expect(splitCsv('1,"x, ""y""",2')).toEqual(['1', 'x, "y"', '2'])
  })

  it('keeps a bare quote inside a field as text (MOT headsigns: ת"א)', () => {
    expect(splitCsv('34620,1,t1,אוניברסיטת ת"א,1,166397,1')).toEqual([
      '34620',
      '1',
      't1',
      'אוניברסיטת ת"א',
      '1',
      '166397',
      '1',
    ])
  })
})

describe('importMot', () => {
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

  it('writes files the Engine reads back: routes to shapes, points in sequence order', async () => {
    const files = motFiles('feed-1', await importMot(chunks(zip)))
    // Through JSON, as the files are written and fetched.
    const read = (file: string) => JSON.parse(JSON.stringify(files[file])) as unknown
    expect(read(SHAPES_INDEX)).toEqual({ feed: 'feed-1', routes: { '10': ['500'], '11': ['600'] } })
    expect(decodeShape(read(shapeFile('500')) as number[])).toEqual([
      [34.8, 32.1],
      [34.9, 32.2],
    ])
    expect(decodeShape(read(shapeFile('600')) as number[])).toEqual([
      [35.0, 31.4],
      [35.1, 31.5],
    ])
  })

  it('fails when rows are misread (wrong column count) instead of silently dropping shapes', async () => {
    const ragged = zipSync({
      'trips.txt': strToU8('route_id,service_id,trip_id,trip_headsign,shape_id\n1,1,t,a,b,2\n'),
      'shapes.txt': strToU8('shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n2,32.1,34.8,1\n'),
    })
    await expect(importMot(chunks(ragged))).rejects.toThrow('column count')
  })

  it('fails when shapes.txt is missing', async () => {
    const noShapes = zipSync({ 'trips.txt': strToU8('route_id,trip_id,shape_id\n1,t,2\n') })
    await expect(importMot(chunks(noShapes))).rejects.toThrow('shapes.txt')
  })
})
