import { describe, expect, it } from 'vite-plus/test'
import type { SavedLine } from './history'
import { sameLine, toggleLine } from './favorites'

const line = (ref: number, to = 'X'): SavedLine => ({ ref, op: 3, mode: 'bus', name: '68', to })

describe('toggleLine', () => {
  it('stars each direction on its own and unstars it again', () => {
    const there = line(1, 'יפו')
    const back = line(2, 'רמת אביב')
    let list = toggleLine([], there)
    list = toggleLine(list, back)
    expect(list).toEqual([there, back])
    expect(toggleLine(list, there)).toEqual([back])
  })

  it('treats route variants of one direction as the same star, whatever stop it was given at', () => {
    const atA = line(1, 'יפו')
    const atB = line(7, 'יפו')
    expect(sameLine(atA, atB)).toBe(true)
    expect(sameLine(atA, line(2, 'רמת אביב'))).toBe(false)
    expect(sameLine(atA, { ...atB, name: '69' })).toBe(false)
    expect(toggleLine([atA], atB)).toEqual([])
  })
})
