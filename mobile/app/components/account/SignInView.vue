<script setup lang="ts">
// S-14 Sign in (ux.md): what the screen shows for each state of the sign-in machine. Pure: every value arrives as a prop and
// every choice goes out as an event; the container (SignInPage.vue) owns the store, the clock and the router.
import { computed, ref, useId, watch } from 'vue'
import { t } from '@rocks/core/text'
import AcctButton from './AcctButton.vue'
import EmailSentence from '~/components/ui/EmailSentence.vue'

export type SignInMode = 'noserver' | 'form' | 'waiting' | 'signing' | 'done'

const props = withDefaults(
  defineProps<{
    mode: SignInMode
    /** The field is disabled and the button says "Sending…". */
    busy?: boolean
    /** The link ran out: its line is shown above the field. */
    expired?: boolean
    /** The words of an error, shown above the field (never the server's own text). */
    error?: string | null
    /** The address the field starts with (kept across an error or an expiry). */
    address?: string
    /** The address the link was sent to (waiting) or the signed-in address (done). */
    email?: string
    /** The code a link opened anywhere but on this phone asks for (waiting); empty for none. */
    code?: string
    /** Seconds before "Send the link again" works; 0 or less means it does now. */
    againIn?: number
    /** "Sent again" is shown after a repeat send. */
    againSent?: boolean
    /** Reports waiting to be sent: "Your waiting reports are being sent." is shown when above 0. */
    waitingReports?: number
  }>(),
  { busy: false, expired: false, error: null, address: '', email: '', code: '', againIn: 0, againSent: false, waitingReports: 0 },
)
const emit = defineEmits<{
  submit: [address: string]
  again: []
  change: []
  done: []
  back: []
  privacy: []
  signOut: []
}>()

const typed = ref(props.address)
watch(
  () => props.address,
  (a) => {
    typed.value = a
  },
)
const errorId = `signin-error-${useId()}`
const fieldId = `signin-email-${useId()}`
const againText = computed(() => (props.againIn > 0 ? t('signin.again_in', { s: String(props.againIn) }) : t('signin.again')))
</script>

<template>
  <div class="signin" :data-mode="mode" data-testid="signin">
    <template v-if="mode === 'noserver'">
      <p class="signin-note" data-testid="signin-noserver">{{ t('signin.err.noserver') }}</p>
      <AcctButton testid="signin-back" @press="emit('back')">{{ t('common.back') }}</AcctButton>
    </template>

    <template v-else-if="mode === 'signing'">
      <p class="signin-lede" role="status" data-testid="signin-signing">{{ t('signin.signing') }}</p>
    </template>

    <template v-else-if="mode === 'waiting'">
      <h2 class="signin-title">{{ t('signin.waiting_title') }}</h2>
      <p class="signin-body" data-testid="signin-waiting-body"><EmailSentence text-key="signin.waiting_body" :email="email" /></p>
      <div v-if="code" class="signin-code">
        <p>{{ t('signin.code_intro') }}</p>
        <p class="signin-digits" :aria-label="code.split('').join(' ')" data-testid="signin-code">{{ code }}</p>
        <p class="signin-note">{{ t('signin.code_keep') }}</p>
      </div>
      <p class="signin-status" role="status" data-testid="signin-waiting-status">{{ t('signin.waiting_status') }}</p>
      <AcctButton testid="signin-again" :disabled="againIn > 0" @press="emit('again')">{{ againText }}</AcctButton>
      <p v-if="againSent" class="signin-note" role="status" data-testid="signin-again-sent">{{ t('signin.again_sent') }}</p>
      <AcctButton testid="signin-change" @press="emit('change')">{{ t('signin.change') }}</AcctButton>
      <p class="signin-note">{{ t('signin.change_note') }}</p>
    </template>

    <template v-else-if="mode === 'done'">
      <p v-if="error" class="signin-error" role="alert" data-testid="signin-error">{{ error }}</p>
      <h2 class="signin-title" data-testid="signin-done-title">{{ t('signin.done_title') }}</h2>
      <p class="signin-body" data-testid="signin-done-body"><EmailSentence text-key="signin.done_body" :email="email" /></p>
      <p class="signin-body">{{ t('signin.done_lists') }}</p>
      <p v-if="waitingReports > 0" class="signin-body" data-testid="signin-done-send">{{ t('signin.done_send') }}</p>
      <AcctButton variant="primary" testid="signin-done" @press="emit('done')">{{ t('signin.done_go') }}</AcctButton>
      <AcctButton testid="signin-out" @press="emit('signOut')">{{ t('signin.out') }}</AcctButton>
    </template>

    <form v-else novalidate data-testid="signin-form" @submit.prevent="emit('submit', typed)">
      <p class="signin-lede">{{ t('signin.lede') }}</p>
      <p v-if="expired && !error" :id="errorId" class="signin-error" role="alert" data-testid="signin-expired">{{ t('signin.expired') }}</p>
      <p v-if="error" :id="errorId" class="signin-error" role="alert" data-testid="signin-error">{{ error }}</p>
      <label class="signin-label" :for="fieldId">{{ t('signin.email_label') }}</label>
      <input
        :id="fieldId"
        v-model="typed"
        class="signin-field"
        type="email"
        inputmode="email"
        autocomplete="email"
        autocapitalize="off"
        autocorrect="off"
        spellcheck="false"
        :placeholder="t('signin.email_placeholder')"
        :disabled="busy"
        :aria-invalid="error ? 'true' : undefined"
        :aria-describedby="error || expired ? errorId : undefined"
        data-testid="signin-email"
      />
      <p class="signin-hint">{{ t('signin.email_hint') }}</p>
      <button type="button" class="signin-link" data-testid="signin-privacy" @click="emit('privacy')">{{ t('signin.privacy') }}</button>
      <AcctButton variant="primary" testid="signin-send" :disabled="busy" @press="emit('submit', typed)">
        {{ busy ? t('signin.sending') : t('signin.send') }}
      </AcctButton>
    </form>
  </div>
</template>

<style scoped>
.signin { font-size: var(--fs-body); line-height: var(--lh-body); }
.signin-lede, .signin-body { margin: 0 0 var(--s-5); }
.signin-title { margin: 0 0 var(--s-4); font-family: var(--serif); font-size: var(--fs-place-name); line-height: var(--lh-place-name); }
.signin-code { margin: 0 0 var(--s-5); padding: var(--s-4) var(--s-5); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); }
.signin-code p { margin: 0; }
.signin-code .signin-digits { margin: var(--s-3) 0; font-family: var(--mono, monospace); font-size: 2rem; line-height: 1.2; font-weight: 600; letter-spacing: .3em; }
.signin-status { margin: 0 0 var(--s-5); color: var(--muted); }
.signin-note, .signin-hint { margin: var(--s-3) 0 0; color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.signin-error { margin: 0 0 var(--s-4); padding: var(--s-3) var(--s-5); border-left: 3px solid var(--danger); color: var(--danger); font-weight: 600; }
.signin-label { display: block; margin: 0 0 var(--s-2); font-weight: 600; }
.signin-field {
  display: block; width: 100%; box-sizing: border-box; min-height: var(--target); padding: 0 var(--s-5);
  border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink); font: inherit;
}
.signin-field:disabled { opacity: .6; }
.signin-link { min-height: var(--target); padding: 0; border: 0; background: transparent; color: var(--sand); font: inherit; font-size: var(--fs-small); text-decoration: underline; }
</style>
