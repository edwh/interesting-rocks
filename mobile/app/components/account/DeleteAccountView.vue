<script setup lang="ts">
// S-15 Delete my account (ux.md): the explanation with the box for this phone's lists, Send me a code, then the code from the
// email and the confirm. The final "Delete your account?" dialog is the container's. Pure: the box and the code are kept here
// across the two steps; choices go out as events.
import { computed, ref, useId } from 'vue'
import { t } from '@rocks/core/text'
import AcctButton from './AcctButton.vue'
import EmailSentence from '~/components/ui/EmailSentence.vue'

const props = withDefaults(
  defineProps<{
    step: 'explain' | 'code'
    email: string
    /** The server's own deletion page, for deleting without the app; empty hides the line. */
    webUrl?: string
    busy?: boolean
    error?: string | null
  }>(),
  { webUrl: '', busy: false, error: null },
)
const emit = defineEmits<{ sendCode: []; confirm: [o: { code: string; clearMarks: boolean }] }>()

const clear = ref(false)
const code = ref('')
const trimmed = computed(() => code.value.replace(/\s+/g, ''))
const boxId = `delete-clear-${useId()}`
const codeId = `delete-code-${useId()}`
const errId = `delete-error-${useId()}`

function confirm(): void {
  if (trimmed.value === '' || props.busy) return
  emit('confirm', { code: trimmed.value, clearMarks: clear.value })
}
</script>

<template>
  <div class="delete" :data-step="step" data-testid="delete">
    <p class="delete-body">{{ t('delete.body') }}</p>
    <p class="delete-body">{{ t('delete.phone') }}</p>
    <div class="delete-check">
      <input :id="boxId" v-model="clear" type="checkbox" data-testid="delete-clear" />
      <label :for="boxId">{{ t('delete.clear_phone') }}</label>
    </div>

    <p v-if="error" :id="errId" class="delete-error" role="alert" data-testid="delete-error">{{ error }}</p>

    <template v-if="step === 'code'">
      <p class="delete-body" role="status" data-testid="delete-sent"><EmailSentence text-key="delete.code_sent" :email="email" /></p>
      <label class="delete-label" :for="codeId">{{ t('delete.code_label') }}</label>
      <input
        :id="codeId"
        v-model="code"
        class="delete-field"
        type="text"
        inputmode="numeric"
        autocomplete="one-time-code"
        maxlength="12"
        :disabled="busy"
        :aria-describedby="error ? errId : undefined"
        data-testid="delete-code"
        @keydown.enter.prevent="confirm"
      />
      <AcctButton variant="danger" testid="delete-confirm" :disabled="busy || trimmed === ''" @press="confirm">{{ t('delete.confirm') }}</AcctButton>
    </template>

    <AcctButton :variant="step === 'explain' ? 'primary' : 'quiet'" testid="delete-send" :disabled="busy" @press="emit('sendCode')">{{ t('delete.send_code') }}</AcctButton>

    <p v-if="webUrl" class="delete-note" data-testid="delete-web">{{ t('delete.web', { url: webUrl }) }}</p>
  </div>
</template>

<style scoped>
.delete { font-size: var(--fs-body); line-height: var(--lh-body); }
/* The address in it breaks only after the @ or before a dot (EmailSentence). */
.delete-body { margin: 0 0 var(--s-5); }
.delete-check { display: flex; align-items: center; gap: var(--s-4); min-height: var(--target); margin: 0 0 var(--s-5); }
.delete-check input { width: 24px; height: 24px; flex: none; }
.delete-label { display: block; margin: 0 0 var(--s-2); font-weight: 600; }
.delete-field {
  display: block; width: 100%; box-sizing: border-box; min-height: var(--target); padding: 0 var(--s-5);
  border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink); font: inherit; letter-spacing: .2em;
}
.delete-error { margin: 0 0 var(--s-4); padding: var(--s-3) var(--s-5); border-left: 3px solid var(--danger); color: var(--danger); font-weight: 600; }
.delete-note { margin: var(--s-5) 0 0; color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); overflow-wrap: anywhere; }
</style>
