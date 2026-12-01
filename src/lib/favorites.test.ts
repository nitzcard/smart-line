import { describe, expect, it } from 'vite-plus/test'
import type { SavedLine } from './history'
import { toggleLine } from './favorites'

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
})
