import { describe, expect, it } from 'vite-plus/test'
import { headsignCity, headsignStop } from './headsign.ts'

const cities = new Set(['אור יהודה', 'סתריה', 'מודיעין-מכבים-רעות', 'קרית אונו'])
const isCity = (c: string) => cities.has(c)

describe('headsignCity', () => {
  it('cuts at the dash before the city', () => {
    expect(headsignCity('מסוף אור יהודה/הורדה-אור יהודה', isCity)).toBe('אור יהודה')
    expect(headsignCity('קרית אונו-קרית אונו', isCity)).toBe('קרית אונו')
  })
  it('keeps the dashes of a city or a stop name', () => {
    expect(headsignCity('מרכז העיר-מודיעין-מכבים-רעות', isCity)).toBe('מודיעין-מכבים-רעות')
    expect(headsignCity('בסיס שורה-צפון-סתריה', isCity)).toBe('סתריה')
  })
  it('is empty when no known city ends it', () => {
    expect(headsignCity('תל אביב מרכז', isCity)).toBe('')
    expect(headsignCity('-אור יהודה', isCity)).toBe('')
  })
})

describe('headsignStop', () => {
  it('drops the city', () => {
    expect(headsignStop({ headsign: 'מסוף אור יהודה/הורדה-אור יהודה', to_city: 'אור יהודה' })).toBe(
      'מסוף אור יהודה/הורדה',
    )
  })
  it('is the whole destination without a city', () => {
    expect(headsignStop({ headsign: 'תל אביב מרכז' })).toBe('תל אביב מרכז')
  })
})
