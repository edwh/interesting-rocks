import { describe, expect, it } from 'vitest'
import { t } from '@rocks/core/text'
import { locateChip, locateName, locateState, locateTap } from './locate'
import type { LocateInput } from './locate'

const base: LocateInput = { permission: 'prompt', status: 'idle', fix: null, follow: false }
const fix = { accuracyM: 12.4 }

describe('Locate button', () => {
  it('AU-LOCATE-01 the six states follow permission, fix and follow mode [REQ-06]', () => {
    expect(locateState(base)).toBe('unasked')
    expect(locateState({ ...base, permission: 'granted', status: 'waiting' })).toBe('waiting')
    expect(locateState({ ...base, permission: 'granted', status: 'still-looking' })).toBe('waiting')
    expect(locateState({ ...base, permission: 'granted', status: 'fixed', fix })).toBe('idle')
    expect(locateState({ ...base, permission: 'granted', status: 'fixed', fix, follow: true })).toBe('following')
    expect(locateState({ ...base, permission: 'denied', status: 'denied' })).toBe('denied')
    expect(locateState({ ...base, permission: 'granted', status: 'off' })).toBe('off')
  })

  it('AU-LOCATE-02 the name changes with the state and a tap does what the table says [REQ-06]', () => {
    expect(locateName('unasked')).toBe(t('locate.show'))
    expect(locateName('waiting')).toBe(t('locate.finding'))
    expect(locateName('idle')).toBe(t('locate.follow'))
    expect(locateName('following')).toBe(t('locate.stop'))
    expect(locateName('denied')).toBe(t('locate.show'))
    expect(['unasked', 'waiting', 'idle', 'following', 'denied', 'off'].map((s) => locateTap(s as never))).toEqual([
      'explain', 'none', 'follow', 'stop', 'denied-dialog', 'off-note',
    ])
  })

  it('AU-LOCATE-03 the accuracy chip shows while following in whole metres and says when the position is lost [REQ-06]', () => {
    expect(locateChip({ ...base, status: 'fixed', fix, follow: true })).toBe('GPS ±12 m')
    expect(locateChip({ ...base, status: 'lost', fix, follow: true })).toBe(t('loc.lost'))
    expect(locateChip({ ...base, status: 'fixed', fix, follow: false })).toBe('')
  })
})
