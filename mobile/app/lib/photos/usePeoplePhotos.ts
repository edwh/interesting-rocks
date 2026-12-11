// People's photos for the place card and the photo viewer (photos.md sections 6.7 and 7): asked of the server (E33) when the
// screen shows a place online while photos are on, and shown after the data's own, with those reported on this phone and
// those of a hidden author left out, and the person's own left out too ("Your photos" draws them; one never reports or
// hides oneself). Offline, or with photos off or never said, there are none and nothing is asked. The card also sends
// then the reports of photos made with no connection.
import { computed, inject, onScopeDispose, shallowRef, watch } from 'vue'
import type { ComputedRef } from 'vue'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
import { useServices } from '~/composables/useServices'
import type { CardPhoto } from '~/lib/place/card-model'
import { peopleCardPhotos } from '~/lib/place/card-model'
import { usePeoplePhotosStore } from '~/stores/peoplePhotos'
import { useSettingsStore } from '~/stores/settings'
import { visiblePeoplePhotos, withoutOwnPhotos } from './peoplePhotos'

export interface PeoplePhotosView {
  /** Photos are on and there is a server to ask. */
  on: ComputedRef<boolean>
  /** The photos to show after the data's own, in the card's form. */
  photos: ComputedRef<CardPhoto[]>
}

/** The server's page of the photo rules (photos.md 9.3), or null with no server address. */
export function rulesUrl(serverUrl: string): string | null {
  const s = serverUrl.trim()
  return s === '' ? null : `${s.replace(/\/+$/, '')}/rules`
}

export function usePeoplePhotos(o: { placeId: () => string; placeName: () => string; online: () => boolean; sendQueued?: boolean }): PeoplePhotosView {
  const access = inject(ACCOUNT_ACCESS_KEY, null)
  const { config } = useServices()
  const store = usePeoplePhotosStore()
  const settings = useSettingsStore()
  const on = computed(() => access !== null && access.photosOn.value && access.api !== null)

  // the person's own photos of the place, by the server's key: left out of people's (review 4)
  const ownKeys = shallowRef<ReadonlySet<string>>(new Set())
  let reading = 0
  async function reloadOwn(): Promise<void> {
    const outbox = access?.photos ?? null
    const id = o.placeId()
    const n = ++reading
    const keys = outbox === null || id === '' ? new Set<string>() : await outbox.ownKeys(id)
    if (n === reading) ownKeys.value = keys
  }
  const stop = access?.photos?.subscribe(() => void reloadOwn())
  onScopeDispose(() => stop?.())
  watch([o.placeId, on, () => access?.signedIn.value], () => void reloadOwn(), { immediate: true })

  watch(
    [o.placeId, on, o.online],
    ([id, isOn, online]) => {
      if (!isOn) {
        store.forget()
        return
      }
      const api = access?.api
      if (!online || id === '' || !api) return
      void store.load(id, api)
      // the reports of photos, and of comments while comments are on (comments.md 3.4)
      if (o.sendQueued === true) void store.sendQueued({ photos: api.photos, ...(access?.commentsOn.value === true ? { comments: api.comments } : {}) })
    },
    { immediate: true },
  )

  const photos = computed<CardPhoto[]>(() => {
    if (!on.value || !o.online()) return []
    const list = store.byPlace.get(o.placeId()) ?? []
    return peopleCardPhotos(visiblePeoplePhotos(withoutOwnPhotos(list, ownKeys.value), settings.hidden), { placeName: o.placeName(), rulesUrl: rulesUrl(config.serverUrl) })
  })
  return { on, photos }
}
