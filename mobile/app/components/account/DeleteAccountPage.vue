<script setup lang="ts">
// S-15 Delete my account, the container (ux.md, P): Send me a code (E20), then the code and the final dialog, then the deletion
// (E21) through the account store, which signs this phone out at once and clears its lists only when the box was ticked.
// "Your account is deleted. You are signed out." and `done`; reached signed out it goes out as `done` at once. The route file
// navigates (to the account screen).
import { computed, onMounted, ref } from 'vue'
import { TransportError } from '@rocks/core/ports'
import { ServerError } from '@rocks/core/server'
import { t } from '@rocks/core/text'
import { useServices } from '~/composables/useServices'
import { errorText } from '~/lib/account/errors'
import { useAccountStore } from '~/stores/account'
import { useConnectivityStore } from '~/stores/connectivity'
import { useUiStore } from '~/stores/ui'
import DeleteAccountView from './DeleteAccountView.vue'

const emit = defineEmits<{ done: [] }>()

const { config, log } = useServices()
const account = useAccountStore()
const connectivity = useConnectivityStore()
const ui = useUiStore()

const step = ref<'explain' | 'code'>('explain')
const busy = ref(false)
const error = ref<string | null>(null)
/** The email the code went to: kept here, because the account is gone by the time the screen says "deleted". */
const email = ref(account.email ?? '')
const webUrl = computed(() => {
  const base = config.serverUrl.trim()
  return base === '' ? '' : `${base.replace(/\/+$/, '')}/account/delete`
})

function words(e: unknown): string {
  const offline = !connectivity.online || (e instanceof TransportError && e.kind === 'unreachable') || (e instanceof ServerError && e.kind === 'unreachable')
  if (offline) return t('delete.offline')
  if (e instanceof ServerError) {
    if (e.code === 'code_invalid') return t('delete.err_code')
    if (e.code === 'rate_limited' || e.kind === 'rate_limited') return t('delete.err_rate')
  }
  return errorText(e)
}
const warn = (what: string, e: unknown) => log.warn('account', `${what} failed`, { error: e instanceof Error ? e.message : String(e) })

onMounted(() => {
  if (!account.signedIn) emit('done')
})

async function sendCode(): Promise<void> {
  if (busy.value) return
  busy.value = true
  error.value = null
  try {
    await account.requestDeletion()
    email.value = account.email ?? email.value
    step.value = 'code'
  } catch (e) {
    warn('deletion code', e)
    error.value = words(e)
  } finally {
    busy.value = false
  }
}

async function confirm(o: { code: string; clearMarks: boolean }): Promise<void> {
  if (busy.value) return
  const answer = await ui.confirm({
    title: t('delete.final_title'),
    body: t('delete.final_body'),
    confirmLabel: t('delete.final_yes'),
    cancelLabel: t('delete.final_no'),
    destructive: true,
  })
  if (answer !== 'confirm') return
  busy.value = true
  error.value = null
  try {
    await account.deleteAccount(o.code, { clearMarks: o.clearMarks })
  } catch (e) {
    warn('delete', e)
    error.value = words(e)
    busy.value = false
    return
  }
  busy.value = false
  ui.toast(t('delete.done'))
  emit('done')
}
</script>

<template>
  <DeleteAccountView :step="step" :email="email" :web-url="webUrl" :busy="busy" :error="error" @send-code="sendCode" @confirm="confirm" />
</template>
