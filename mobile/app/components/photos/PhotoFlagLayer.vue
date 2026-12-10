<script setup lang="ts">
// "Report this photo" as a full layer (LAYER.FLAG) over the photo viewer (ux.md S-09, photos.md section 9.2), signed in or not.
// Send hides the photo on this phone at once, whatever the server then answers, and with the tick every photo of that person
// (by E33's author). Online the report goes to E34 at once and the person is thanked; if it cannot go now (no connection after
// all, the hourly limit, a busy server) it is kept and sent later. Offline it is kept, with the offline line, and sent when
// the next place card opens online. Cancel and Back report nothing.
// With `topic: 'comment'` it is "Report this comment" over the card (ux.md S-09, comments.md 3.4): the comment_flag.* words,
// the comment hidden here (and with the tick the writer's photos and comments, by E46's author, the same list), E49.
import { inject, ref } from 'vue'
import type { CommentFlagReason, PhotoFlagReason } from '@rocks/core/api'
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

const props = defineProps<{ photoKey?: string; commentKey?: string; author?: string; topic?: 'photo' | 'comment' }>()
const emit = defineEmits<{ close: [] }>()
const { clock, config, log } = useServices()
const access = inject(ACCOUNT_ACCESS_KEY, null)
const settings = useSettingsStore()
const connectivity = useConnectivityStore()
const ui = useUiStore()
const busy = ref(false)
const forComment = props.topic === 'comment'
const key = (forComment ? props.commentKey : props.photoKey) ?? ''

async function send(a: FlagAnswer): Promise<void> {
  if (busy.value || key === '') return
  busy.value = true
  const at = clock.now()
  const note = a.note !== undefined ? { note: a.note } : {}
  const flag: QueuedFlag = forComment
    ? { kind: 'comment', key, reason: a.reason as CommentFlagReason, at, ...note }
    : { key, reason: a.reason as PhotoFlagReason, at, ...note }
  const author = a.hideAuthor && props.author ? props.author : undefined
  const api = access?.api ?? null
  const online = connectivity.online && api !== null
  const hide = (o: { author?: string; queue?: QueuedFlag }) => (forComment ? settings.hideComment({ key, ...o }) : settings.hide({ key, ...o }))
  // hidden here at once; offline the report waits with it
  await hide({ ...(author !== undefined ? { author } : {}), ...(online ? {} : { queue: flag }) })
  const words = forComment ? 'comment_flag' : 'photo_flag'
  ui.toast(t(online ? `${words}.sent` : `${words}.offline`))
  emit('close')
  if (!online || api === null) return
  if ((await sendFlag(api, flag)) === 'later') {
    log.info(forComment ? 'comments' : 'photos', `a report of a ${forComment ? 'comment' : 'photo'} is kept to be sent later`)
    await hide({ queue: flag })
  }
}
</script>

<template>
  <FullLayer :title="t(forComment ? 'comment_flag.title' : 'photo_flag.title')" testid="flag" @close="emit('close')">
    <PhotoFlagForm :topic="forComment ? 'comment' : 'photo'" :contact="ownerContact()" :rules-url="rulesUrl(config.serverUrl)" :busy="busy" @send="send" @cancel="emit('close')" />
  </FullLayer>
</template>
