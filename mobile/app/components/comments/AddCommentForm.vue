<script setup lang="ts">
// Add a comment, the form (ux.md S-27, comments.md section 2 step 4), drawn from props: the place it is about, one multi-line
// field with its label and placeholder, the counter (comment_add.left under 100 left, .over when over, and Send disabled), the
// hint under the field, "Write a little more." or the reason after a Send that cannot go, the public line with the credit
// name, and Send. The public line and Send stay at the foot of what shows, so they are reachable with the keyboard up. The
// text is plain: nothing in it is ever made a link or formatted. It emits and never writes.
import { computed, useId } from 'vue'
import { commentCharsLeft } from '@rocks/core/comments'
import { t } from '@rocks/core/text'

/** The counter shows once fewer than this many are left (ux.md S-27 "The text"). */
const COUNTER_FROM = 100

const props = withDefaults(
  defineProps<{ placeName: string; text: string; credit: string; busy?: boolean; short?: boolean; error?: string | null }>(),
  { busy: false, short: false, error: null },
)
const emit = defineEmits<{ 'update:text': [text: string]; send: [] }>()

const uid = useId()
const left = computed(() => commentCharsLeft(props.text))
const counter = computed(() => (left.value >= COUNTER_FROM ? null : left.value >= 0 ? t('comment_add.left', { n: left.value }) : t('comment_add.over', { n: -left.value })))
const over = computed(() => left.value < 0)
</script>

<template>
  <form class="add" data-testid="comment-add-form" @submit.prevent="emit('send')">
    <p class="about" data-testid="comment-add-about">{{ t('comment_add.about', { place: placeName }) }}</p>
    <label class="label" :for="`${uid}-text`" data-testid="comment-add-label">{{ t('comment_add.label') }}</label>
    <textarea
      :id="`${uid}-text`"
      class="text"
      :value="text"
      rows="6"
      dir="auto"
      autocapitalize="sentences"
      :placeholder="t('comment_add.placeholder')"
      :aria-describedby="`${uid}-hint ${uid}-counter`"
      :aria-invalid="short || over || error !== null"
      data-testid="comment-add-text"
      @input="emit('update:text', ($event.target as HTMLTextAreaElement).value)"
    />
    <p :id="`${uid}-counter`" class="counter" :class="{ over }" aria-live="polite">
      <span v-if="counter" data-testid="comment-add-counter">{{ counter }}</span>
    </p>
    <p v-if="short" class="warn" role="alert" data-testid="comment-add-short">{{ t('comment_add.short') }}</p>
    <p v-if="error" class="warn" role="alert" data-testid="comment-add-error">{{ error }}</p>
    <p :id="`${uid}-hint`" class="hint" data-testid="comment-add-hint">{{ t('comment_add.hint') }}</p>
    <div class="foot">
      <p class="public" data-testid="comment-add-public">{{ t('comment_add.public', { name: credit }) }}</p>
      <button type="submit" class="primary" data-testid="comment-add-send" :disabled="busy || over">{{ t('comment_add.send') }}</button>
    </div>
  </form>
</template>

<style scoped>
.add { display: flex; flex-direction: column; gap: var(--s-2); min-height: 100%; }
.add p { margin: 0; }
.about { color: var(--muted); font-size: var(--fs-small); }
.label { font-weight: 600; margin-top: var(--s-2); }
.text {
  font: inherit; line-height: var(--lh-body); padding: var(--s-3); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: var(--panel); color: var(--ink); resize: vertical; min-height: 7.5em; white-space: pre-wrap;
}
.counter { min-height: 1.2em; text-align: right; color: var(--muted); font-size: var(--fs-small); }
.counter.over { color: var(--limited-text); font-weight: 600; }
.warn { color: var(--limited-text); font-size: var(--fs-small); }
.hint { color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
/* stays in view at the foot of the layer's scrolling body, above the keyboard */
.foot {
  position: sticky; bottom: 0; margin-top: auto; padding: var(--s-3) 0; display: flex; flex-direction: column; gap: var(--s-3);
  background: var(--panel);
}
.public { font-size: var(--fs-small); line-height: var(--lh-small); }
.primary {
  width: 100%; min-height: var(--target); border: 0; border-radius: var(--r-ctl); background: var(--ink); color: var(--panel); font: inherit;
  font-weight: 600;
}
.primary:disabled { opacity: 0.5; }
</style>
