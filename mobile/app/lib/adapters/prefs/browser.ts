import type { Prefs } from '@rocks/core/ports'

/** The prefix the Preferences plugin uses in the browser, so a web build and a phone build keep keys alike. */
export const WEB_PREFIX = 'CapacitorStorage.'

function checkKey(key: string): void {
  if (!key.startsWith('ir.')) throw new Error(`Prefs: key "${key}" must start with "ir."`)
}

/** localStorage under the plugin's own key names (the plugin falls back to the same place). */
export function createBrowserPrefs(storage: Storage = globalThis.localStorage): Prefs {
  return {
    async get<T>(key: string, fallback: T): Promise<T> {
      try {
        const raw = storage.getItem(WEB_PREFIX + key)
        if (raw === null) return fallback
        return JSON.parse(raw) as T
      } catch {
        return fallback
      }
    },
    async set(key: string, value: unknown): Promise<void> {
      checkKey(key)
      storage.setItem(WEB_PREFIX + key, JSON.stringify(value))
    },
    async remove(key: string): Promise<void> {
      checkKey(key)
      storage.removeItem(WEB_PREFIX + key)
    },
  }
}
