<script setup lang="ts">
// The place card's Comments section (ux.md S-08 "Comments", comments.md sections 2 and 3.3), after Recent visits; drawn only
// while the server's features.comments is on and there is a server (usePeopleComments' `on`). The person's own comments in
// every state, then other people's when online (newest day first, at most 20), with the more, none, loading, failed (Try
// again) and offline lines, the licence line linked to the deed under any comment shared under it, and "Add a comment" last.
// Remove asks first (comment.remove_*); Report opens the report layer for that comment (LAYER.FLAG, S-09); Send again goes
// through the agreement and sends the same words with a new id. After Send, or from a row of My reports, the card scrolls to
// the comment or to the section (commentsFocus).
import { nextTick, ref, watch } from 'vue'
import { commentRemoveBody } from '@rocks/core/comments'
import { LAYER } from '@rocks/core/nav'
import type { MyCommentRow } from '@rocks/core/ports'
import { newReportId, reasonWords } from '@rocks/core/reports'
import { t } from '@rocks/core/text'
import ExtLink from '~/components/place/ExtLink.vue'
import { useServices } from '~/composables/useServices'
import { useAccountAccess } from '~/lib/account/access'
import { askCommentAgreement, commentsFocus, startAddComment, type CommentPlace } from '~/lib/comments/addComment'
import { MAX_PEOPLE_COMMENTS, type CardComment, type PeopleComment } from '~/lib/comments/peopleComments'
import { usePeopleComments } from '~/lib/comments/usePeopleComments'
import { usePeopleCommentsStore } from '~/stores/peopleComments'
import { useUiStore } from '~/stores/ui'
import CommentItem from './CommentItem.vue'

/** The licence deed (decision I-48: comments are shared under CC BY-SA 4.0, as photos). */
const LICENCE_DEED = 'https://creativecommons.org/licenses/by-sa/4.0/'

const props = defineProps<{ placeId: string; place: CommentPlace | null; online: boolean }>()
const emit = defineEmits<{ reveal: [] }>()

const { clock, log, prefs } = useServices()
const access = useAccountAccess()
const ui = useUiStore()
const people = usePeopleComments({ placeId: () => props.placeId, online: () => props.online, sendQueued: true })
const root = ref<HTMLElement | null>(null)

const keyOf = (i: CardComment): string => (i.kind === 'own' ? `own:${i.row.clientId}` : `people:${i.comment.key}`)
const rowOf = (i: CardComment): MyCommentRow | null => (i.kind === 'own' ? i.row : i.mine)

function report(c: PeopleComment): void {
  ui.openLayer(LAYER.FLAG, { key: `comment:${c.key}`, props: { topic: 'comment', commentKey: c.key, author: c.author } })
}

/** `key`: the server's key of the comment as drawn (an own one E46 returned, matched even before the row has its key). */
async function remove(row: MyCommentRow, key: string | null = row.serverKey): Promise<void> {
  const answer = await ui.confirm({
    title: t('comment.remove_title'),
    body: t(commentRemoveBody(row)),
    confirmLabel: t('comment.remove_yes'),
    cancelLabel: t('comment.remove_no'),
    destructive: true,
  })
  if (answer !== 'confirm') return
  try {
    if ((await access.comments?.remove(row.clientId)) == null) return
    // an accepted one is also in the server's list kept for the card: it goes from there too, so it is not shown as another's
    if (key !== null) usePeopleCommentsStore().drop(props.placeId, key)
    await people.reloadOwn()
    ui.toast(t('comment.removed'))
  } catch (e) {
    log.warn('comments', 'a comment could not be removed', { error: e instanceof Error ? e.name : 'error' })
    ui.toast(t('error.unknown'))
  }
}

async function sendAgain(row: MyCommentRow): Promise<void> {
  const outbox = access.comments
  if (outbox === null) return
  const agreement = await askCommentAgreement(ui, props.placeId)
  if (agreement === null) return
  const r = await outbox.sendAgain(row.clientId, { id: newReportId(clock.now(), Math.random), credit: agreement.name, agreement: { version: agreement.version, atMs: agreement.atMs } })
  if (!r.ok) {
    log.info('comments', 'a comment could not be sent again', { field: r.field, reason: r.reason })
    ui.toast(t('comment_add.err.invalid', { reason: reasonWords(r.reason) }))
    return
  }
  await people.reloadOwn()
}

function add(): void {
  if (props.place === null) return
  void startAddComment({ ui, access, prefs }, props.place)
}

// ---- the scroll to the new comment, or to the section ----
watch(
  [commentsFocus, () => people.own.value, root],
  async ([f]) => {
    if (f === null || f.placeId !== props.placeId || root.value === null) return
    await nextTick()
    const el = f.clientId === undefined ? root.value : root.value.querySelector<HTMLElement>(`[data-comment-id="${CSS.escape(f.clientId)}"]`)
    if (el === null || root.value === null) return
    commentsFocus.value = null
    emit('reveal')
    el.scrollIntoView?.({ block: f.clientId === undefined ? 'start' : 'center' })
  },
  { immediate: true, flush: 'post' },
)
</script>

<template>
  <section v-if="people.on.value && people.view.value" ref="root" class="comments" data-testid="card-comments" aria-labelledby="card-comments-head">
    <h3 id="card-comments-head" class="head">{{ t('comment.head') }}</h3>
    <ul v-if="people.view.value.items.length" class="list">
      <CommentItem
        v-for="i in people.view.value.items"
        :key="keyOf(i)"
        :item="i"
        @report="i.kind === 'people' && report(i.comment)"
        @remove="rowOf(i) && remove(rowOf(i)!, i.kind === 'people' ? i.comment.key : rowOf(i)!.serverKey)"
        @send-again="rowOf(i) && sendAgain(rowOf(i)!)"
      />
    </ul>
    <p v-if="people.view.value.mode === 'loading'" class="line" role="status" data-testid="comments-loading">{{ t('comment.loading') }}</p>
    <div v-else-if="people.view.value.mode === 'failed'" class="failed">
      <p class="line" data-testid="comments-failed">{{ t('comment.failed') }}</p>
      <button type="button" class="link" data-testid="comments-retry" @click="people.retry()">{{ t('comment.retry') }}</button>
    </div>
    <p v-else-if="people.view.value.mode === 'offline'" class="line" data-testid="comments-offline">{{ t('comment.offline') }}</p>
    <p v-if="people.view.value.none" class="line" data-testid="comments-none">{{ t('comment.none') }}</p>
    <p v-if="people.view.value.more" class="line" data-testid="comments-more">{{ t('comment.more', { n: MAX_PEOPLE_COMMENTS }) }}</p>
    <p v-if="people.view.value.licence" class="licence">
      <ExtLink :href="LICENCE_DEED" data-testid="comments-licence">{{ t('comment.licence') }}</ExtLink>
    </p>
    <button type="button" class="add" data-testid="comments-add" @click="add">{{ t('comment.add') }}</button>
  </section>
</template>

<style scoped>
.comments { margin: 0 0 var(--s-6); scroll-margin-top: var(--s-6); }
.head {
  margin: 0 0 var(--s-1); text-transform: uppercase; letter-spacing: var(--ls-label); font-size: var(--fs-label); color: var(--muted); font-weight: 600;
}
.list { margin: 0; padding: 0; }
.line { margin: var(--s-3) 0 0; color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.failed { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--s-2); margin-top: var(--s-3); }
.failed .line { margin: 0; }
.licence { margin: var(--s-3) 0 0; font-size: var(--fs-small); }
.link { border: 0; background: transparent; color: var(--ink); text-decoration: underline; min-height: var(--target); padding: 0 var(--s-2); font: inherit; }
.add {
  width: 100%; margin-top: var(--s-3); min-height: var(--target); padding: 0 var(--s-5); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: var(--panel); color: var(--ink); font: inherit; font-weight: 600;
}
</style>
