// The comments of one place for the card's Comments section (comments.md sections 2.6 and 3.3): the person's own on that
// place from the phone (every state, offline too), and, when the card shows the place online while comments are on, other
// people's from E46, asked once and kept ten minutes in memory, with those reported here and those of a hidden person left
// out. Opening a place that holds own comments asks for news of them (E47, at most once a minute). The card also sends
// then the reports made with no connection, of comments and of photos together. With comments off or never said, `on` is
// false and the section is not drawn; nothing is asked. Nothing here draws anything: the screens of step 6 do.
import { computed, inject, onScopeDispose, ref, watch } from 'vue'
import type { ComputedRef, Ref } from 'vue'
import type { MyCommentRow } from '@rocks/core/ports'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
import { usePeopleCommentsStore } from '~/stores/peopleComments'
import { usePeoplePhotosStore } from '~/stores/peoplePhotos'
import { useSettingsStore } from '~/stores/settings'
import { cardComments, type CardCommentsView } from './peopleComments'

export interface PeopleCommentsView {
  /** Comments are on and there is a server to ask: the section is drawn. */
  on: ComputedRef<boolean>
  /** The person's own comments on the place, newest first, as the phone holds them. */
  own: Readonly<Ref<readonly MyCommentRow[]>>
  /** What the section shows (comments.md 3.3); null while comments are off. */
  view: ComputedRef<CardCommentsView | null>
  /** comment.retry after comment.failed. */
  retry(): void
  /** Reads the own comments again (after Add a comment, Remove, Send again). */
  reloadOwn(): Promise<void>
}

export function usePeopleComments(o: { placeId: () => string; online: () => boolean; sendQueued?: boolean }): PeopleCommentsView {
  const access = inject(ACCOUNT_ACCESS_KEY, null)
  const store = usePeopleCommentsStore()
  const settings = useSettingsStore()
  const on = computed(() => access !== null && access.commentsOn.value && access.api !== null)
  const own = ref<readonly MyCommentRow[]>([])

  let reading = 0
  async function reloadOwn(): Promise<void> {
    const outbox = access?.comments ?? null
    const id = o.placeId()
    const n = ++reading
    const rows = outbox === null || id === '' ? [] : await outbox.forPlace(id)
    if (n === reading) own.value = rows
  }
  const stop = access?.comments?.subscribe(() => void reloadOwn())
  onScopeDispose(() => stop?.())

  watch(
    [o.placeId, on, o.online, () => access?.signedIn.value],
    async ([id, isOn, online]) => {
      await reloadOwn()
      if (!isOn) {
        store.forget()
        return
      }
      const api = access?.api
      if (!online || id === '' || !api) return
      void store.load(id, api)
      // the reports of comments made offline, and of photos while photos are on (comments.md 3.4)
      if (o.sendQueued === true) void usePeoplePhotosStore().sendQueued({ comments: api.comments, ...(access?.photosOn.value === true ? { photos: api.photos } : {}) })
      // a place holding own comments: their news is asked for (comments.md 3.2)
      if (own.value.length > 0) access?.comments?.askForNews()
    },
    { immediate: true },
  )

  const view = computed<CardCommentsView | null>(() => {
    if (!on.value) return null
    const id = o.placeId()
    const answer = store.byPlace.get(id) ?? null
    const mode = !o.online() ? 'offline' : store.failed.has(id) ? 'failed' : answer !== null ? 'answered' : 'loading'
    return cardComments({ own: own.value, answer: mode === 'answered' ? answer : null, mode, hidden: settings.hidden })
  })

  function retry(): void {
    const api = access?.api
    const id = o.placeId()
    if (api && id !== '' && o.online()) void store.retry(id, api)
  }

  return { on, own, view, retry, reloadOwn }
}
