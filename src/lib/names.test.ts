import { describe, expect, it } from 'vite-plus/test'
import { englishName, tidyEnglish } from '../../shared/names'

const en = {
  'מסוף אוניברסיטת ת"א/הורדה': 'TA University/Disembark',
  'תל אביב יפו': 'Tel Aviv-Yafo',
  'פרדס חנה-כרכור': 'Pardes Hanna-Karkur',
  'דרך לוי אשכול': 'Levi Eshkol Road',
  'יצחק רבין': 'Yitzhak Rabin',
  דן: 'Dan',
}

describe('englishName', () => {
  it('gives the feed’s English name, or the Hebrew one when it has none', () => {
    expect(englishName('דן', en)).toBe('Dan')
    expect(englishName('אגד', en)).toBe('אגד')
  })

  it('puts a line’s "stop-city" destination together from its parts', () => {
    expect(englishName('מסוף אוניברסיטת ת"א/הורדה-תל אביב יפו', en)).toBe('TA University/Disembark, Tel Aviv-Yafo')
    expect(englishName('דרך לוי אשכול-פרדס חנה-כרכור', en)).toBe('Levi Eshkol Road, Pardes Hanna-Karkur')
  })

  it('joins two streets when each has an English name, and keeps Hebrew when one has none', () => {
    expect(englishName('דרך לוי אשכול/יצחק רבין', en)).toBe('Levi Eshkol Road/Yitzhak Rabin')
    expect(englishName('דרך לוי אשכול/שטרן', en)).toBe('דרך לוי אשכול/שטרן')
  })

  it('tidies the spaces MOT leaves around slashes', () => {
    expect(tidyEnglish('TA University /Disembark')).toBe('TA University/Disembark')
  })
})

describe('hebrew keys', () => {
  it("reads ת''א as ת\"א and ignores stray spaces", () => {
    expect(englishName("מסוף אוניברסיטת ת''א/הורדה -תל אביב  יפו", en)).toBe('TA University/Disembark, Tel Aviv-Yafo')
  })
})
