import { describe, expect, it, vi } from 'vitest'
import type { NetStatus, NetworkPort } from '@rocks/core/ports'
import { createBrowserNetwork } from './browser'
import { FakeNetwork } from './fake'
import { createPhoneNetwork, toNetStatus } from './phone'

const plugin = vi.hoisted(() => ({
  status: { connected: true, connectionType: 'wifi' },
  listeners: new Set<(s: { connected: boolean; connectionType: string }) => void>(),
  removed: 0,
}))
vi.mock('@capacitor/network', async () => {
  const { pluginProxy } = await import('../testing')
  return {
    Network: pluginProxy({
      getStatus: async () => plugin.status,
      addListener: async (_e: string, fn: (s: { connected: boolean; connectionType: string }) => void) => {
        plugin.listeners.add(fn)
        return { remove: async () => void (plugin.listeners.delete(fn), plugin.removed++) }
      },
    }),
  }
})

function fakeWin() {
  const handlers = new Map<string, Set<() => void>>()
  const win = {
    navigator: { onLine: true },
    addEventListener: (t: string, h: () => void) => (handlers.get(t) ?? handlers.set(t, new Set()).get(t))!.add(h),
    removeEventListener: (t: string, h: () => void) => handlers.get(t)?.delete(h),
  }
  return { win: win as unknown as Window, set: (online: boolean) => { win.navigator.onLine = online; handlers.get(online ? 'online' : 'offline')?.forEach((h) => h()) } }
}

const makers: [string, () => { port: NetworkPort; go: (online: boolean) => void }][] = [
  ['fake', () => { const f = new FakeNetwork(); return { port: f, go: (online) => f.set({ online, type: online ? 'wifi' : 'none' }) } }],
  ['browser', () => { const w = fakeWin(); return { port: createBrowserNetwork(w.win), go: w.set } }],
  ['phone', () => ({ port: createPhoneNetwork(), go: (online) => plugin.listeners.forEach((l) => l({ connected: online, connectionType: online ? 'wifi' : 'none' })) })],
]

describe.each(makers)('NetworkPort contract: %s', (_n, make) => {
  it('AU-ADAPT-60 a change reaches the listener until it is cancelled, and status reads the current state [REQ-05]', async () => {
    const { port, go } = make()
    expect((await port.status()).online).toBe(true)
    const seen: NetStatus[] = []
    const stop = port.onChange((s) => seen.push(s))
    await vi.waitFor(() => {
      go(false)
      expect(seen.length).toBeGreaterThan(0)
    })
    expect(seen[0]?.online).toBe(false)
    stop()
    await Promise.resolve()
    const n = seen.length
    go(true)
    expect(seen).toHaveLength(n)
  })
})

describe('NetworkPort details', () => {
  it('AU-ADAPT-61 a connection type outside the known four is reported as unknown [REQ-05]', () => {
    expect(toNetStatus({ connected: true, connectionType: 'bluetooth' })).toEqual({ online: true, type: 'unknown' })
    expect(toNetStatus({ connected: false, connectionType: 'none' })).toEqual({ online: false, type: 'none' })
  })

  it('AU-ADAPT-62 cancelling the phone listener removes the native handle [REQ-05]', async () => {
    plugin.removed = 0
    const stop = createPhoneNetwork().onChange(() => undefined)
    await vi.waitFor(() => expect(plugin.listeners.size).toBeGreaterThan(0))
    stop()
    await vi.waitFor(() => expect(plugin.removed).toBe(1))
  })

  it('AU-ADAPT-63 the fake can be told to fail [REQ-05]', async () => {
    const f = new FakeNetwork()
    f.setFailing(true)
    await expect(f.status()).rejects.toThrow()
  })
})
