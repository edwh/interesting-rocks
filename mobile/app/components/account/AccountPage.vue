<script setup lang="ts">
// S-15 Account, the container (ux.md, P): the account store into AccountView. Reads the devices when signed in (again after
// a sign-in on this screen), signs another device out, fetches Download my data for the share sheet, and signs out with one
// confirmation. Sign in and Delete my account go out as events; the route file navigates.
import { onMounted, ref, watch } from 'vue'
import { TransportError } from '@rocks/core/ports'
import { ServerError } from '@rocks/core/server'
import { t } from '@rocks/core/text'
import { useServices } from '~/composables/useServices'
import { errorText } from '~/lib/account/errors'
import type { DeviceView } from '~/lib/account/side'
import { useAccountStore } from '~/stores/account'
import { useConnectivityStore } from '~/stores/connectivity'
import { useUiStore } from '~/stores/ui'
import AccountView from './AccountView.vue'
import CreditName from './CreditName.vue'
import { askSignOut } from './signOut'

const emit = defineEmits<{ signIn: []; delete: [] }>()

const { log } = useServices()
const account = useAccountStore()
const connectivity = useConnectivityStore()
const ui = useUiStore()

const devices = ref<DeviceView[] | null>(null)
const devicesError = ref<string | null>(null)
const downloading = ref(false)
const downloadError = ref<string | null>(null)

const errMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e))
/** A failure that means no connection (the client's kinds, or the transport's own). */
function offline(e: unknown): boolean {
  if (!connectivity.online) return true
  if (e instanceof TransportError) return e.kind === 'unreachable'
  return e instanceof ServerError && e.kind === 'unreachable'
}

let reads = 0
async function readDevices(): Promise<void> {
  if (!account.signedIn) {
    devices.value = null
    devicesError.value = null
    return
  }
  const mine = ++reads
  try {
    const list = await account.devices()
    if (mine !== reads) return
    devices.value = list
    devicesError.value = null
  } catch (e) {
    if (mine !== reads) return
    log.warn('account', 'devices could not be read', { error: errMessage(e) })
    devices.value = null
    devicesError.value = errorText(e)
  }
}
onMounted(() => void readDevices())
watch(
  () => account.signedIn,
  () => void readDevices(),
)

async function signOutDevice(d: DeviceView): Promise<void> {
  const label = d.label ?? t('account.device_unnamed')
  try {
    await account.signOutDevice(d)
    if (!d.current) ui.toast(t('account.device_out_done', { label }))
    await readDevices()
  } catch (e) {
    log.warn('account', 'device sign-out failed', { error: errMessage(e) })
    ui.toast(errorText(e))
  }
}

async function download(): Promise<void> {
  if (downloading.value) return
  downloading.value = true
  downloadError.value = null
  try {
    await account.downloadData()
  } catch (e) {
    log.warn('account', 'download my data failed', { error: errMessage(e) })
    downloadError.value = offline(e) ? t('account.download_offline') : t('account.download_failed')
  } finally {
    downloading.value = false
  }
}

async function signOut(): Promise<void> {
  try {
    await askSignOut(ui, account)
  } catch (e) {
    log.warn('account', 'sign out failed', { error: errMessage(e) })
  }
}
</script>

<template>
  <AccountView
    :configured="account.configured"
    :signed-in="account.signedIn"
    :email="account.email"
    :devices="devices"
    :devices-error="devicesError"
    :downloading="downloading"
    :download-error="downloadError"
    @sign-in="emit('signIn')"
    @sign-out-device="signOutDevice"
    @download="download"
    @sign-out="signOut"
    @delete="emit('delete')"
  >
    <template v-if="account.photosOn || account.commentsOn" #credit><CreditName /></template>
  </AccountView>
</template>
