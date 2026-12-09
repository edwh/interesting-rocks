import { describe, expect, it } from 'vitest'
import en from '../../text/en-GB.json' with { type: 'json' }
import { createText, setTextStrict, t, tn, tParts, hasText } from './index'

const countWords = Object.fromEntries(Object.entries(en).filter(([k]) => k.startsWith('fmt.count.')))
const sample = {
  ...countWords,
  'a.hello': 'Hello {name}.',
  'a.plain': 'Plain words.',
  'a.count_one': 'One place shown.',
  'a.count_other': '{n} places shown.',
  'a.people_one': 'One person found it.',
  'a.people_other': '{Count} people found it.',
  'a.progress': '{done} of {total} places shown visited',
  'a.pct': 'Ready… {pct}%',
}

describe('t', () => {
  it('CU-TEXT-01 fills named values and returns plain text unchanged [REQ-15]', () => {
    const tx = createText(sample, { strict: true })
    expect(tx.t('a.hello', { name: 'Ann' })).toBe('Hello Ann.')
    expect(tx.t('a.plain')).toBe('Plain words.')
    expect(tx.t('a.hello', { name: 'a {name} b' })).toBe('Hello a {name} b.')
  })

  it('CU-TEXT-02 a missing key throws when strict and gives the key otherwise [REQ-15]', () => {
    expect(() => createText(sample, { strict: true }).t('a.nope')).toThrow(/a\.nope/)
    expect(createText(sample, { strict: false }).t('a.nope')).toBe('a.nope')
  })

  it('CU-TEXT-03 a missing value throws when strict and prints nothing otherwise [REQ-15]', () => {
    expect(() => createText(sample, { strict: true }).t('a.hello')).toThrow(/name/)
    expect(createText(sample, { strict: false }).t('a.hello')).toBe('Hello .')
  })

  it('CU-TEXT-04 numbers given as values are written the British way [REQ-15]', () => {
    const tx = createText(sample, { strict: true })
    expect(tx.t('a.progress', { done: 1234, total: 119573 })).toBe('1,234 of 119,573 places shown visited')
    expect(tx.t('a.pct', { pct: 45 })).toBe('Ready… 45%')
  })

  it('CU-TEXT-05 tn picks _one only for exactly one and fills n [REQ-15]', () => {
    const tx = createText(sample, { strict: true })
    expect(tx.tn('a.count', 1)).toBe('One place shown.')
    expect(tx.tn('a.count', 0)).toBe('0 places shown.')
    expect(tx.tn('a.count', 2)).toBe('2 places shown.')
    expect(tx.tn('a.count', 12345)).toBe('12,345 places shown.')
  })

  it('CU-TEXT-06 {Count} is the capitalised count word for one to ten and digits above [REQ-15]', () => {
    const tx = createText(sample, { strict: true })
    expect(tx.tn('a.people', 2)).toBe('Two people found it.')
    expect(tx.tn('a.people', 10)).toBe('Ten people found it.')
    expect(tx.tn('a.people', 11)).toBe('11 people found it.')
    expect(tx.t('a.people_other', { Count: 3 })).toBe('Three people found it.')
  })

  it('CU-TEXT-07 tParts marks the filled values bold and keeps the rest plain [REQ-15]', () => {
    const tx = createText(sample, { strict: true })
    expect(tx.tParts('a.progress', { done: 3, total: 10 })).toEqual([
      { text: '3', bold: true },
      { text: ' of ', bold: false },
      { text: '10', bold: true },
      { text: ' places shown visited', bold: false },
    ])
    expect(tx.tParts('a.progress', { done: 3, total: 10 }, ['done'])).toEqual([
      { text: '3', bold: true },
      { text: ' of 10 places shown visited', bold: false },
    ])
  })

  it('CU-TEXT-08 tn with a base that has no plural pair throws when strict [REQ-15]', () => {
    expect(() => createText(sample, { strict: true }).tn('a.hello', 2)).toThrow(/a\.hello_other/)
  })

  it('CU-TEXT-09 the shared t reads core/text/en-GB.json and is strict under the test runner [REQ-15]', () => {
    expect(t('common.close')).toBe(en['common.close'])
    expect(tn('near.step_mi', 1)).toBe('1 mile')
    expect(tn('near.step_mi', 5)).toBe('5 miles')
    expect(tParts('near.within', { distance: '10 miles', name: 'PR3 2NX' })[0]).toEqual({ text: 'Within ', bold: false })
    expect(hasText('common.close')).toBe(true)
    expect(hasText('common.nothing_here')).toBe(false)
    // @ts-expect-error a key that is not in the file is a type error
    expect(() => t('common.nothing_here')).toThrow()
  })

  it('CU-TEXT-10 setTextStrict switches the shared t between throwing and lenient [REQ-15]', () => {
    try {
      setTextStrict(false)
      // @ts-expect-error unknown key
      expect(t('common.nothing_here')).toBe('common.nothing_here')
    } finally {
      setTextStrict(true)
    }
    // @ts-expect-error unknown key
    expect(() => t('common.nothing_here')).toThrow()
  })
})
