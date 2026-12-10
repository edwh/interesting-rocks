<script setup lang="ts">
// The report of a photo (ux.md S-09 "Report this photo", photos.md section 9.2): what is wrong with it (one of seven
// reasons), anything to add (optional, at most 300 characters, as E34 takes), the tick that hides that person's photos on
// this phone, the rules and the owner's contact, Send and Cancel. Drawn from props; it never sends or writes.
import { computed, ref, useId } from 'vue'
import type { PhotoFlagReason } from '@rocks/core/api'
import { t } from '@rocks/core/text'
import ExtLink from '~/components/place/ExtLink.vue'

export interface FlagAnswer {
  reason: PhotoFlagReason
  /** Trimmed; absent when nothing was typed. */
  note?: string
  hideAuthor: boolean
}

const REASONS: readonly PhotoFlagReason[] = ['person', 'offensive', 'unlawful', 'private', 'copy', 'wrong_place', 'other']
/** E34's limit on the note. */
const NOTE_MAX = 300

const props = withDefaults(defineProps<{ contact: string; rulesUrl?: string | null; busy?: boolean }>(), { rulesUrl: null, busy: false })
const emit = defineEmits<{ send: [answer: FlagAnswer]; cancel: [] }>()

const uid = useId()
const reason = ref<PhotoFlagReason | null>(null)
const note = ref('')
const hide = ref(false)
const ready = computed(() => reason.value !== null && !props.busy)

function send(): void {
  if (reason.value === null || props.busy) return
  const a: FlagAnswer = { reason: reason.value, hideAuthor: hide.value }
  const n = note.value.trim()
  if (n !== '') a.note = n.slice(0, NOTE_MAX)
  emit('send', a)
}
</script>

<template>
  <form class="flag" data-testid="flag-form" @submit.prevent="send">
    <fieldset class="reasons">
      <legend class="label">{{ t('photo_flag.why') }}</legend>
      <label v-for="r in REASONS" :key="r" class="reason" data-testid="flag-reason">
        <input v-model="reason" type="radio" :name="`${uid}-reason`" :value="r" />
        <span>{{ t(`photo_flag.${r}`) }}</span>
      </label>
    </fieldset>
    <label class="field" :for="`${uid}-note`">
      <span class="label">{{ t('photo_flag.note_label') }}</span>
      <textarea :id="`${uid}-note`" v-model="note" rows="3" :maxlength="NOTE_MAX" data-testid="flag-note" />
    </label>
    <label class="tick" data-testid="flag-hide">
      <input v-model="hide" type="checkbox" />
      <span>{{ t('photo_flag.hide') }}</span>
    </label>
    <p class="small">
      <ExtLink v-if="rulesUrl" :href="rulesUrl" data-testid="flag-rules">{{ t('photo_agree.rules_link') }}</ExtLink>
    </p>
    <p class="small" data-testid="flag-contact">{{ t('photo_flag.contact', { contact }) }}</p>
    <div class="foot">
      <button type="submit" class="primary" data-testid="flag-send" :disabled="!ready">{{ t('photo_flag.send') }}</button>
      <button type="button" class="btn" data-testid="flag-cancel" @click="emit('cancel')">{{ t('photo_flag.cancel') }}</button>
    </div>
  </form>
</template>

<style scoped>
.flag { display: flex; flex-direction: column; gap: var(--s-3); }
.reasons { margin: 0; padding: 0; border: 0; display: flex; flex-direction: column; }
.label { font-weight: 600; margin-bottom: var(--s-2); padding: 0; }
.reason, .tick { display: flex; align-items: center; gap: var(--s-3); min-height: var(--target); }
.reason input, .tick input { width: 22px; height: 22px; flex: none; margin: 0; accent-color: var(--ink); }
.field { display: flex; flex-direction: column; gap: var(--s-1); }
.field textarea {
  font: inherit; padding: var(--s-3); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink);
  resize: vertical;
}
.small { margin: 0; color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.small:empty { display: none; }
.foot { display: flex; flex-direction: column; gap: var(--s-3); margin-top: var(--s-2); }
.primary {
  width: 100%; min-height: var(--target); border: 0; border-radius: var(--r-ctl); background: var(--ink); color: var(--panel); font: inherit;
  font-weight: 600;
}
.primary:disabled { opacity: 0.5; }
.btn {
  width: 100%; min-height: var(--target); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink);
  font: inherit;
}
</style>
