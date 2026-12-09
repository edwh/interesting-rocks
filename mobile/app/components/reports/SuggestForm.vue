<script setup lang="ts">
// Suggest a data source, the form (ux.md S-22, api.md E17), drawn from props: the boxes with their limits, the layer, form and
// licence choices, the two ticks (contact off by default), and the button that says what is missing (a sign-in, a connection,
// a server address) instead of disappearing. It checks the two required boxes itself and emits every edit as the whole form.
import { computed, nextTick, ref, useId } from 'vue'
import type { SuggestionFormat, SuggestionLicence } from '@rocks/core/api'
import { SUGGESTION_FORMATS, SUGGESTION_LICENCES, SUGGESTION_LIMITS, type SuggestionForm } from '@rocks/core/sync'
import { t, type TextKey } from '@rocks/core/text'

const props = withDefaults(
  defineProps<{
    form: SuggestionForm
    layers: readonly { key: string; name: string }[]
    configured: boolean
    signedIn: boolean
    online: boolean
    busy?: boolean
    error?: string | null
    /** Sent: the thanks line shows over the cleared form. */
    thanks?: boolean
  }>(),
  { busy: false, error: null, thanks: false },
)
const emit = defineEmits<{ change: [form: SuggestionForm]; send: []; signin: [] }>()

const uid = useId()
const id = (s: string): string => `${uid}-${s}`
const tried = ref(false)
const nameBox = ref<HTMLInputElement | null>(null)
const coversBox = ref<HTMLInputElement | null>(null)

const set = <K extends keyof SuggestionForm>(k: K, v: SuggestionForm[K]): void => emit('change', { ...props.form, [k]: v })
const text = (e: Event): string => (e.target as HTMLInputElement | HTMLTextAreaElement).value

const missingName = computed(() => tried.value && props.form.name.trim() === '')
const missingCovers = computed(() => tried.value && props.form.covers.trim() === '')
const whyLeft = computed(() => SUGGESTION_LIMITS.why - [...props.form.why].length)

/** Formats in the order of ux.md, with "Not sure" last. */
const FORMATS = computed<SuggestionFormat[]>(() => [...SUGGESTION_FORMATS.filter((f) => f !== 'unknown'), 'unknown'])
const LICENCES = computed<SuggestionLicence[]>(() => [...SUGGESTION_LICENCES.filter((l) => l !== 'unknown' && l !== 'other'), 'other', 'unknown'])
const formatWord = (f: SuggestionFormat): string => t(`suggest.format_${f === 'other' ? 'else' : f}` as TextKey)
const licenceWord = (l: SuggestionLicence): string => t(`suggest.licence_${l === 'other' ? 'another' : l}` as TextKey)

/** What stops sending, in the order it must be fixed: a server address, a sign-in, a connection. */
const blocker = computed<'noserver' | 'need_signin' | 'offline' | null>(() => {
  if (!props.configured) return 'noserver'
  if (!props.signedIn) return 'need_signin'
  if (!props.online) return 'offline'
  return null
})

async function onSend(): Promise<void> {
  if (props.busy) return
  tried.value = true
  if (missingName.value || missingCovers.value) {
    await nextTick()
    ;(missingName.value ? nameBox.value : coversBox.value)?.focus()
    return
  }
  if (blocker.value === 'need_signin') {
    emit('signin')
    return
  }
  if (blocker.value !== null) return
  emit('send')
}
</script>

<template>
  <form class="suggest" data-testid="suggest-form" novalidate @submit.prevent="onSend">
    <p class="lede">{{ t('suggest.lede') }}</p>
    <p v-if="thanks" class="thanks" role="status" data-testid="suggest-thanks">{{ t('suggest.thanks') }}</p>

    <label class="field">
      <span>{{ t('suggest.name') }}</span>
      <input ref="nameBox" type="text" :maxlength="SUGGESTION_LIMITS.name" :value="form.name" data-testid="suggest-name"
        :aria-invalid="missingName" :aria-describedby="missingName ? id('name-req') : undefined" @input="set('name', text($event))" />
      <span v-if="missingName" :id="id('name-req')" class="warn" data-testid="suggest-name-required">{{ t('suggest.required') }}</span>
    </label>

    <label class="field">
      <span>{{ t('suggest.url') }}</span>
      <input type="url" inputmode="url" :maxlength="SUGGESTION_LIMITS.url" :value="form.url" data-testid="suggest-url" :aria-describedby="id('url-hint')" @input="set('url', text($event))" />
      <span :id="id('url-hint')" class="hint">{{ t('suggest.url_hint') }}</span>
    </label>

    <label class="field">
      <span>{{ t('suggest.covers') }}</span>
      <input ref="coversBox" type="text" :maxlength="SUGGESTION_LIMITS.covers" :value="form.covers" data-testid="suggest-covers"
        :aria-invalid="missingCovers" :aria-describedby="id('covers-hint')" @input="set('covers', text($event))" />
      <span :id="id('covers-hint')" class="hint">{{ t('suggest.covers_hint') }}</span>
      <span v-if="missingCovers" class="warn" data-testid="suggest-covers-required">{{ t('suggest.required') }}</span>
    </label>

    <label class="field">
      <span>{{ t('suggest.layer') }}</span>
      <select :value="form.layer" data-testid="suggest-layer" @change="set('layer', text($event))">
        <option value="">{{ t('suggest.layer_none') }}</option>
        <option v-for="l in layers" :key="l.key" :value="l.key">{{ l.name }}</option>
        <option value="new">{{ t('suggest.layer_new') }}</option>
      </select>
    </label>

    <label class="field">
      <span>{{ t('suggest.size') }}</span>
      <input type="text" :maxlength="SUGGESTION_LIMITS.size" :value="form.size" data-testid="suggest-size" :aria-describedby="id('size-hint')" @input="set('size', text($event))" />
      <span :id="id('size-hint')" class="hint">{{ t('suggest.size_hint') }}</span>
    </label>

    <label class="field">
      <span>{{ t('suggest.format') }}</span>
      <select :value="form.format" data-testid="suggest-format" @change="set('format', text($event) as SuggestionFormat)">
        <option v-for="f in FORMATS" :key="f" :value="f">{{ formatWord(f) }}</option>
      </select>
    </label>

    <label class="field">
      <span>{{ t('suggest.licence') }}</span>
      <select :value="form.licence" data-testid="suggest-licence" @change="set('licence', text($event) as SuggestionLicence)">
        <option v-for="l in LICENCES" :key="l" :value="l">{{ licenceWord(l) }}</option>
      </select>
    </label>

    <label class="field">
      <span>{{ t('suggest.why') }}</span>
      <textarea rows="4" :value="form.why" data-testid="suggest-why" :aria-invalid="whyLeft < 0" @input="set('why', text($event))" />
      <span class="hint" :class="{ over: whyLeft < 0 }" data-testid="suggest-why-left">{{ t('suggest.why_left', { n: whyLeft }) }}</span>
    </label>

    <label class="row">
      <input type="checkbox" :checked="form.iRunIt" data-testid="suggest-run" @change="set('iRunIt', ($event.target as HTMLInputElement).checked)" />
      <span>{{ t('suggest.run') }}</span>
    </label>
    <label class="row">
      <input type="checkbox" :checked="form.contactOk" data-testid="suggest-contact" :aria-describedby="id('contact-hint')"
        @change="set('contactOk', ($event.target as HTMLInputElement).checked)" />
      <span>{{ t('suggest.contact') }}</span>
    </label>
    <p :id="id('contact-hint')" class="hint">{{ t('suggest.contact_hint') }}</p>

    <p v-if="blocker" class="hint" data-testid="suggest-blocker">{{ t(`suggest.${blocker}`) }}</p>
    <p v-if="error" class="warn" role="alert" data-testid="suggest-error">{{ error }}</p>
    <div class="btns">
      <button v-if="blocker === 'need_signin'" type="button" class="btn" data-testid="suggest-signin" @click="emit('signin')">{{ t('suggest.signin') }}</button>
      <button type="submit" class="primary" data-testid="suggest-send" :disabled="busy || whyLeft < 0 || blocker === 'noserver' || blocker === 'offline'">
        {{ busy ? t('suggest.sending') : t('suggest.send') }}
      </button>
    </div>
  </form>
</template>

<style scoped>
.suggest { display: flex; flex-direction: column; gap: var(--s-3); }
.lede { margin: 0 0 var(--s-3); max-width: 62ch; }
.thanks { margin: 0; padding: var(--s-5); border: 1px solid var(--open); border-radius: var(--r-panel); }
.field { display: flex; flex-direction: column; gap: var(--s-1); }
.field input, .field select, .field textarea {
  font: inherit; min-height: var(--target); padding: 0 var(--s-3); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: var(--panel); color: var(--ink);
}
.field textarea { padding: var(--s-3); }
.row { display: flex; align-items: center; gap: var(--s-3); min-height: var(--target); }
.row input { width: 22px; height: 22px; flex: none; }
.hint { color: var(--muted); font-size: var(--fs-small); margin: 0; }
.warn, .over { color: var(--limited-text); font-size: var(--fs-small); margin: 0; }
.btns { display: flex; gap: var(--s-3); flex-wrap: wrap; margin-top: var(--s-3); }
.btn {
  min-height: var(--target); padding: 0 var(--s-5); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel);
  color: var(--ink); font: inherit;
}
.primary { flex: 1; min-height: var(--target); border: 0; border-radius: var(--r-ctl); background: var(--ink); color: var(--panel); font: inherit; font-weight: 600; }
.primary:disabled { opacity: 0.55; }
</style>
