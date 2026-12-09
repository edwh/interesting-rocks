// The person's settings (architecture.md 5.2). Thin: the rules (defaults, merging, the look) are lib/settings.ts.
// A change is applied at once and written behind it; a failed write is logged and the value stays for this run.
import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { useServices } from '~/composables/useServices'
import { DEFAULT_SETTINGS, applyToDocument, loadSettings, saveSettings } from '~/lib/settings'
import type { Settings } from '~/lib/settings'

/** Every settings key and its value type, as the Settings screen raises them. */
export type SettingsChange = { [K in keyof Omit<Settings, 'v'>]: { key: K; value: Settings[K] } }[keyof Omit<Settings, 'v'>]

export const useSettingsStore = defineStore('settings', () => {
  const { prefs, log, haptics } = useServices()
  const values = ref<Settings>({ ...DEFAULT_SETTINGS })
  const loaded = ref(false)
  /** Writes happen one after another, so a quick pair of changes never saves out of order. */
  let writes: Promise<void> = Promise.resolve()

  const units = computed(() => values.value.units)
  const welcomeSeen = computed(() => values.value.welcomeSeen)

  function apply(): void {
    haptics.setEnabled(values.value.haptics)
    if (typeof document !== 'undefined') applyToDocument(values.value, document.documentElement)
  }

  async function load(): Promise<void> {
    values.value = await loadSettings(prefs, log)
    loaded.value = true
    apply()
  }

  function change<K extends keyof Omit<Settings, 'v'>>(c: { key: K; value: Settings[K] }): void {
    values.value = { ...values.value, [c.key]: c.value }
    apply()
    const snapshot = values.value
    writes = writes
      .then(() => saveSettings(prefs, snapshot))
      .catch((e: unknown) => log.warn('settings', 'could not save settings', { error: e instanceof Error ? e.message : String(e) }))
  }

  /** Resolves when every write started so far has finished (tests, and the app going to the background). */
  function settled(): Promise<void> {
    return writes
  }

  return { values, loaded, units, welcomeSeen, load, change, settled }
})
