import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SecureStore } from '@rocks/core/ports'
import { FakePrefs } from '../prefs/fake'
import { createBrowserSecureStore } from './browser'
import { FakeSecureStore } from './fake'
import { createPhoneSecureStore } from './phone'

const store = vi.hoisted(() => new Map<string, string>())
const state = vi.hoisted(() => ({ unreadable: false }))
vi.mock('capacitor-secure-storage-plugin', async () => {
  const { pluginProxy } = await import('../testing')
  return {
    SecureStoragePlugin: pluginProxy({
      get: async ({ key }: { key: string }) => {
        if (state.unreadable || !store.has(key)) throw new Error('Item with given key does not exist')
        return { value: store.get(key) }
      },
      set: async ({ key, value }: { key: string; value: string }) => {
        store.set(key, value)
        return { value: true }
      },
      remove: async ({ key }: { key: string }) => {
        if (!store.has(key)) throw new Error('Item with given key does not exist')
        store.delete(key)
        return { value: true }
      },
    }),
  }
})

const makers: [string, () => SecureStore][] = [
  ['fake', () => new FakeSecureStore()],
  ['browser', () => createBrowserSecureStore(new FakePrefs())],
  ['phone', () => createPhoneSecureStore()],
]

beforeEach(() => {
  store.clear()
  state.unreadable = false
})

describe.each(makers)('SecureStore contract: %s', (_name, make) => {
  it('AU-ADAPT-20 a secret is read back, removed, and an absent key reads as null [REQ-14]', async () => {
    const s = make()
    expect(await s.get('ir.device.token')).toBeNull()
    await s.set('ir.device.token', 'abc')
    expect(await s.get('ir.device.token')).toBe('abc')
    await s.remove('ir.device.token')
    expect(await s.get('ir.device.token')).toBeNull()
  })

  it('AU-ADAPT-21 removing a key that was never set does not throw [REQ-14]', async () => {
    await expect(make().remove('ir.nothing')).resolves.toBeUndefined()
  })
})

describe('SecureStore unreadable keystore', () => {
  it('AU-ADAPT-22 an unreadable keystore reads as null on the phone, as for an absent key [REQ-14]', async () => {
    const s = createPhoneSecureStore()
    await s.set('ir.device.token', 'abc')
    state.unreadable = true
    expect(await s.get('ir.device.token')).toBeNull()
  })

  // a test of the fake alone, so it proves the test equipment (REQ-15), not privacy (review 2, TQ-07)
  it('AU-ADAPT-23 the fake can be told to fail: the next reads answer null and writes can reject [REQ-15]', async () => {
    const s = new FakeSecureStore()
    await s.set('ir.k', 'v')
    s.failNextGet(2)
    expect(await s.get('ir.k')).toBeNull()
    expect(await s.get('ir.k')).toBeNull()
    expect(await s.get('ir.k')).toBe('v')
    s.setFailing(true)
    await expect(s.set('ir.k', 'w')).rejects.toThrow()
  })
})
