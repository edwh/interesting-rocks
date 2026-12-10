<script setup lang="ts">
// My reports' Comments tab (ux.md S-13 "Comments", comments.md 2.6), drawn from props: every comment of the person's, newest
// first, each row the place's name (with places.removed when it has left the data, and then the row opens nothing), the first
// line of the text (at most 80 characters, then "…"), the state word and the day, named by comment.row_sr; a tap opens the
// place's card at its Comments section; each row has Remove. With none, reports.comments_empty. The text is a plain text node.
// It emits and never writes.
import { commentFirstLine, commentPlaceOf, commentStatus } from '@rocks/core/comments'
import { fmtDate } from '@rocks/core/format'
import type { MyCommentRow } from '@rocks/core/ports'
import { t } from '@rocks/core/text'

defineProps<{ rows: readonly MyCommentRow[]; gone: ReadonlySet<string> }>()
const emit = defineEmits<{ open: [placeId: string]; remove: [row: MyCommentRow] }>()

const placeName = (r: MyCommentRow): string => commentPlaceOf(r)?.name ?? ''
const stateWord = (r: MyCommentRow): string => {
  const s = commentStatus(r)
  return s === null ? '' : t(s.word.key, s.word.params)
}
const day = (r: MyCommentRow): string => fmtDate(r.day, 'short')
</script>

<template>
  <div class="mine" data-testid="my-comments">
    <p v-if="rows.length === 0" class="empty" data-testid="my-comments-empty">{{ t('reports.comments_empty') }}</p>
    <ul v-else class="list">
      <li v-for="r in rows" :key="r.clientId" class="row" data-testid="my-comment" :data-comment-id="r.clientId">
        <button
          type="button"
          class="open"
          data-testid="my-comment-open"
          :disabled="gone.has(r.placeId)"
          :aria-label="t('comment.row_sr', { place: placeName(r), status: stateWord(r), date: day(r) })"
          @click="emit('open', r.placeId)"
        >
          <span class="top">
            <span class="name" data-testid="my-comment-place">{{ placeName(r) }}</span>
            <span class="state" data-testid="my-comment-state">{{ stateWord(r) }}</span>
          </span>
          <span v-if="gone.has(r.placeId)" class="gone" data-testid="my-comment-gone">{{ t('places.removed') }}</span>
          <span class="sub">
            <span class="text" dir="auto" data-testid="my-comment-text">{{ commentFirstLine(r.text) }}</span>
            <span class="date" data-testid="my-comment-date">{{ day(r) }}</span>
          </span>
        </button>
        <button type="button" class="remove" data-testid="my-comment-remove" @click="emit('remove', r)">{{ t('comment.remove') }}</button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.mine { display: flex; flex-direction: column; }
.empty { margin: var(--s-8) 0; }
.list { margin: 0; padding: 0; }
.row { list-style: none; padding: var(--s-3) 0; border-bottom: 1px solid var(--rule); }
.open {
  display: flex; flex-direction: column; gap: var(--s-1); width: 100%; min-height: var(--target); padding: var(--s-2) 0; border: 0;
  background: transparent; color: inherit; font: inherit; text-align: left;
}
.open:disabled { cursor: default; }
.top, .sub { display: flex; justify-content: space-between; gap: var(--s-3); align-items: baseline; width: 100%; }
.name { font-weight: 600; }
.state, .date { font-size: var(--fs-small); color: var(--muted); text-align: right; flex: none; }
.gone { font-size: var(--fs-small); color: var(--limited-text); }
.text { font-size: var(--fs-small); overflow-wrap: anywhere; }
.remove {
  border: 0; background: transparent; color: var(--danger); text-decoration: underline; min-height: var(--target); padding: 0; font: inherit;
  font-size: var(--fs-small);
}
</style>
