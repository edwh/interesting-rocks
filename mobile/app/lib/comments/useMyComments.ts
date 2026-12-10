// The person's own comments for My reports' Comments tab (comments.md 2.6 and 2.8, ux.md S-13 "Comments"): every comment of the
// account in a state they can see, newest first, read again whenever the comment outbox changes; whether each place is still in
// the data (a row whose place has gone says so and opens nothing); news asked for when the tab opens; Remove with its question.
// Read whether comments are on or not: comments already on the phone stay listed.
import { inject, onBeforeUnmount, ref, shallowRef } from 'vue'
import { commentRemoveBody } from '@rocks/core/comments'
import type { MyCommentRow } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import { SERVICES_KEY } from '~/composables/useServices'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
import { useBrowseStore } from '~/lib/list/browse'
import { useUiStore } from '~/stores/ui'

export function useMyComments() {
  const access = inject(ACCOUNT_ACCESS_KEY, null)
  const services = inject(SERVICES_KEY, null)
  const warn = (m: string, e: unknown): void => services?.log.warn('comments', m, { error: e instanceof Error ? e.name : 'error' })
  const browse = useBrowseStore()
  const rows = shallowRef<MyCommentRow[]>([])
  /** Place ids no longer in the data; empty when the data cannot be asked (then every row opens). */
  const gone = ref<ReadonlySet<string>>(new Set())
  let stop: (() => void) | null = null
  let ended = false
  let seq = 0

  async function placesGone(list: readonly MyCommentRow[]): Promise<Set<string>> {
    const store = browse.source?.places() ?? null
    const ids = [...new Set(list.map((r) => r.placeId))]
    if (store === null || ids.length === 0) return new Set()
    try {
      const found = new Set((await store.byIds(ids)).map((p) => p.id))
      return new Set(ids.filter((id) => !found.has(id)))
    } catch (e) {
      warn('the places of comments could not be read', e)
      return new Set()
    }
  }

  async function load(): Promise<void> {
    const outbox = access?.comments ?? null
    const n = ++seq
    if (outbox === null) {
      rows.value = []
      return
    }
    if (stop === null) stop = outbox.subscribe(() => void load())
    try {
      const next = await outbox.mine()
      const g = await placesGone(next)
      if (ended || n !== seq) return
      rows.value = next
      gone.value = g
    } catch (e) {
      warn('the comments could not be read', e)
    }
  }

  /** The tab opened: news of the comments from the server (at most once a minute; the outbox keeps that rule). */
  function askForNews(): void {
    access?.comments?.askForNews()
  }

  /** "Remove this comment": asks (not sent: from the phone; sent: from the server too), removes, says so. */
  async function remove(row: MyCommentRow): Promise<void> {
    const outbox = access?.comments
    if (!outbox) return
    const ui = useUiStore()
    const answer = await ui.confirm({
      title: t('comment.remove_title'),
      body: t(commentRemoveBody(row)),
      confirmLabel: t('comment.remove_yes'),
      cancelLabel: t('comment.remove_no'),
      destructive: true,
    })
    if (answer !== 'confirm') return
    try {
      if ((await outbox.remove(row.clientId)) === null) return
      await load()
      ui.toast(t('comment.removed'))
    } catch (e) {
      warn('a comment could not be removed', e)
      ui.toast(t('error.unknown'))
    }
  }

  void load()
  onBeforeUnmount(() => {
    ended = true
    stop?.()
  })

  return { rows, gone, load, remove, askForNews }
}
