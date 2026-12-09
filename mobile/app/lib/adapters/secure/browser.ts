import type { Prefs, SecureStore } from '@rocks/core/ports'

/**
 * The browser has no keystore: secrets live in Prefs under `ir.secret.<key>`. For tests and the web build only;
 * the phone uses the platform keystore.
 */
export function createBrowserSecureStore(prefs: Prefs): SecureStore {
  const name = (key: string) => `ir.secret.${key}`
  return {
    async get(key: string): Promise<string | null> {
      const v = await prefs.get<string | null>(name(key), null)
      return typeof v === 'string' ? v : null
    },
    async set(key: string, value: string): Promise<void> {
      await prefs.set(name(key), value)
    },
    async remove(key: string): Promise<void> {
      await prefs.remove(name(key))
    },
  }
}
