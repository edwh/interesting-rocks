// People's accepted photos of the places the card has shown (photos.md section 6.7): the reactive copy of what E33 answered,
// kept in memory only (ten minutes a place, lib/photos/peoplePhotos.ts), and the reports of photos waiting to be sent. Thin:
// the rules are lib/photos. The API is handed in by the screen (the account side is the screen's to read).
import { shallowRef } from 'vue'
import { defineStore } from 'pinia'
import type { ServerApi } from '@rocks/core/server'
import { useServices } from '~/composables/useServices'
import { flagId } from '~/lib/photos/hidden'
import { PeoplePhotoCache, sendFlag, type PeoplePhoto } from '~/lib/photos/peoplePhotos'
import { useSettingsStore } from './settings'

type PhotosApi = Pick<ServerApi, 'photos'>

export const usePeoplePhotosStore = defineStore('peoplePhotos', () => {
  const { clock, log } = useServices()
  /** E33's answer per place, as last read; a place not asked about, or whose asking failed, is absent. */
  const byPlace = shallowRef<ReadonlyMap<string, readonly PeoplePhoto[]>>(new Map())
  let api: PhotosApi | null = null
  const cache = new PeoplePhotoCache({ api: () => api, clock, log })

  /** Asks E33 for the place unless the answer kept is under ten minutes old. */
  async function load(placeId: string, from: PhotosApi): Promise<void> {
    api = from
    const photos = await cache.load(placeId)
    if (photos !== null && byPlace.value.get(placeId) !== photos) byPlace.value = new Map(byPlace.value).set(placeId, photos)
  }

  /** Photos were switched off, or the server changed: nothing of the old answers is shown again. */
  function forget(): void {
    cache.clear()
    if (byPlace.value.size > 0) byPlace.value = new Map()
  }

  let sending = false
  /**
   * Sends the reports made with no connection, of photos and of comments together (comments.md 3.4), oldest first; stops at
   * the first that must wait. The card of either kind calls this when it opens online, handing in the halves of the API whose
   * feature is on: a report of the other kind is left for later (a 404 while that feature is off would drop it). One run at a
   * time.
   */
  async function sendQueued(from: Partial<Pick<ServerApi, 'photos' | 'comments'>>): Promise<void> {
    const settings = useSettingsStore()
    if (sending || settings.hidden.flags.length === 0) return
    sending = true
    const done: string[] = []
    try {
      for (const f of settings.hidden.flags) {
        if (f.kind === 'comment' ? from.comments === undefined : from.photos === undefined) continue
        if ((await sendFlag(from, f)) === 'later') break
        done.push(flagId(f))
      }
    } finally {
      sending = false
      await settings.flagsDone(done)
    }
    if (done.length > 0) log.info('photos', `${done.length} reports made offline were sent`)
  }

  return { byPlace, load, forget, sendQueued }
})
