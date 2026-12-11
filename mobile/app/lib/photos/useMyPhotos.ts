// The person's own photos of a place or of one visit log, for the place card ("Your photos of this place") and for a report
// in My reports (photos.md section 2 step 7, section 7): every state they can see, each with its status word and the line
// that explains it, and the picture to show (the phone's own copy, else the small copy kept or fetched from E31, else none:
// a grey tile). Read again whenever the photo outbox changes; news from the server (E30) is asked for once when shown.
// Nothing at all while the server has photos switched off. "Remove this photo" asks first (photo.remove_*).
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { MyPhotoRow } from '@rocks/core/ports'
import { AGREEMENT_PREF, photoRecordOf, photoStatus, type PhotoShown } from '@rocks/core/photos'
import { keptName } from '@rocks/core/comments'
import { t } from '@rocks/core/text'
import { SERVICES_KEY } from '~/composables/useServices'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
import { useUiStore } from '~/stores/ui'

export interface OwnPhotoView {
  id: string
  shown: PhotoShown
  /** The status word ("Waiting to be checked", "Sending… 40%"). */
  word: string
  /** The line under it, or null. */
  explain: string | null
  /** An object URL of the picture, or null while it loads or when there is none. */
  src: string | null
}

/** A place's, a visit log's, or one photo (`clientId`: the viewer). */
export type OwnPhotoFilter = { placeId?: string; reportClientId?: string; clientId?: string } | null

const canMakeUrls = (): boolean => typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'

export function useMyPhotos(filter: () => OwnPhotoFilter) {
  const access = inject(ACCOUNT_ACCESS_KEY, null)
  // a screen with no account side (a test of the row alone) shows no photos and needs nothing else
  const services = inject(SERVICES_KEY, null)
  const warn = (m: string, e: unknown): void => services?.log.warn('photos', m, { error: e instanceof Error ? e.name : 'error' })
  const on = computed(() => access?.photosOn.value === true)
  const rows = ref<MyPhotoRow[]>([])
  /** The rows have been read at least once (or there is nothing to read). */
  const loaded = ref(false)
  const urls = ref<Record<string, string | null>>({})
  let agreedName = ''
  let stop: (() => void) | null = null
  let gone = false

  async function picture(row: MyPhotoRow): Promise<void> {
    const photos = access?.photos
    if (!photos || row.clientId in urls.value) return
    urls.value = { ...urls.value, [row.clientId]: null }
    try {
      const data = await photos.picture(row)
      if (gone || data === null || !canMakeUrls()) return
      const blob = data instanceof Blob ? data : new Blob([await data.arrayBuffer()], { type: 'image/jpeg' })
      urls.value = { ...urls.value, [row.clientId]: URL.createObjectURL(blob) }
    } catch (e) {
      warn('a photo could not be shown', e)
    }
  }

  async function load(): Promise<void> {
    const photos = access?.photos
    const f = filter()
    if (!on.value || !photos || f === null) {
      rows.value = []
      loaded.value = true
      return
    }
    if (stop === null) stop = photos.subscribe(() => void load())
    let next: MyPhotoRow[]
    if (f.clientId !== undefined) {
      const one = await photos.one(f.clientId)
      next = one === null ? [] : [one]
    } else next = await photos.mine(f)
    if (gone) return
    rows.value = next
    loaded.value = true
    for (const r of next) void picture(r)
    // what is no longer listed lets its picture go
    const keep = new Set(next.map((r) => r.clientId))
    for (const [id, u] of Object.entries(urls.value)) {
      if (keep.has(id)) continue
      if (u !== null && canMakeUrls()) URL.revokeObjectURL(u)
      const rest = { ...urls.value }
      delete rest[id]
      urls.value = rest
    }
  }

  const items = computed<OwnPhotoView[]>(() =>
    rows.value.flatMap((r) => {
      const photos = access?.photos
      // the name the server holds the photo under (sent from another phone, or after a change of name), else the one it was sent
      // with, else this phone's agreement name
      const credit = r.credit ?? photoRecordOf(r)?.credit ?? agreedName
      const s = photoStatus(
        { state: r.state, serverState: r.serverState, reason: r.reason, lastError: r.lastError },
        { percent: photos?.progress(r.clientId) ?? 0, credit },
      )
      if (s === null) return []
      return [{ id: r.clientId, shown: s.shown, word: t(s.word.key, s.word.params), explain: s.explain ? t(s.explain.key, s.explain.params) : null, src: urls.value[r.clientId] ?? null }]
    }),
  )

  /** "Remove this photo": asks, then removes (unsent: from the phone; sent: a removal is queued) and says so. */
  async function remove(id: string): Promise<void> {
    const photos = access?.photos
    if (!photos) return
    const ui = useUiStore()
    const a = await ui.confirm({ title: t('photo.remove_title'), body: t('photo.remove_body'), confirmLabel: t('photo.remove_yes'), cancelLabel: t('photo.remove_no'), destructive: true })
    if (a !== 'confirm') return
    try {
      await photos.remove(id)
      ui.toast(t('photo.removed'))
    } catch (e) {
      warn('a photo could not be removed', e)
      ui.toast(t('error.unknown'))
    }
  }

  watch([on, () => JSON.stringify(filter())], () => void load(), { immediate: true })
  onMounted(() => {
    void services?.prefs
      .get<unknown>(AGREEMENT_PREF, null)
      .then((a) => {
        // the signed-in account's name only (review 4, A2): another account's, or one of no account, is not this person's
        agreedName = keptName(a, access?.accountId() ?? null) ?? ''
      })
      .catch(() => undefined)
    if (on.value) access?.photos?.askForNews()
  })
  onBeforeUnmount(() => {
    gone = true
    stop?.()
    if (canMakeUrls()) for (const u of Object.values(urls.value)) if (u !== null) URL.revokeObjectURL(u)
  })

  return { on, items, loaded, remove, reload: load }
}
