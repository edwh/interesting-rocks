import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { HapticsPort } from '@rocks/core/ports'
import { createBrowserHaptics } from './browser'
import { FakeHaptics } from './fake'
import { createPhoneHaptics } from './phone'
import { pluginProxy } from '../testing'

const calls = vi.hoisted(() => ({ list: [] as string[], fail: false, attempts: 0 }))
vi.mock('@capacitor/haptics', () => {
  const rec = (name: string) => async (o: unknown) => {
    calls.attempts++
    if (calls.fail) throw new Error('no vibrator')
    calls.list.push(`${name}:${JSON.stringify(o)}`)
  }
  return { Haptics: pluginProxy({ impact: rec('impact'), notification: rec('notification'), vibrate: rec('vibrate') }) }
})

beforeEach(() => {
  calls.list.length = 0
  calls.attempts = 0
  calls.fail = false
})

describe('Haptics', () => {
  it('AU-ADAPT-70 the phone maps each kind to the matching native call [REQ-12]', async () => {
    // Load the mocked module once first: Vitest resolves concurrent first imports of an async mock factory unreliably.
    await import('@capacitor/haptics')
    const h = createPhoneHaptics()
    h.buzz('tap')
    h.buzz('success')
    h.buzz('warning')
    h.buzz('alert')
    await vi.waitFor(() => expect(calls.list).toHaveLength(4))
    expect(calls.list.sort()).toEqual(
      ['impact:{"style":"LIGHT"}', 'notification:{"type":"SUCCESS"}', 'notification:{"type":"WARNING"}', 'vibrate:{"duration":300}'].sort(),
    )
  })

  it('AU-ADAPT-71 a failing vibrator never throws and leaves no unhandled rejection [REQ-12]', async () => {
    const h = createPhoneHaptics()
    calls.fail = true
    expect(() => h.buzz('tap')).not.toThrow()
    await vi.waitFor(() => expect(calls.attempts).toBe(1))
    expect(calls.list).toHaveLength(0)
  })

  it('AU-ADAPT-74 a disabled phone port makes no native call at all [REQ-12]', async () => {
    const h = createPhoneHaptics()
    h.setEnabled(false)
    h.buzz('tap')
    h.setEnabled(true)
    h.buzz('success')
    await vi.waitFor(() => expect(calls.attempts).toBe(1))
    expect(calls.list).toEqual(['notification:{"type":"SUCCESS"}'])
  })

  const makers: [string, () => { port: HapticsPort; count: () => number }][] = [
    ['fake', () => { const f = new FakeHaptics(); return { port: f, count: () => f.calls.length } }],
    ['browser', () => { let n = 0; const nav = { vibrate: () => { n++; return true } } as unknown as Navigator; return { port: createBrowserHaptics(nav), count: () => n } }],
  ]
  it.each(makers)('AU-ADAPT-72 %s: a buzz is recorded once and none while disabled [REQ-12]', (_n, make) => {
    const { port, count } = make()
    port.buzz('success')
    expect(count()).toBe(1)
    port.setEnabled(false)
    port.buzz('success')
    expect(count()).toBe(1)
  })

  it('AU-ADAPT-73 the browser never throws when vibrate is missing or throws [REQ-12]', () => {
    expect(() => createBrowserHaptics({} as Navigator).buzz('tap')).not.toThrow()
    const nav = { vibrate: () => { throw new Error('x') } } as unknown as Navigator
    expect(() => createBrowserHaptics(nav).buzz('tap')).not.toThrow()
  })
})
