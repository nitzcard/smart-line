import { describe, expect, it } from 'vite-plus/test'
import { shouldWake } from './getOff'

// 0.001° of latitude is about 111 m.
const target = { code: 3, name: 'C', lat: 32.1, lon: 34.8, before: { lat: 32.09, lon: 34.8 } }

describe('when to wake the rider', () => {
  it('at the stop before theirs', () => {
    expect(shouldWake({ lat: 32.0891, lon: 34.8 }, target)).toBe(true) // ~100 m from it
    expect(shouldWake({ lat: 32.087, lon: 34.8 }, target)).toBe(false) // ~330 m short of it
  })

  it('within 500 m of theirs, even with no fix at the stop before', () => {
    expect(shouldWake({ lat: 32.096, lon: 34.8 }, target)).toBe(true) // ~440 m
    expect(shouldWake({ lat: 32.096, lon: 34.8 }, { ...target, before: null })).toBe(true)
    expect(shouldWake({ lat: 32.08, lon: 34.8 }, { ...target, before: null })).toBe(false)
  })
})
