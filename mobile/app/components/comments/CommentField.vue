<script setup lang="ts">
// The comment's box in the visit flow (ux.md S-27, S-12a; comments.md section 2 step 4), drawn from props: the heading that
// labels it, one multi-line field with its placeholder, the counter (comment_add.left under 100 left, .over when over), the
// hint, "Please write a bit more." or the reason after a try that could not be saved, and the public line with the credit name
// once that is known (before the first comment the agreement asks for it). The text is plain: nothing in it is ever made a
// link or formatted. It emits and never writes.
import { computed, useId } from 'vue'
import { commentCharsLeft } from '@rocks/core/comments'
import { t } from '@rocks/core/text'

/** The counter shows once fewer than this many are left (ux.md S-27 "The text"). */
const COUNTER_FROM = 100

const props = withDefaults(defineProps<{ text: string; credit: string; short?: boolean; error?: string | null; title?: string }>(), { short: false, error: null, title: () => t('comment_add.title') })
const emit = defineEmits<{ 'update:text': [text: string] }>()

const uid = useId()
const left = computed(() => commentCharsLeft(props.text))
const over = computed(() => left.value < 0)
const counter = computed(() => (left.value >= COUNTER_FROM ? null : over.value ? t('comment_add.over', { n: -left.value }) : t('comment_add.left', { n: left.value })))
</script>

<template>
  <section class="field" data-testid="comment-add">
    <h3 class="head"><label :for="`${uid}-text`" data-testid="comment-add-label">{{ title }}</label></h3>
    <textarea
      :id="`${uid}-text`"
      class="text"
      :value="text"
      rows="3"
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
    <p v-if="credit" class="hint" data-testid="comment-add-public">{{ t('comment_add.public', { name: credit }) }}</p>
  </section>
</template>

<style scoped>
.field { display: flex; flex-direction: column; gap: var(--s-2); }
.field p { margin: 0; }
.head { margin: var(--s-3) 0 0; font-family: var(--serif); font-size: var(--fs-page-title); font-weight: 600; }
.text {
  font: inherit; line-height: var(--lh-body); padding: var(--s-3); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: var(--panel); color: var(--ink); resize: vertical; min-height: 5.5em; white-space: pre-wrap;
  /* room for the step's button, which stays at the foot of the page, when the phone brings the box into view */
  scroll-margin-bottom: calc(var(--target) + var(--s-8));
}
.counter:empty { display: none; }
.counter { text-align: right; color: var(--muted); font-size: var(--fs-small); }
.counter.over { color: var(--limited-text); font-weight: 600; }
.warn { color: var(--limited-text); font-size: var(--fs-small); }
.hint { color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
</style>
