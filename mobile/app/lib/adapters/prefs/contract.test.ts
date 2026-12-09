import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Prefs } from '@rocks/core/ports'
import { pluginProxy } from '../testing'
import { createBrowserPrefs } from './browser'
import { FakePrefs } from './fake'
import { createPhonePrefs } from './phone'

const store = vi.hoisted(() => new Map<string, string>())
vi.mock('@capacitor/preferences', async () => {
  const { pluginProxy: proxy } = await import('../testing')
  return {
    Preferences: proxy({
      get: async ({ key }: { key: string }) => ({ value: store.get(key) ?? null }),
      set: async ({ key, value }: { key: string; value: string }) => void store.set(key, value),
      remove: async ({ key }: { key: string }) => void store.delete(key),
    }),
  }
})

const makers: [string, () => Prefs][] = [
  ['fake', () => new FakePrefs()],
  ['browser', () => createBrowserPrefs(globalThis.localStorage)],
  ['phone', () => createPhonePrefs()],
]

beforeEach(() => {
  store.clear()
  globalThis.localStorage.clear()
})

describe.each(makers)('Prefs contract: %s', (_name, make) => {
  it('AU-ADAPT-10 a value written is read back, and an absent key gives the fallback [REQ-15]', async () => {
    const p = make()
    await p.set('ir.a', { n: 1, list: ['x'] })
    expect(await p.get('ir.a', null)).toEqual({ n: 1, list: ['x'] })
    expect(await p.get('ir.missing', 'fb')).toBe('fb')
  })

  it('AU-ADAPT-11 remove deletes the key and a key outside the ir. prefix is refused [REQ-15]', async () => {
    const p = make()
    await p.set('ir.a', 1)
    await p.remove('ir.a')
    expect(await p.get('ir.a', 'gone')).toBe('gone')
    await expect(p.set('other', 1)).rejects.toThrow(/ir\./)
    await expect(p.remove('other')).rejects.toThrow(/ir\./)
  })
})

describe('Prefs corrupt values and failure switches', () => {
  it('AU-ADAPT-12 corrupt JSON in the browser store gives the fallback and never rejects [REQ-15]', async () => {
    globalThis.localStorage.setItem('CapacitorStorage.ir.bad', '{nope')
    expect(await createBrowserPrefs().get('ir.bad', 7)).toBe(7)
  })

  it('AU-ADAPT-13 corrupt JSON on the phone gives the fallback and never rejects [REQ-15]', async () => {
    store.set('ir.bad', '{nope')
    expect(await createPhonePrefs().get('ir.bad', 7)).toBe(7)
  })

  it('AU-ADAPT-14 the fake can be told to fail: reads give the fallback, writes reject [REQ-15]', async () => {
    const p = new FakePrefs()
    await p.set('ir.a', 1)
    p.setFailing(true)
    expect(await p.get('ir.a', 'fb')).toBe('fb')
    await expect(p.set('ir.a', 2)).rejects.toThrow()
  })

  it('AU-ADAPT-15 the phone adapter works against a plugin proxy that answers then, because it is never returned from a promise [REQ-15]', async () => {
    const proxy = pluginProxy({ marker: 1 })
    expect(typeof (proxy as unknown as { then: unknown }).then).toBe('function')
    const p = createPhonePrefs()
    await p.set('ir.k', 'v')
    expect(await p.get('ir.k', '')).toBe('v')
  })
})
