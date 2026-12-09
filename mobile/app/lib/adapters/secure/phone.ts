import type { SecureStore } from '@rocks/core/ports'

interface SecurePlugin {
  get(o: { key: string }): Promise<{ value: string }>
  set(o: { key: string; value: string }): Promise<{ value: boolean }>
  remove(o: { key: string }): Promise<{ value: boolean }>
}
// The plugin object travels inside {p}, never as a promise's value (architecture.md R10).
async function load(): Promise<{ p: SecurePlugin }> {
  const m = await import('capacitor-secure-storage-plugin')
  return { p: m.SecureStoragePlugin as unknown as SecurePlugin }
}

/**
 * The plugin answers "does not exist" for a key never set AND for a keystore it cannot read, so this adapter
 * answers null for both. The caller (DeviceIdentity) decides what a null means (D-ARCH-10).
 */
export function createPhoneSecureStore(): SecureStore {
  return {
    async get(key: string): Promise<string | null> {
      try {
        const { p } = await load()
        const r = await p.get({ key })
        return typeof r.value === 'string' ? r.value : null
      } catch {
        return null
      }
    },
    async set(key: string, value: string): Promise<void> {
      const { p } = await load()
      await p.set({ key, value })
    },
    async remove(key: string): Promise<void> {
      try {
        const { p } = await load()
        await p.remove({ key })
      } catch {
        // removing a key that does not exist is not an error
      }
    },
  }
}
