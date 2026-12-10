<script setup lang="ts">
// The photo agreement (ux.md S-12 "The agreement", photos.md section 8): what happens to a photo, the licence and what it
// means, the promises, links to the rules and the licence deed, the name to be credited with, "I agree" and "Not now". The
// tap on "I agree" is the act of agreeing; there is no box to tick. The name is checked by the credit rule (core
// checkCredit) before "I agree" is emitted with it. Drawn from props; it never writes.
import { computed, ref, useId, watch } from 'vue'
import { checkCredit } from '@rocks/core/photos'
import { t } from '@rocks/core/text'
import ExtLink from '~/components/place/ExtLink.vue'

/** The licence deed (decision I-42). */
const LICENCE_DEED ='https://creativecommons.org/licenses/by-sa/4.0/'

const props = withDefaults(defineProps<{ name?: string; rulesUrl?: string | null; changed?: boolean; busy?: boolean }>(), {
  name: '',
  rulesUrl: null,
  changed: false,
  busy: false,
})
const emit = defineEmits<{ agree: [name: string]; later: [] }>()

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
  <div class="agree" data-testid="photo-agree">
    <p v-if="changed" class="note" role="status" data-testid="photo-agree-changed">{{ t('photo_agree.changed') }}</p>
    <p>{{ t('photo_agree.check') }}</p>
    <p>{{ t('photo_agree.licence') }}</p>
    <p>{{ t('photo_agree.means') }}</p>
    <p>{{ t('photo_agree.remove') }}</p>
    <p class="promise">{{ t('photo_agree.promise_head') }}</p>
    <ul class="promises">
      <li>{{ t('photo_agree.promise_own') }}</li>
      <li>{{ t('photo_agree.promise_people') }}</li>
      <li>{{ t('photo_agree.promise_rules') }}</li>
    </ul>
    <p class="links">
      <ExtLink v-if="rulesUrl" :href="rulesUrl" data-testid="photo-agree-rules">{{ t('photo_agree.rules_link') }}</ExtLink>
      <ExtLink :href="LICENCE_DEED" data-testid="photo-agree-licence">{{ t('photo_agree.licence_link') }}</ExtLink>
    </p>
    <label class="field" :for="`${uid}-name`">
      <span class="label">{{ t('photo_agree.name_label') }}</span>
      <input
        :id="`${uid}-name`"
        v-model="typed"
        type="text"
        autocomplete="name"
        maxlength="80"
        data-testid="photo-agree-name"
        :aria-invalid="bad"
        :aria-describedby="`${uid}-hint`"
      />
      <span :id="`${uid}-hint`" class="hint">{{ t('photo_agree.name_hint') }}</span>
      <span v-if="bad" class="warn" role="alert" data-testid="photo-agree-name-bad">{{ t('photo_agree.name_bad') }}</span>
    </label>
    <div class="foot">
      <button type="button" class="primary" data-testid="photo-agree-yes" :disabled="busy" @click="agree">{{ t('photo_agree.agree') }}</button>
      <button type="button" class="btn" data-testid="photo-agree-later" @click="emit('later')">{{ t('photo_agree.later') }}</button>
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
