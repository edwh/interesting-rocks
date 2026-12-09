import { describe, expect, it } from 'vitest'
import { FakeAppLife } from '../adapters/appLife/fake'
import { FakeHeading } from '../adapters/heading/fake'
import { FakePosition } from '../adapters/position/fake'
import { onScreenOnly } from './onScreen'

function setup() {
  const position = new FakePosition('granted')
  const heading = new FakeHeading()
  const appLife = new FakeAppLife()
  const gated = onScreenOnly({ position, heading }, appLife)
  return { position, heading, appLife, gated }
}

const fix = { lat: 54, lon: -2, accuracyM: 8, atMs: 1 }

describe('position only while the app is on screen (alerts.md 4: the plugin alone uses position in the background)', () => {
  it('AU-LOC-45 a watch stops when the app goes to the background and starts again when it comes back [REQ-06][REQ-12]', () => {
    const { position, heading, appLife, gated } = setup()
    const fixes: unknown[] = []
    const readings: unknown[] = []
    gated.position.watch({ highAccuracy: true }, (f) => fixes.push(f), () => undefined)
    gated.heading.watch((h) => readings.push(h))
    expect(position.watcherCount).toBe(1)
    expect(heading.watcherCount).toBe(1)

    appLife.emitBackground()
    expect(position.watcherCount).toBe(0)
    expect(heading.watcherCount).toBe(0)
    position.emit(fix)
    heading.emit(90)
    expect(fixes).toHaveLength(0)
    expect(readings).toHaveLength(0)

    appLife.emitForeground()
    expect(position.watcherCount).toBe(1)
    expect(heading.watcherCount).toBe(1)
    position.emit(fix)
    heading.emit(90)
    expect(fixes).toEqual([fix])
    expect(readings).toHaveLength(1)
  })

  it('AU-LOC-46 a watch started while the app is in the background does not run until the app comes back [REQ-06][REQ-12]', () => {
    const { position, heading, appLife, gated } = setup()
    appLife.emitBackground()
    const fixes: unknown[] = []
    gated.position.watch({ highAccuracy: true }, (f) => fixes.push(f), () => undefined)
    gated.heading.watch(() => undefined)
    expect(position.watcherCount).toBe(0)
    expect(heading.watcherCount).toBe(0)
    appLife.emitForeground()
    expect(position.watcherCount).toBe(1)
    expect(heading.watcherCount).toBe(1)
    position.emit(fix)
    expect(fixes).toEqual([fix])
  })

  it('AU-LOC-47 stopping is idempotent, and a watch stopped in the background stays stopped when the app comes back [REQ-06]', () => {
    const { position, heading, appLife, gated } = setup()
    const stopA = gated.position.watch({ highAccuracy: true }, () => undefined, () => undefined)
    const stopB = gated.position.watch({ highAccuracy: true }, () => undefined, () => undefined)
    const stopH = gated.heading.watch(() => undefined)
    stopA()
    stopA()
    expect(position.watcherCount).toBe(1)
    appLife.emitBackground()
    stopB()
    stopB()
    stopH()
    appLife.emitForeground()
    expect(position.watcherCount).toBe(0)
    expect(heading.watcherCount).toBe(0)
    // A second background or foreground in a row changes nothing.
    const stopC = gated.position.watch({ highAccuracy: true }, () => undefined, () => undefined)
    appLife.emitForeground()
    expect(position.watcherCount).toBe(1)
    appLife.emitBackground()
    appLife.emitBackground()
    expect(position.watcherCount).toBe(0)
    stopC()
    appLife.emitForeground()
    expect(position.watcherCount).toBe(0)
  })

  it('AU-LOC-48 the permission, the request, a one-off read and the compass check pass straight through [REQ-06]', async () => {
    const { position, heading, gated } = setup()
    position.emit(fix)
    expect(await gated.position.permission()).toBe('granted')
    expect(await gated.position.current({ timeoutMs: 1000, highAccuracy: true })).toEqual(fix)
    expect(await gated.position.request()).toBe('granted')
    expect(position.requested).toBe(1)
    heading.setAvailable(false)
    expect(gated.heading.available()).toBe(false)
  })
})
