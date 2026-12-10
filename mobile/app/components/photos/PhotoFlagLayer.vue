<script setup lang="ts">
// "Report this photo" as a full layer (LAYER.FLAG) over the photo viewer (ux.md S-09, photos.md section 9.2), signed in or not.
// Send hides the photo on this phone at once, whatever the server then answers, and with the tick every photo of that person
// (by E33's author). Online the report goes to E34 at once and the person is thanked; if it cannot go now (no connection after
// all, the hourly limit, a busy server) it is kept and sent later. Offline it is kept, with the offline line, and sent when
// the next place card opens online. Cancel and Back report nothing.
import { inject, ref } from 'vue'
import { t } from '@rocks/core/text'
import FullLayer from '~/components/ui/FullLayer.vue'
import { useServices } from '~/composables/useServices'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
import { ownerContact } from '~/lib/photos/contact'
import { sendFlag } from '~/lib/photos/peoplePhotos'
import { rulesUrl } from '~/lib/photos/usePeoplePhotos'
import type { QueuedFlag } from '~/lib/photos/hidden'
import { useConnectivityStore } from '~/stores/connectivity'
import { useSettingsStore } from '~/stores/settings'
import { useUiStore } from '~/stores/ui'
import PhotoFlagForm, { type FlagAnswer } from './PhotoFlagForm.vue'

const props = defineProps<{ photoKey: string; author?: string }>()
const emit = defineEmits<{ close: [] }>()
const { clock, config, log } = useServices()
const access = inject(ACCOUNT_ACCESS_KEY, null)
const settings = useSettingsStore()
const connectivity = useConnectivityStore()
const ui = useUiStore()
const busy = ref(false)

async function send(a: FlagAnswer): Promise<void> {
  if (busy.value) return
  busy.value = true
  const flag: QueuedFlag = { key: props.photoKey, reason: a.reason, at: clock.now(), ...(a.note !== undefined ? { note: a.note } : {}) }
  const author = a.hideAuthor && props.author ? props.author : undefined
  const api = access?.api ?? null
  const online = connectivity.online && api !== null
  // hidden here at once; offline the report waits with it
  await settings.hide({ key: props.photoKey, ...(author !== undefined ? { author } : {}), ...(online ? {} : { queue: flag }) })
  ui.toast(t(online ? 'photo_flag.sent' : 'photo_flag.offline'))
  emit('close')
  if (!online || api === null) return
  if ((await sendFlag(api, flag)) === 'later') {
    log.info('photos', 'a report of a photo is kept to be sent later')
    await settings.hide({ key: props.photoKey, queue: flag })
  }
}
</script>

<template>
  <FullLayer :title="t('photo_flag.title')" testid="flag" @close="emit('close')">
    <PhotoFlagForm :contact="ownerContact()" :rules-url="rulesUrl(config.serverUrl)" :busy="busy" @send="send" @cancel="emit('close')" />
  </FullLayer>
</template>
