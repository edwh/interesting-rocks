import { describe, expect, it } from 'vitest'
import { fmtBearing, fmtDistance } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import { arrowAngles, isArrived, wayView, WayThrottle, COMPASS_GRACE_MS, SLOW_AFTER_MS } from './way'
import type { WayInput } from './way'

// The fixture place sits 420 yd north-east of the start point (about 384 m at 45 degrees).
const START = { lat: 54.4, lon: -2.9 }
const M_PER_DEG_LAT = 111_194.9
const NE_PLACE = { lat5: Math.round((START.lat + 271.5 / M_PER_DEG_LAT) * 1e5), lon5: Math.round((START.lon + 271.5 / (M_PER_DEG_LAT * Math.cos((START.lat * Math.PI) / 180))) * 1e5), approx: false }

const fix = (over: Partial<NonNullable<WayInput['fix']>> = {}) => ({ ...START, accuracyM: 8, atMs: 1000, ...over })
const base = (over: Partial<WayInput> = {}): WayInput => ({
  permission: 'granted',
  fix: fix(),
  heading: null,
  waitedMs: 0,
  place: NE_PLACE,
  units: 'mi',
  ...over,
})

describe('isArrived', () => {
  it('AU-WAY-11 an exact place counts as reached at 25 m or less with accuracy 50 m or better [REQ-06]', () => {
    expect(isArrived({ distanceM: 25, accuracyM: 8, approx: false })).toBe(true)
    expect(isArrived({ distanceM: 25.1, accuracyM: 8, approx: false })).toBe(false)
    expect(isArrived({ distanceM: 0, accuracyM: 50, approx: false })).toBe(true)
  })
  it('AU-WAY-12 an approximate place counts at 100 m or less [REQ-06]', () => {
    expect(isArrived({ distanceM: 100, accuracyM: 10, approx: true })).toBe(true)
    expect(isArrived({ distanceM: 100.5, accuracyM: 10, approx: true })).toBe(false)
    expect(isArrived({ distanceM: 60, accuracyM: 10, approx: false })).toBe(false)
  })
  it('AU-WAY-13 poor accuracy is never "here", whatever the distance [REQ-06]', () => {
    expect(isArrived({ distanceM: 3, accuracyM: 50.1, approx: false })).toBe(false)
    expect(isArrived({ distanceM: 3, accuracyM: 120, approx: true })).toBe(false)
  })
})

describe('arrowAngles', () => {
  it('AU-WAY-14 the arrow turns by bearing minus heading and the north mark by minus heading; with no heading it is north-up [REQ-06]', () => {
    expect(arrowAngles(45, 90)).toEqual({ rotationDeg: 315, roseDeg: 270, northUp: false })
    expect(arrowAngles(10, 350)).toEqual({ rotationDeg: 20, roseDeg: 10, northUp: false })
    expect(arrowAngles(200, null)).toEqual({ rotationDeg: 200, roseDeg: 0, northUp: true })
    expect(arrowAngles(200, Number.NaN)).toEqual({ rotationDeg: 200, roseDeg: 0, northUp: true })
    expect(arrowAngles(0, 0)).toEqual({ rotationDeg: 0, roseDeg: 0, northUp: false })
  })
})

describe('wayView', () => {
  it('AU-WAY-01 with no permission it says location is off for this app and shows no distance [REQ-06]', () => {
    const v = wayView(base({ permission: 'denied', fix: null }))
    expect(v.state).toBe('off')
    expect(v.statusKey).toBe('way.denied')
    expect(v.distanceText).toBe('')
  })

  it('AU-WAY-01c with the phone\'s location switched off it says so, not that it is still looking [REQ-06]', () => {
    for (const waitedMs of [0, SLOW_AFTER_MS + 1]) {
      const v = wayView(base({ phoneOff: true, fix: null, waitedMs }))
      expect(v.state).toBe('off')
      expect(v.statusKey).toBe('way.off')
    }
    expect(wayView(base({ phoneOff: false, fix: null })).statusKey).toBe('way.waiting')
  })

  it('AU-WAY-01b with only approximate location it says the app needs precise location, not that it is still looking [REQ-06]', () => {
    for (const waitedMs of [0, SLOW_AFTER_MS + 1]) {
      const v = wayView(base({ permission: 'approximate', fix: null, waitedMs }))
      expect(v.state).toBe('off')
      expect(v.statusKey).toBe('way.approx')
      expect(v.distanceText).toBe('')
    }
  })

  it('AU-WAY-02 with no fix yet it is waiting, and slow after the wait limit [REQ-06]', () => {
    expect(wayView(base({ fix: null })).statusKey).toBe('way.waiting')
    expect(wayView(base({ fix: null, waitedMs: SLOW_AFTER_MS - 1 })).state).toBe('waiting')
    const slow = wayView(base({ fix: null, waitedMs: SLOW_AFTER_MS }))
    expect(slow.state).toBe('slow')
    expect(slow.statusKey).toBe('way.slow')
  })

  it('AU-WAY-03 a fix gives the distance and compass word, and the arrow at the true bearing when there is no heading [REQ-06]', () => {
    const v = wayView(base())
    expect(v.state).toBe('fix')
    expect(v.distanceM).toBeGreaterThan(375)
    expect(v.distanceM).toBeLessThan(393)
    expect(v.distanceText).toBe(fmtDistance(v.distanceM!, 'mi'))
    expect(v.distanceText).toBe('420 yd')
    expect(v.directionWord).toBe(fmtBearing(45))
    expect(v.directionWord).toBe('north-east')
    expect(v.northUp).toBe(true)
    expect(v.notes).toContain('way.northup')
    expect(Math.abs((v.rotationDeg as number) - 45)).toBeLessThan(0.6)
  })

  it('AU-WAY-04 with a heading the arrow turns by bearing minus heading, and the north mark by minus heading [REQ-06]', () => {
    const v = wayView(base({ heading: { deg: 90, accuracy: 'high' } }))
    expect(v.northUp).toBe(false)
    expect(v.notes).not.toContain('way.northup')
    expect(Math.abs((v.rotationDeg as number) - 315)).toBeLessThan(0.6)
    expect(v.roseDeg).toBe(270)
    const wrap = wayView(base({ heading: { deg: 350, accuracy: 'medium' } }))
    expect(Math.abs((wrap.rotationDeg as number) - 55)).toBeLessThan(0.6)
  })

  it('AU-WAY-05 a low or unreliable compass asks for a figure of eight; an unreliable one is not used for the arrow [REQ-06]', () => {
    const low = wayView(base({ heading: { deg: 90, accuracy: 'low' } }))
    expect(low.notes).toContain('way.calibrate')
    expect(low.northUp).toBe(false)
    const bad = wayView(base({ heading: { deg: 90, accuracy: 'unreliable' } }))
    expect(bad.notes).toContain('way.calibrate')
    expect(bad.northUp).toBe(true)
    expect(bad.notes).toContain('way.northup')
  })

  it('AU-WAY-15 "No compass found" waits two seconds for the compass to start, and an unsure one says so at once [REQ-06]', () => {
    expect(wayView(base({ compassWaitedMs: 0 })).notes).not.toContain('way.northup')
    expect(wayView(base({ compassWaitedMs: COMPASS_GRACE_MS - 1 })).notes).not.toContain('way.northup')
    expect(wayView(base({ compassWaitedMs: COMPASS_GRACE_MS })).notes).toContain('way.northup')
    // The arrow is still drawn north-up while it waits.
    expect(wayView(base({ compassWaitedMs: 0 })).northUp).toBe(true)
    const unsure = wayView(base({ compassWaitedMs: 0, heading: { deg: 0, accuracy: 'unreliable' } }))
    expect(unsure.notes).toEqual(['way.northup', 'way.calibrate'])
  })

  it('AU-WAY-06 accuracy worse than 50 m adds the rough line with the figure, and the status line shows the figure [REQ-06]', () => {
    const v = wayView(base({ fix: fix({ accuracyM: 63.4 }) }))
    expect(v.rough).toBe(true)
    expect(v.notes).toContain('way.rough')
    expect(v.accuracyM).toBe(63)
    expect(wayView(base()).rough).toBe(false)
    expect(wayView(base()).notes).not.toContain('way.rough')
  })

  it('AU-WAY-07 on the place it says here with the hint, the exact or the approximate one, and the buttons change [REQ-06]', () => {
    const on = wayView(base({ fix: fix({ lat: NE_PLACE.lat5 / 1e5, lon: NE_PLACE.lon5 / 1e5 }) }))
    expect(on.arrived).toBe(true)
    expect(on.statusKey).toBe('way.here')
    expect(on.hintKey).toBe('way.here_hint')
    const approx = wayView(base({ place: { ...NE_PLACE, approx: true }, fix: fix({ lat: NE_PLACE.lat5 / 1e5 + 0.0006, lon: NE_PLACE.lon5 / 1e5 }) }))
    expect(approx.arrived).toBe(true)
    expect(approx.hintKey).toBe('way.here_approx')
    const far = wayView(base())
    expect(far.arrived).toBe(false)
    expect(far.hintKey).toBeNull()
  })

  it('AU-WAY-08 in kilometres the distance is in metres or kilometres [REQ-06]', () => {
    expect(wayView(base({ units: 'km' })).distanceText).toBe(fmtDistance(wayView(base()).distanceM!, 'km'))
    expect(t('way.status', { n: 8 })).toBe('GPS ±8 m')
  })
})

describe('WayThrottle', () => {
  const view = (distanceM: number, word = 'north-east') => ({ distanceM, directionWord: word })

  it('AU-WAY-09 the visible text changes at most every 2 seconds [REQ-06]', () => {
    const th = new WayThrottle()
    expect(th.visible(0, view(400)).distanceM).toBe(400)
    expect(th.visible(1999, view(380)).distanceM).toBe(400)
    expect(th.visible(2000, view(380)).distanceM).toBe(380)
  })

  it('AU-WAY-10 the reader line is made at most every 5 seconds, and only for a change of 10 percent or a new direction word [REQ-06]', () => {
    const th = new WayThrottle()
    expect(th.announce(0, view(400))).toBe(true)
    expect(th.announce(5000, view(390))).toBe(false)
    expect(th.announce(6000, view(350))).toBe(true)
    expect(th.announce(7000, view(300))).toBe(false)
    expect(th.announce(11_000, view(300))).toBe(true)
    expect(th.announce(17_000, view(299, 'east'))).toBe(true)
    expect(th.announce(18_000, view(298, 'north'))).toBe(false)
  })
})
