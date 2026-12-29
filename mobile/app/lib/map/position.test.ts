import { describe, expect, it } from 'vitest'
import { FakeClock } from '@rocks/core/ports'
import { FOLLOW_ZOOM, Throttled, accuracyCircle, followStep, metresPerPixel } from './position'

describe('metresPerPixel', () => {
  it('CU-POS-01 is about 0.6 m at zoom 18 and 78 m at zoom 11 at the latitude of Bath, and halves with each zoom [REQ-06]', () => {
    expect(metresPerPixel(0, 0)).toBeCloseTo(156543.03, 1)
    expect(metresPerPixel(51.38, 18)).toBeCloseTo(0.5, 0)
    expect(metresPerPixel(51.38, 12)).toBeCloseTo(metresPerPixel(51.38, 13) * 2, 6)
  })
})

describe('accuracyCircle', () => {
  it('CU-POS-02 is drawn when it is at least 8 px across, and not when a good fix would make a dot-sized ring [REQ-06]', () => {
    // at zoom 15 and 51 degrees one pixel is 3.0 m: a 13 m radius is 8.6 px across, a 12 m one 7.98 px, 3 m is 2 px
    expect(accuracyCircle(13, 51, 15)).toEqual({ show: true, radiusM: 13 })
    expect(accuracyCircle(12, 51, 15).show).toBe(false)
    expect(accuracyCircle(3, 51, 15).show).toBe(false)
    expect(accuracyCircle(3, 51, 19).show).toBe(true) // zoomed far in the same fix is a visible ring
  })

  it('CU-POS-03 is never drawn for a missing or nonsense accuracy [REQ-06]', () => {
    for (const a of [0, -5, Number.NaN, Infinity]) expect(accuracyCircle(a, 51, 15).show).toBe(false)
  })

  it('CU-POS-04 shows a wide circle at a low zoom but caps nothing: the radius is the accuracy itself [REQ-06]', () => {
    expect(accuracyCircle(5000, 51, 8)).toEqual({ show: true, radiusM: 5000 })
  })
})

describe('followStep', () => {
  it('CU-POS-05 starts following on locate, at zoom 14, the closest with sharp tiles [REQ-06]', () => {
    expect(FOLLOW_ZOOM).toBe(14)
    expect(followStep('off', 'locate')).toEqual({ mode: 'centre', recentre: true })
    expect(followStep('centre', 'locate')).toEqual({ mode: 'centre', recentre: true })
  })

  it('CU-POS-06 stops following on stop and on a drag, and the dot stays [REQ-06]', () => {
    for (const e of ['stop', 'drag'] as const) {
      expect(followStep('centre', e)).toEqual({ mode: 'off', recentre: false })
      expect(followStep('off', e)).toEqual({ mode: 'off', recentre: false })
    }
  })

  it('CU-POS-06b a zoom by hand does not stop following: the person looks closer or wider and the map still moves with them (the owner, 10 December 2026) [REQ-06]', () => {
    expect(followStep('centre', 'zoom-by-hand')).toEqual({ mode: 'centre', recentre: false })
    expect(followStep('off', 'zoom-by-hand')).toEqual({ mode: 'off', recentre: false })
    // and the next position brings the map back onto the person (a pinch zooms about the fingers, not the dot)
    expect(followStep(followStep('centre', 'zoom-by-hand').mode, 'fix')).toEqual({ mode: 'centre', recentre: true })
  })

  it('CU-POS-07 re-centres on each fix only while following [REQ-06]', () => {
    expect(followStep('centre', 'fix')).toEqual({ mode: 'centre', recentre: true })
    expect(followStep('off', 'fix')).toEqual({ mode: 'off', recentre: false })
  })
})

describe('Throttled', () => {
  it('CU-POS-08 applies the first value at once and holds later ones until the gap has passed, then applies the latest [REQ-06]', () => {
    const clock = new FakeClock()
    const seen: number[] = []
    const t = new Throttled<number>(clock, 1000, (v) => seen.push(v))
    t.push(1)
    expect(seen).toEqual([1])
    clock.advance(300)
    t.push(2)
    clock.advance(300)
    t.push(3)
    expect(seen).toEqual([1])
    clock.advance(399)
    expect(seen).toEqual([1])
    clock.advance(1)
    expect(seen).toEqual([1, 3])
  })

  it('CU-POS-09 applies a value that comes after a quiet gap straight away [REQ-06]', () => {
    const clock = new FakeClock()
    const seen: number[] = []
    const t = new Throttled<number>(clock, 1000, (v) => seen.push(v))
    t.push(1)
    clock.advance(5000)
    t.push(2)
    expect(seen).toEqual([1, 2])
  })

  it('CU-POS-10 drops a held value on cancel and applies nothing later [REQ-06]', () => {
    const clock = new FakeClock()
    const seen: number[] = []
    const t = new Throttled<number>(clock, 1000, (v) => seen.push(v))
    t.push(1)
    t.push(2)
    t.cancel()
    clock.advance(5000)
    expect(seen).toEqual([1])
  })
})
