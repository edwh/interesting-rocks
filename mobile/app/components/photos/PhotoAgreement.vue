<script setup lang="ts">
// The photo agreement (ux.md S-12 "The agreement", photos.md section 8): what happens to a photo, the licence and what it
// means, the promises, links to the rules and the licence deed, the name to be credited with, "I agree" and "Not now". The
// tap on "I agree" is the act of agreeing; there is no box to tick. The name is checked by the credit rule (core
// checkCredit) before "I agree" is emitted with it. Drawn from props; it never writes.
// With `topic: 'comments'` it is the agreement for comments (ux.md S-27, comments.md 2.3): the same layout and name field
// with the comment_agree.* words (the name's rule words stay photo_agree.name_bad) and test ids starting comment-agree.
import { computed, ref, useId, watch } from 'vue'
import { checkCredit } from '@rocks/core/photos'
import { t, type TextKey } from '@rocks/core/text'
import ExtLink from '~/components/place/ExtLink.vue'

/** The licence deed (decision I-42; comments share it, I-48). */
const LICENCE_DEED ='https://creativecommons.org/licenses/by-sa/4.0/'

const props = withDefaults(
  defineProps<{ name?: string; rulesUrl?: string | null; changed?: boolean; busy?: boolean; topic?: 'photos' | 'comments' }>(),
  {
    name: '',
    rulesUrl: null,
    changed: false,
    busy: false,
    topic: 'photos',
  },
)
const emit = defineEmits<{ agree: [name: string]; later: [] }>()

const prefix = props.topic === 'comments' ? 'comment_agree' : 'photo_agree'
const w = (k: string): string => t(`${prefix}.${k}` as TextKey)
const id = props.topic === 'comments' ? 'comment-agree' : 'photo-agree'

const uid = useId()
const typed = ref(props.name)
watch(
  () => props.name,
  (n) => {
    if (typed.value === '') typed.value = n
  },
)
const tried = ref(false)
const check = computed(() => checkCredit(typed.value))
const bad = computed(() => tried.value && !check.value.ok)

function agree(): void {
  tried.value = true
  const c = check.value
  if (!c.ok || props.busy) return
  emit('agree', c.credit)
}
</script>

<template>
  <div class="agree" :data-testid="id">
    <p v-if="changed" class="note" role="status" :data-testid="`${id}-changed`">{{ w('changed') }}</p>
    <p>{{ w('check') }}</p>
    <p>{{ w('licence') }}</p>
    <p>{{ w('means') }}</p>
    <p>{{ w('remove') }}</p>
    <p class="promise">{{ w('promise_head') }}</p>
    <ul class="promises">
      <li>{{ w('promise_own') }}</li>
      <li>{{ w('promise_people') }}</li>
      <li>{{ w('promise_rules') }}</li>
    </ul>
    <p class="links">
      <ExtLink v-if="rulesUrl" :href="rulesUrl" :data-testid="`${id}-rules`">{{ w('rules_link') }}</ExtLink>
      <ExtLink :href="LICENCE_DEED" :data-testid="`${id}-licence`">{{ w('licence_link') }}</ExtLink>
    </p>
    <label class="field" :for="`${uid}-name`">
      <span class="label">{{ w('name_label') }}</span>
      <input
        :id="`${uid}-name`"
        v-model="typed"
        type="text"
        autocomplete="name"
        maxlength="80"
        :data-testid="`${id}-name`"
        :aria-invalid="bad"
        :aria-describedby="`${uid}-hint`"
      />
      <span :id="`${uid}-hint`" class="hint">{{ w('name_hint') }}</span>
      <span v-if="bad" class="warn" role="alert" :data-testid="`${id}-name-bad`">{{ t('photo_agree.name_bad') }}</span>
    </label>
    <div class="foot">
      <button type="button" class="primary" :data-testid="`${id}-yes`" :disabled="busy" @click="agree">{{ w('agree') }}</button>
      <button type="button" class="btn" :data-testid="`${id}-later`" @click="emit('later')">{{ w('later') }}</button>
    </div>
  </div>
</template>

<style scoped>
.agree { display: flex; flex-direction: column; gap: var(--s-2); }
.agree p { margin: 0; }
.note { color: var(--limited-text); font-weight: 600; }
.promise { margin-top: var(--s-2) !important; }
.promises { margin: 0; padding-left: var(--s-5); display: flex; flex-direction: column; gap: var(--s-1); }
.links { display: flex; flex-wrap: wrap; gap: var(--s-2) var(--s-5); margin: var(--s-2) 0 !important; }
.field { display: flex; flex-direction: column; gap: var(--s-1); margin: var(--s-3) 0; }
.label { font-weight: 600; }
.field input {
  font: inherit; padding: var(--s-3); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink);
}
.hint { color: var(--muted); font-size: var(--fs-small); }
.warn { color: var(--limited-text); font-size: var(--fs-small); }
.foot { display: flex; flex-direction: column; gap: var(--s-3); margin-top: var(--s-3); }
.primary {
  width: 100%; min-height: var(--target); border: 0; border-radius: var(--r-ctl); background: var(--ink); color: var(--panel); font: inherit;
  font-weight: 600;
}
.btn {
  width: 100%; min-height: var(--target); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink);
  font: inherit;
}
</style>
