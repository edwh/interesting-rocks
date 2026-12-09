<script setup lang="ts">
// Suggest a data source, the container (ux.md S-22): the form kept as a draft in the user database on every edit and restored
// when the screen opens, its client-made id kept with it so a retry is one suggestion (api.md E17), the sign-in asked through
// requireSignIn, and the one tap that sends it through the suggestion outbox (core/src/sync/suggestionJob.ts). A failure
// that may pass leaves it queued for the sync engine's suggestion job; a refusal says why in plain words.
import { computed, onMounted, ref, shallowRef } from 'vue'
import { newReportId, reasonWords } from '@rocks/core/reports'
import { buildSuggestion, emptySuggestionForm, type SuggestionForm } from '@rocks/core/sync'
import { t } from '@rocks/core/text'
import { useServices } from '~/composables/useServices'
import { useAccountAccess } from '~/lib/account/access'
import { errorText } from '~/lib/account/errors'
import type { SuggestionDraft } from '~/lib/reports/suggestDraft'
import { useConnectivityStore } from '~/stores/connectivity'
import { useDataStore } from '~/stores/data'
import { useReportsStore } from '~/stores/reports'
import SuggestForm from './SuggestForm.vue'

const { clock, log } = useServices()
const access = useAccountAccess()
const reports = useReportsStore()
const data = useDataStore()
const connectivity = useConnectivityStore()

const draft = shallowRef<SuggestionDraft>({ id: newReportId(clock.now(), Math.random), form: emptySuggestionForm() })
const busy = ref(false)
const error = ref<string | null>(null)
const thanks = ref(false)
const layers = computed(() => data.layers.map((l) => ({ key: l.key, name: l.name })))

let saving: Promise<void> = Promise.resolve()
function keep(d: SuggestionDraft): void {
  const store = reports.suggestDrafts()
  if (store === null) return
  saving = saving.then(() => store.put(d)).catch((e: unknown) => log.warn('suggestions', 'the form could not be kept', { error: String(e) }))
}

onMounted(async () => {
  // Registers the suggestion job (once), so a suggestion left queued is sent by the sync engine later.
  await reports.start()
  const kept = await reports.suggestDrafts()?.get()
  if (kept) draft.value = kept
})

function onChange(form: SuggestionForm): void {
  draft.value = { ...draft.value, form }
  error.value = null
  thanks.value = false
  keep(draft.value)
}

async function signIn(): Promise<void> {
  await access.requireSignIn('suggest')
}

async function send(): Promise<void> {
  const sg = reports.suggester()
  if (sg === null || busy.value) return
  busy.value = true
  error.value = null
  try {
    await saving
    const r = await sg.submit(buildSuggestion(draft.value.form, draft.value.id))
    if (r.state === 'sent') {
      await reports.suggestDrafts()?.clear()
      draft.value = { id: newReportId(clock.now(), Math.random), form: emptySuggestionForm() }
      thanks.value = true
    } else if (r.state === 'queued') {
      // Kept in the outbox; the sync engine sends it. Sending again with the same id is the same suggestion.
      error.value = t('error.unreachable')
    } else if (r.state === 'invalid') {
      error.value = t('error.bad_input', { reason: reasonWords(r.reason) })
    } else {
      error.value = errorText(r.error)
    }
  } catch (e) {
    log.warn('suggestions', 'the suggestion could not be sent', { error: String(e) })
    error.value = errorText(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <SuggestForm
    :form="draft.form"
    :layers="layers"
    :configured="access.configured.value"
    :signed-in="access.signedIn.value"
    :online="connectivity.online"
    :busy="busy"
    :error="error"
    :thanks="thanks"
    @change="onChange"
    @send="send"
    @signin="signIn"
  />
</template>
