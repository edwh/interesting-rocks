import type { Prefs } from '@rocks/core/ports'

// A Capacitor plugin object answers every property, including `then`, so it is never the value of a promise:
// it travels inside a wrapper (architecture.md R10).
interface PreferencesPlugin {
  get(o: { key: string }): Promise<{ value: string | null }>
  set(o: { key: string; value: string }): Promise<void>
  remove(o: { key: string }): Promise<void>
}
async function load(): Promise<{ p: PreferencesPlugin }> {
  const m = await import('@capacitor/preferences')
  return { p: m.Preferences as unknown as PreferencesPlugin }
}

function checkKey(key: string): void {
  if (!key.startsWith('ir.')) throw new Error(`Prefs: key "${key}" must start with "ir."`)
}

export function createPhonePrefs(): Prefs {
  return {
    async get<T>(key: string, fallback: T): Promise<T> {
      try {
        const { p } = await load()
        const { value } = await p.get({ key })
        if (value === null || value === undefined) return fallback
        return JSON.parse(value) as T
      } catch {
        return fallback
      }
    },
    async set(key: string, value: unknown): Promise<void> {
      checkKey(key)
      const { p } = await load()
      await p.set({ key, value: JSON.stringify(value) })
    },
    async remove(key: string): Promise<void> {
      checkKey(key)
      const { p } = await load()
      await p.remove({ key })
    },
  }
}
