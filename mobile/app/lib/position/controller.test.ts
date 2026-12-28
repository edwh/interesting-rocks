import { beforeEach, describe, expect, it } from 'vitest'
import { FakeBeacon } from '../adapters/beacon/fake'
import { FakeClock } from '../adapters/clock/fake'
import { FakeHeading } from '../adapters/heading/fake'
import { FakeLog } from '../adapters/log/fake'
import { FakePosition } from '../adapters/position/fake'
import { LOST_AFTER_MS, LocationController, STILL_LOOKING_AFTER_MS } from './controller'
import type { LocationState } from './controller'

let clock: FakeClock
let position: FakePosition
let heading: FakeHeading
let log: FakeLog
let beacon: FakeBeacon
let c: LocationController
let states: LocationState[]

beforeEach(() => {
  clock = new FakeClock({ nowMs: 10_000, monotonicMs: 10_000 })
  position = new FakePosition('prompt')
  heading = new FakeHeading()
  log = new FakeLog()
  beacon = new FakeBeacon()
  c = new LocationController({ position, heading, clock, log, beacon })
  states = []
  c.subscribe((s) => states.push(s))
})

const fixAt = (lat: number, lon: number, o: Record<string, number> = {}) => ({ lat, lon, accuracyM: 8, atMs: clock.now(), ...o })

describe('LocationController permission', () => {
  it('AU-LOC-01 refreshing the permission asks the port without prompting and records the answer [REQ-06]', async () => {
    await c.refreshPermission()
    expect(c.state.permission).toBe('prompt')
    expect(position.requested).toBe(0)
    position.setPermission('granted')
    await c.refreshPermission()
    expect(c.state.permission).toBe('granted')
  })

  it('AU-LOC-02 request prompts once, only when asked, and a grant starts the watch [REQ-06]', async () => {
    await c.request()
    expect(position.requested).toBe(1)
    expect(c.state.permission).toBe('granted')
    expect(position.watcherCount).toBe(1)
    expect(c.state.watching).toBe(true)
  })

  it('AU-LOC-03 a refusal leaves no watch and the status says denied [REQ-06]', async () => {
    position.requestAnswer = 'denied'
    await c.request()
    expect(c.state.permission).toBe('denied')
    expect(position.watcherCount).toBe(0)
    expect(c.state.status).toBe('denied')
  })

  it('AU-LOC-04 only approximate location is reported as approximate and no fixes are used [REQ-06]', async () => {
    position.requestAnswer = 'approximate'
    await c.request()
    expect(c.state.status).toBe('approximate')
    expect(c.state.watching).toBe(false)
  })
})

describe('LocationController fixes', () => {
  beforeEach(async () => {
    position.requestAnswer = 'granted'
    await c.request()
  })

  it('AU-LOC-10 the first fix is kept, the status is fixed, and a fix beacon says nothing about where [REQ-06]', () => {
    expect(c.state.status).toBe('waiting')
    position.emit(fixAt(50.8, -2.47))
    expect(c.state.fix).toMatchObject({ lat: 50.8, lon: -2.47 })
    expect(c.state.status).toBe('fixed')
    const ev = beacon.events.find((e) => e.name === 'fix')
    expect(ev?.data).toBeDefined()
    expect(JSON.stringify(ev)).not.toContain('50.8')
  })

  it('AU-LOC-11 after twenty seconds with no fix the status says it is still looking [REQ-06]', () => {
    clock.advance(STILL_LOOKING_AFTER_MS - 1)
    expect(c.state.status).toBe('waiting')
    clock.advance(1)
    expect(c.state.status).toBe('still-looking')
  })

  it('AU-LOC-12 a position that stops arriving is lost after fifteen seconds and comes back with the next fix [REQ-06]', () => {
    position.emit(fixAt(50.8, -2.47))
    clock.advance(LOST_AFTER_MS - 1)
    expect(c.state.status).toBe('fixed')
    clock.advance(1)
    expect(c.state.status).toBe('lost')
    expect(c.state.fix).not.toBeNull()
    position.emit(fixAt(50.81, -2.47))
    expect(c.state.status).toBe('fixed')
  })

  it('AU-LOC-13 a watch error is kept as the error code and the last fix stays [REQ-06]', () => {
    position.emit(fixAt(50.8, -2.47))
    position.fail('unavailable')
    expect(c.state.error).toBe('unavailable')
    expect(c.state.fix).not.toBeNull()
    position.emit(fixAt(50.8, -2.48))
    expect(c.state.error).toBeNull()
  })

  it('AU-LOC-14 stop ends the watch and the timers and forgets nothing already shown [REQ-06]', () => {
    position.emit(fixAt(50.8, -2.47))
    c.stop()
    expect(position.watcherCount).toBe(0)
    expect(clock.pending()).toBe(0)
    expect(c.state.watching).toBe(false)
  })

  it('AU-LOC-15 following the person is a switch the controller holds, and it is cleared when the watch stops [REQ-06]', () => {
    c.setFollow(true)
    expect(c.state.follow).toBe(true)
    c.stop()
    expect(c.state.follow).toBe(false)
  })

  it('AU-LOC-16 starting twice does not start a second watch [REQ-06]', () => {
    c.start()
    c.start()
    expect(position.watcherCount).toBe(1)
  })
})

describe('LocationController heading', () => {
  beforeEach(async () => {
    position.requestAnswer = 'granted'
    await c.request()
  })

  it('AU-LOC-20 a compass reading becomes the heading and is smoothed with the next ones [REQ-06]', () => {
    heading.nowMs = clock.now()
    heading.emit(100)
    expect(c.state.headingDeg).toBe(100)
    clock.advance(150)
    heading.nowMs = clock.now()
    heading.emit(140)
    expect(c.state.headingDeg).toBeCloseTo(110, 5)
  })

  it('AU-LOC-21 readings come at most ten times a second, the ones in between are skipped [REQ-06]', () => {
    heading.nowMs = clock.now()
    heading.emit(100)
    clock.advance(50)
    heading.nowMs = clock.now()
    heading.emit(200)
    expect(c.state.headingDeg).toBe(100)
    clock.advance(50)
    heading.nowMs = clock.now()
    heading.emit(200)
    expect(c.state.headingDeg).not.toBe(100)
  })

  it('AU-LOC-22 with no compass the direction of travel is used while moving, and nothing when still [REQ-06]', () => {
    heading.setFailing(true)
    position.emit(fixAt(50.8, -2.47, { speedMps: 2, courseDeg: 270 }))
    expect(c.state.headingDeg).toBe(270)
    position.emit(fixAt(50.8, -2.47, { speedMps: 0.2, courseDeg: 270 }))
    expect(c.state.headingDeg).toBeNull()
  })

  it('AU-LOC-24 the compass\'s own accuracy is carried with the heading, an unreliable one too, and lapses with the reading [REQ-06]', () => {
    heading.nowMs = clock.now()
    heading.emit(100, 'low')
    expect(c.state.compassAccuracy).toBe('low')
    clock.advance(150)
    heading.nowMs = clock.now()
    heading.emit(100, 'unreliable')
    expect(c.state.compassAccuracy).toBe('unreliable')
    expect(c.state.headingDeg).toBeNull()
    clock.advance(2500)
    position.emit(fixAt(50.8, -2.47))
    expect(c.state.compassAccuracy).toBeNull()
    c.stop()
    expect(c.state.compassAccuracy).toBeNull()
  })

  it('AU-LOC-23 stopping removes the compass listener too [REQ-06]', () => {
    expect(heading.watcherCount).toBe(1)
    c.stop()
    expect(heading.watcherCount).toBe(0)
  })
})

describe('LocationController one-off reads', () => {
  it('AU-LOC-30 locateOnce reads the position when permission is granted, and says why when it cannot [REQ-06]', async () => {
    position.setPermission('granted')
    position.emit(fixAt(51, -1))
    expect((await c.locateOnce()).ok).toBe(true)
    position.fail('timeout')
    expect(await c.locateOnce()).toEqual({ ok: false, code: 'timeout' })
    position.setPermission('denied')
    expect(await c.locateOnce()).toEqual({ ok: false, code: 'denied' })
  })

  it('AU-LOC-31 a position that cannot be read is never stored and never reaches the log as a coordinate [REQ-06][REQ-14]', async () => {
    await c.request()
    position.emit(fixAt(50.123456, -2.654321))
    const all = JSON.stringify(log.entries()) + JSON.stringify(beacon.events)
    expect(all).not.toContain('50.123')
    expect(all).not.toContain('2.654')
  })
})
