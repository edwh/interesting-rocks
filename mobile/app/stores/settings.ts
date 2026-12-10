// The person's settings (architecture.md 5.2). Thin: the rules (defaults, merging, the look) are lib/settings.ts.
// A change is applied at once and written behind it; a failed write is logged and the value stays for this run.
// It also holds what this phone hides of people's photos and comments (photos.md section 9.2, comments.md 3.4; the rules
// are lib/photos/hidden.ts), kept under a key of its own.
import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { useServices } from '~/composables/useServices'
import { DEFAULT_SETTINGS, applyToDocument, loadSettings, saveSettings } from '~/lib/settings'
import type { Settings } from '~/lib/settings'
import {
  HIDDEN_PREF,
  dropFlags,
  emptyHidden,
  hideAuthor,
  hideComment as hideCommentKey,
  hidePhoto,
  queueFlag,
  readHidden,
  unhideAuthors,
  type HiddenPhotos,
  type QueuedFlag,
} from '~/lib/photos/hidden'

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
    await loadHidden()
  }

  function change<K extends keyof Omit<Settings, 'v'>>(c: { key: K; value: Settings[K] }): void {
    values.value = { ...values.value, [c.key]: c.value }
    apply()
    const snapshot = values.value
    writes = writes
      .then(() => saveSettings(prefs, snapshot))
      .catch((e: unknown) => log.warn('settings', 'could not save settings', { error: e instanceof Error ? e.message : String(e) }))
  }

  // ---- people's photos hidden on this phone (photos.md 9.2) ----
  const hidden = ref<HiddenPhotos>(emptyHidden())
  /** How many people's photos are hidden here (the Settings row). */
  const hiddenPeople = computed(() => hidden.value.authors.length)

  async function loadHidden(): Promise<void> {
    try {
      // a change made before the read (a report on the first card) is kept with what was there
      const kept = readHidden(await prefs.get<unknown>(HIDDEN_PREF, null))
      const now = hidden.value
      let merged = kept
      for (const k of now.photos) merged = hidePhoto(merged, k)
      for (const k of now.comments) merged = hideCommentKey(merged, k)
      for (const a of now.authors) merged = hideAuthor(merged, a)
      for (const f of now.flags) merged = queueFlag(merged, f)
      hidden.value = merged
    } catch (e) {
      log.warn('settings', 'hidden photos could not be read', { error: e instanceof Error ? e.message : String(e) })
    }
  }

  function setHidden(next: HiddenPhotos): Promise<void> {
    hidden.value = next
    writes = writes
      .then(() => prefs.set(HIDDEN_PREF, next))
      .catch((e: unknown) => log.warn('settings', 'hidden photos could not be kept', { error: e instanceof Error ? e.message : String(e) }))
    return writes
  }

  /** A photo reported here: hidden at once; with `author`, that person's photos too; with `queue`, the report waits to be sent. */
  function hide(o: { key: string; author?: string; queue?: QueuedFlag }): Promise<void> {
    let h = hidePhoto(hidden.value, o.key)
    if (o.author !== undefined) h = hideAuthor(h, o.author)
    if (o.queue !== undefined) h = queueFlag(h, o.queue)
    return setHidden(h)
  }
  /**
   * A comment reported here (comments.md 3.4): hidden at once; with `author`, that person's photos and comments too; with
   * `queue` (a report of kind 'comment'), the report waits to be sent with the queued reports of photos.
   */
  function hideComment(o: { key: string; author?: string; queue?: QueuedFlag }): Promise<void> {
    let h = hideCommentKey(hidden.value, o.key)
    if (o.author !== undefined) h = hideAuthor(h, o.author)
    if (o.queue !== undefined) h = queueFlag(h, o.queue)
    return setHidden(h)
  }
  /** "Show them again". */
  const unhide = (): Promise<void> => setHidden(unhideAuthors(hidden.value))
  /** Reports that have gone (or never will), by flagId (a photo's report by its key, a comment's by `comment:` and its key). */
  const flagsDone = (ids: readonly string[]): Promise<void> => (ids.length === 0 ? Promise.resolve() : setHidden(dropFlags(hidden.value, ids)))

  /** Resolves when every write started so far has finished (tests, and the app going to the background). */
  function settled(): Promise<void> {
    return writes
  }

  return { values, loaded, units, welcomeSeen, load, change, settled, hidden, hiddenPeople, loadHidden, hide, hideComment, unhide, flagsDone }
})
