import { describe, expect, it } from 'vitest'
import { Arrivals, canArrive, isAtPlace } from './arrival'
import type { ArrivalFix, ArrivalPlace } from './arrival'

const M = 111_195
const HERE = { lat: 53.9, lon: -2.6 }
/** A place `north` metres north of here. */
const place = (id: string, north: number, approx: 0 | 1 = 0): ArrivalPlace => ({ id, lat5: Math.round((HERE.lat + north / M) * 1e5), lon5: Math.round(HERE.lon * 1e5), approx })
/** The person `north` metres north of here. */
const fix = (o: Partial<ArrivalFix> & { north?: number } = {}): ArrivalFix => ({ lat: HERE.lat + (o.north ?? 0) / M, lon: HERE.lon, accuracyM: o.accuracyM ?? 10, ...(o.speedMps !== undefined ? { speedMps: o.speedMps } : {}) })

describe('reaching a place while exploring (ux.md S-03 "At a place")', () => {
  it('AU-ARRIVE-01 there: inside the circle of the person\'s accuracy, or within 25 m when that is smaller; 100 m for a place only roughly known [REQ-12]', () => {
    expect(isAtPlace(fix({ accuracyM: 5 }), place('a', 24))).toBe(true)
    expect(isAtPlace(fix({ accuracyM: 5 }), place('a', 28))).toBe(false)
    expect(isAtPlace(fix({ accuracyM: 40 }), place('a', 38))).toBe(true)
    expect(isAtPlace(fix({ accuracyM: 40 }), place('a', 44))).toBe(false)
    expect(isAtPlace(fix({ accuracyM: 5 }), place('a', 95, 1))).toBe(true)
  })

  it('AU-ARRIVE-02 a rough position says nothing, nor does one at speed; walking, or no speed given, does [REQ-12]', () => {
    expect(canArrive(fix({ accuracyM: 51 }))).toBe(false)
    expect(canArrive(fix({ speedMps: 3.1 }))).toBe(false)
    expect(canArrive(fix({ speedMps: 1.4 }))).toBe(true)
    expect(canArrive(fix())).toBe(true)
    const a = new Arrivals()
    expect(a.next(fix({ speedMps: 13 }), [place('a', 5)])).toBeNull()
    expect(a.next(fix({ speedMps: 0 }), [place('a', 5)])).toBe('a')
  })

  it('AU-ARRIVE-03 the nearest of several; once its card has been open, the next nearest, then none while the person stays [REQ-12]', () => {
    const a = new Arrivals()
    const near = place('near', 6)
    const far = place('far', 18)
    expect(a.next(fix(), [far, near])).toBe('near')
    a.opened(near)
    expect(a.next(fix(), [far, near])).toBe('far')
    a.opened(far)
    expect(a.next(fix(), [far, near])).toBeNull()
  })

  it('AU-ARRIVE-04 a card opened by hand counts too; 200 m away and back, it may open again [REQ-12]', () => {
    const a = new Arrivals()
    const p = place('a', 0)
    a.opened(p)
    expect(a.next(fix({ north: 5 }), [p])).toBeNull()
    expect(a.next(fix({ north: 150 }), [])).toBeNull()
    expect(a.next(fix({ north: 5 }), [p])).toBeNull()
    expect(a.next(fix({ north: 210 }), [])).toBeNull()
    expect(a.next(fix({ north: 5 }), [p])).toBe('a')
  })
})
