import { describe, expect, it } from 'vitest'
import { FakeBeacon } from '../adapters/beacon/fake'
import { readInsets, watchInsets } from './insets'

/** A window whose computed style answers from the padding the probe was given. */
function fakeWin(values: { top: string; bottom: string; left?: string; right?: string }) {
  const listeners = new Map<string, Set<() => void>>()
  const win = {
    getComputedStyle: () => ({ paddingTop: values.top, paddingBottom: values.bottom, paddingLeft: values.left ?? '0px', paddingRight: values.right ?? '0px' }),
    addEventListener: (t: string, h: () => void) => (listeners.get(t) ?? listeners.set(t, new Set()).get(t))!.add(h),
    removeEventListener: (t: string, h: () => void) => listeners.get(t)?.delete(h),
  }
  return { win: win as unknown as Window, fire: (t: string) => listeners.get(t)?.forEach((h) => h()), count: () => [...listeners.values()].reduce((n, s) => n + s.size, 0) }
}

describe('system-bar insets', () => {
  it('AU-INSET-01 the insets are read from a probe that uses the CSS variables and the probe is removed again [REQ-03]', () => {
    const w = fakeWin({ top: '24px', bottom: '48.5px', left: '0px', right: '12px' })
    const before = document.body.children.length
    expect(readInsets(document, w.win)).toEqual({ top: 24, bottom: 48.5, left: 0, right: 12 })
    expect(document.body.children).toHaveLength(before)
  })

  it('AU-INSET-02 a value that is not a number reads as zero [REQ-03]', () => {
    expect(readInsets(document, fakeWin({ top: 'auto', bottom: '' }).win)).toEqual({ top: 0, bottom: 0, left: 0, right: 0 })
  })

  it('AU-INSET-03 a layout beacon with the rounded top and bottom is sent at once and again on resize, and stops when cancelled [REQ-03]', () => {
    const w = fakeWin({ top: '24.4px', bottom: '47.6px' })
    const beacon = new FakeBeacon()
    const stop = watchInsets(document, w.win, beacon)
    expect(beacon.events).toEqual([{ name: 'layout', data: { safeTop: 24, safeBottom: 48 } }])
    w.fire('resize')
    expect(beacon.events).toHaveLength(2)
    stop()
    expect(w.count()).toBe(0)
  })
})
