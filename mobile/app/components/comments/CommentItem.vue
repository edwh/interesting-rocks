<script setup lang="ts">
// One comment in the card's Comments section (ux.md S-08 "Comments", comments.md 2.6 and 3.3), drawn from props. Its text is
// always a plain text node, its line breaks kept and its direction its own: never v-html, never scanned for links. Under it
// the byline ({name}, {date}); then, for another person's, "Report this comment"; for the person's own, the state word, its
// explanation, Send again when the rules changed, and Remove; an own accepted one returned by the server is marked "Yours"
// with Remove. It emits and never writes.
import { computed } from 'vue'
import { commentStatus } from '@rocks/core/comments'
import { fmtDate } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import type { CardComment } from '~/lib/comments/peopleComments'

const props = defineProps<{ item: CardComment }>()
const emit = defineEmits<{ report: []; remove: []; 'send-again': [] }>()

const own = computed(() => (props.item.kind === 'own' ? props.item.row : null))
const mine = computed(() => (props.item.kind === 'people' ? props.item.mine : null))
const text = computed(() => (props.item.kind === 'own' ? props.item.row.text : props.item.comment.text))
const name = computed(() => (props.item.kind === 'own' ? props.item.row.credit : props.item.comment.credit))
const day = computed(() => (props.item.kind === 'own' ? props.item.row.day : props.item.comment.day))
const status = computed(() => (own.value === null ? null : commentStatus(own.value)))
/** The element the card scrolls to: the client id of an own comment, the server's key of another's. */
const anchor = computed(() => (own.value ?? mine.value)?.clientId ?? (props.item.kind === 'people' ? props.item.comment.key : ''))
</script>

<template>
  <li class="comment" :class="{ own: own !== null || mine !== null }" data-testid="comment" :data-comment-id="anchor" :data-state="status?.shown">
    <p class="text" dir="auto" data-testid="comment-text">{{ text }}</p>
    <p class="byline" data-testid="comment-byline">{{ t('comment.byline', { name, date: fmtDate(day, 'short') }) }}</p>
    <template v-if="status">
      <p class="state" :class="`s-${status.shown}`" data-testid="comment-state">{{ t(status.word.key, status.word.params) }}</p>
      <p v-if="status.explain" class="explain" data-testid="comment-explain">{{ t(status.explain.key, status.explain.params) }}</p>
    </template>
    <p v-else-if="mine" class="state" data-testid="comment-mine">{{ t('comment.mine') }}</p>
    <div class="btns">
      <button v-if="status?.action === 'send_again'" type="button" class="btn" data-testid="comment-send-again" @click="emit('send-again')">{{ t('comment.send_again') }}</button>
      <button v-if="own || mine" type="button" class="link danger" data-testid="comment-remove" @click="emit('remove')">{{ t('comment.remove') }}</button>
      <button v-else type="button" class="link" data-testid="comment-report" @click="emit('report')">{{ t('comment_flag.button') }}</button>
    </div>
  </li>
</template>

<style scoped>
.comment { list-style: none; padding: var(--s-3) 0; border-bottom: 1px solid var(--rule); }
.comment p { margin: 0; }
.own { border-left: 3px solid var(--edge); padding-left: var(--s-3); }
.text { white-space: pre-line; overflow-wrap: anywhere; font-size: var(--fs-body); line-height: var(--lh-body); }
.byline { margin-top: var(--s-1) !important; color: var(--muted); font-size: var(--fs-small); }
.state { margin-top: var(--s-2) !important; font-size: var(--fs-small); font-weight: 600; }
.s-failed, .s-rejected, .s-taken_down, .s-expired { color: var(--limited-text); }
.explain { font-size: var(--fs-small); line-height: var(--lh-small); color: var(--muted); }
.btns { display: flex; flex-wrap: wrap; gap: var(--s-3); align-items: center; }
.btn {
  min-height: var(--target); padding: 0 var(--s-5); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel);
  color: var(--ink); font: inherit;
}
.link {
  border: 0; background: transparent; color: var(--muted); text-decoration: underline; min-height: var(--target); padding: 0; font: inherit;
  font-size: var(--fs-small);
}
.link.danger { color: var(--danger); }
</style>
