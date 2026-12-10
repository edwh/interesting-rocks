// Other people's comments on the places the card has shown (comments.md section 3.3, decision I-52): the reactive copy of
// what E46 answered, kept in memory only (ten minutes a place, lib/comments/peopleComments.ts), and whether the asking of a
// place is going or failed. Nothing of it is written to the phone. Thin: the rules are lib/comments. The API is handed in
// by the screen (the account side is the screen's to read).
import { shallowRef } from 'vue'
import { defineStore } from 'pinia'
import type { ServerApi } from '@rocks/core/server'
import { useServices } from '~/composables/useServices'
import { PeopleCommentCache, type PlaceComments } from '~/lib/comments/peopleComments'

type CommentsApi = Pick<ServerApi, 'comments'>

export const usePeopleCommentsStore = defineStore('peopleComments', () => {
  const { clock, log } = useServices()
  /** E46's answer per place, as last read; a place not asked about, or whose asking failed, is absent. */
  const byPlace = shallowRef<ReadonlyMap<string, PlaceComments>>(new Map())
  /** Places being asked about now, and places whose last asking failed. */
  const asking = shallowRef<ReadonlySet<string>>(new Set())
  const failed = shallowRef<ReadonlySet<string>>(new Set())
  let api: CommentsApi | null = null
  const cache = new PeopleCommentCache({ api: () => api, clock, log })

  const withOut = (s: ReadonlySet<string>, id: string): ReadonlySet<string> => {
    if (!s.has(id)) return s
    const n = new Set(s)
    n.delete(id)
    return n
  }

  /** Asks E46 for the place unless the answer kept is under ten minutes old. */
  async function load(placeId: string, from: CommentsApi): Promise<void> {
    api = from
    if (cache.cached(placeId) === null) asking.value = new Set(asking.value).add(placeId)
    failed.value = withOut(failed.value, placeId)
    const answer = await cache.load(placeId)
    asking.value = withOut(asking.value, placeId)
    if (answer === null) {
      failed.value = new Set(failed.value).add(placeId)
      return
    }
    if (byPlace.value.get(placeId) !== answer) byPlace.value = new Map(byPlace.value).set(placeId, answer)
  }

  /** comment.retry: asks again at once. */
  function retry(placeId: string, from: CommentsApi): Promise<void> {
    cache.clear(placeId)
    return load(placeId, from)
  }

  /** The person removed their own accepted comment: it leaves the place's kept answer at once (comments.md 2.8). */
  function drop(placeId: string, key: string): void {
    const kept = cache.without(placeId, key)
    const shown = byPlace.value.get(placeId)
    if (shown === undefined) return
    byPlace.value = new Map(byPlace.value).set(placeId, kept ?? { ...shown, comments: shown.comments.filter((c) => c.key !== key) })
  }

  /** Comments were switched off, or the server changed: nothing of the old answers is shown again. */
  function forget(): void {
    cache.clear()
    if (byPlace.value.size > 0) byPlace.value = new Map()
    failed.value = new Set()
  }

  return { byPlace, asking, failed, load, retry, drop, forget }
})
