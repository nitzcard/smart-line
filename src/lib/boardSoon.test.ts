import { describe, expect, it } from 'vite-plus/test'
import type { StopLine } from '../../shared/types'
import { BOARD_START, boardStep, type BoardWatch } from './boardSoon'

const MIN = 60_000
const now = Date.UTC(2026, 11, 13, 8)
const target = { code: 1, name: 'A', lineRef: 5, line: '5', time: now + 10 * MIN }
const at = (min: number) => new Date(now + min * MIN).toISOString()
const lines = (...buses: [string, number][]): StopLine[] => [
  {
    line_ref: 5,
    live: buses.map(([vehicle_ref, min]) => ({ vehicle_ref, eta: at(min), lat: 0, lon: 0 })),
  } as unknown as StopLine,
  { line_ref: 6, live: [{ vehicle_ref: 'x', eta: at(1), lat: 0, lon: 0 }] } as unknown as StopLine,
]

describe('when the bus to board is coming', () => {
  it('follows the line’s bus nearest the planned time, not another line or an earlier bus', () => {
    const w = boardStep(BOARD_START, target, lines(['a', 2], ['b', 9]), now)
    expect(w).toEqual({ phase: 'watching', vehicle: 'b', min: 9 })
  })

  it('is near 3 minutes out, then at the stop, and never goes back', () => {
    let w: BoardWatch = boardStep(BOARD_START, target, lines(['b', 9]), now)
    w = boardStep(w, target, lines(['a', 0], ['b', 3]), now)
    expect(w.phase).toBe('near')
    w = boardStep(w, target, lines(['b', 4]), now)
    expect(w.phase).toBe('near')
    w = boardStep(w, target, lines(['b', 0.2]), now)
    expect(w.phase).toBe('here')
  })

  it('takes the followed bus leaving the stop’s arrivals once near as having arrived', () => {
    const w = boardStep({ phase: 'near', vehicle: 'b', min: 1 }, target, lines(['c', 12]), now)
    expect(w.phase).toBe('here')
  })

  it('waits with no live bus', () => {
    expect(boardStep(BOARD_START, target, [], now)).toEqual(BOARD_START)
  })
})
