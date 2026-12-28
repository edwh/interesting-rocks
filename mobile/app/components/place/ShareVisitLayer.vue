<script setup lang="ts">
// Share your visit (ux.md S-29), the layer LAYER.SHARE: the words of the visit in a box the person can change, the photo they
// added when there is one, and one button, which opens the phone's own share sheet with the words and the address of the
// visit's own page (lib/place/visitLink.ts), whose preview is that photo. Opened from the card of a visited place, at any
// time, and from the note that a visit is saved. The words are lib/place/shareVisit.ts. Facebook takes a link from other apps
// and leaves the words out, so Share puts them on the clipboard as well, and the screen says so.
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useId, watch } from 'vue'
import type { MyPhotoRow, PhotoData } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import FullLayer from '~/components/ui/FullLayer.vue'
import { useServices } from '~/composables/useServices'
import { useAccountAccess } from '~/lib/account/access'
import { copyText } from '~/lib/place/clipboard'
import { visitShare, withLink } from '~/lib/place/shareVisit'
import { visitLink } from '~/lib/place/visitLink'
import { useCardData } from '~/lib/place/useCardData'
import { useConnectivityStore } from '~/stores/connectivity'
import { useUiStore } from '~/stores/ui'

const props = defineProps<{ placeId?: string; layerKey?: string }>()
const emit = defineEmits<{ close: [] }>()

const id = computed(() => props.placeId ?? props.layerKey ?? '')
const uid = useId()
const { share, config, log, clock } = useServices()
const connectivity = useConnectivityStore()
const access = useAccountAccess()
const ui = useUiStore()
const data = useCardData(() => id.value)

const text = ref('')
const title = ref('')
const placeUrl = ref('')
const ready = ref(false)
const busy = ref(false)
/** What Share is waiting for: the photo to be sent, or the address of the visit's page. */
const waiting = ref<'photo' | 'link' | null>(null)

// ---- the photo: one of those the person added on the latest day they added any, as long as this phone has it ----
interface Picture {
  id: string
  data: PhotoData
  src: string | null
}
const DAY_MS = 12 * 3600_000
const MAX_PICTURES = 4
const NOT_USED = ['rejected', 'taken_down', 'removed']
const pictures = shallowRef<Picture[]>([])
const chosen = ref<string | null>(null)
let gone = false

async function loadPictures(): Promise<void> {
  const photos = access.photos
  if (photos === null || !access.photosOn.value) return
  const rows = (await photos.mine({ placeId: id.value })).filter((r) => !NOT_USED.includes(r.serverState ?? ''))
  const newest = Math.max(0, ...rows.map((r) => r.createdAt))
  const lately = rows.filter((r: MyPhotoRow) => newest - r.createdAt < DAY_MS).sort((a, b) => a.createdAt - b.createdAt).slice(0, MAX_PICTURES)
  const out: Picture[] = []
  for (const r of lately) {
    const d = await photos.picture(r)
    if (d === null) continue
    const blob = d instanceof Blob ? d : new Blob([await d.arrayBuffer()], { type: 'image/jpeg' })
    out.push({ id: r.clientId, data: d, src: typeof URL.createObjectURL === 'function' ? URL.createObjectURL(blob) : null })
  }
  if (gone) {
    drop(out)
    return
  }
  pictures.value = out
  chosen.value = out[0]?.id ?? null
}
function drop(list: readonly Picture[]): void {
  for (const p of list) if (p.src !== null) URL.revokeObjectURL(p.src)
}
onBeforeUnmount(() => {
  gone = true
  drop(pictures.value)
})
/** A tap on the photo that goes leaves it out; on another, that one goes. */
function choose(pid: string): void {
  chosen.value = chosen.value === pid ? null : pid
}

// ---- the words: made once, when the place has been read; from then on they are the person's ----
const comment = shallowRef<{ clientId: string; text: string } | null>(null)
async function ownComment(): Promise<void> {
  if (access.comments === null) return
  const rows = await access.comments.forPlace(id.value)
  comment.value = rows.find((r) => r.state !== 'failed' && !NOT_USED.includes(r.serverState ?? '')) ?? null
}
let made = false
watch(
  () => data.model.value,
  async (m) => {
    if (m === null || made) return
    made = true
    try {
      await ownComment()
      await loadPictures()
    } catch (e) {
      log.warn('share', 'the comment or the photos of a visit could not be read', { error: e instanceof Error ? e.name : 'error' })
    }
    const s = visitShare({ model: m, at: data.target.value, today: data.today.value, comment: comment.value?.text ?? null, websiteUrl: config.websiteUrl })
    text.value = s.text
    title.value = s.title
    placeUrl.value = s.placeUrl
    ready.value = true
  },
  { immediate: true },
)

// The box is as tall as its words, so that all of what goes is on the page (the page scrolls, Share stays at its foot).
const box = ref<HTMLTextAreaElement | null>(null)
watch([text, ready], async () => {
  await nextTick()
  const el = box.value
  if (el === null || el.scrollHeight === 0) return
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight + 2}px`
})
// "Your visit is saved", with its own Share, has said what it had to: it would lie over the button here.
for (const x of ui.toasts.filter((y) => y.text === t('visit.sent'))) ui.dismissToast(x.id)

/** The visit can have a page of its own: signed in, with a connection. */
const canLink = computed(() => access.signedIn.value && access.api !== null && connectivity.online)
/** What the link shows, and to whom: said before it is made. */
const linkText = computed(() => {
  if (!canLink.value) return t('share.link_place')
  if (chosen.value !== null) return comment.value !== null ? t('share.link_both') : t('share.link_photo')
  return comment.value !== null ? t('share.link_comment') : t('share.link')
})
const goText = computed(() => (waiting.value === 'photo' ? t('share.sending_photo') : waiting.value === 'link' ? t('share.making') : t('share.go')))

async function go(): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    const picture = pictures.value.find((p) => p.id === chosen.value) ?? null
    const link = await visitLink(
      {
        signedIn: () => access.signedIn.value,
        online: () => connectivity.online,
        api: access.api,
        photos: access.photos,
        send: () => access.sync.trigger('enqueue'),
        now: () => clock.now(),
        sleep: (ms) => new Promise((done) => clock.after(ms, done)),
        onStep: (step) => (waiting.value = step),
        gone: () => gone,
      },
      { placeId: id.value, day: data.model.value?.visited?.on ?? data.today.value, photo: picture?.id ?? null, comment: comment.value?.clientId ?? null },
    )
    if (gone) return
    const words = text.value.trim()
    const mine = 'url' in link
    const url = mine ? link.url : placeUrl.value
    const all = withLink(words, url)
    await copyText(all)
    // The visit's page has the photo, and gives the post its preview. Without that page the photo itself goes, and the
    // address with the words: an app shown a picture makes no preview.
    const alone = !mine && picture !== null
    const r = await share.share({
      title: title.value,
      ...(alone ? { text: all, picture: picture.data } : { ...(words !== '' ? { text: words } : {}), url }),
    })
    if (!mine && canLink.value) ui.toast(t('share.place_only'))
    if (r === 'shared') emit('close')
    else if (r === 'unsupported') ui.toast((await copyText(all)) ? t('share.copied') : t('share.failed'))
  } catch (e) {
    log.warn('share', 'a visit could not be shared', { error: e instanceof Error ? e.name : 'error' })
    ui.toast(t('share.failed'))
  } finally {
    busy.value = false
    waiting.value = null
  }
}
</script>

<template>
  <FullLayer :title="t('share.title')" testid="share" @close="emit('close')">
    <p v-if="!ready" class="loading" data-testid="share-loading">{{ t('common.loading') }}</p>
    <form v-else class="share" @submit.prevent="go">
      <template v-if="pictures.length">
        <ul class="pics" data-testid="share-photos">
          <li v-for="(p, i) in pictures" :key="p.id">
            <button type="button" class="pic" :aria-pressed="chosen === p.id" :aria-label="t('share.photo', { n: i + 1 })" data-testid="share-photo" @click="choose(p.id)">
              <img v-if="p.src" :src="p.src" alt="" />
            </button>
          </li>
        </ul>
        <p class="hint" data-testid="share-photo-hint">{{ pictures.length > 1 ? t('share.photo_choose') : t('share.photo_single') }}</p>
      </template>
      <label class="label" :for="`${uid}-text`">{{ t('share.label') }}</label>
      <textarea :id="`${uid}-text`" ref="box" v-model="text" class="text" rows="8" dir="auto" :aria-describedby="`${uid}-link ${uid}-facebook`" data-testid="share-text" />
      <p :id="`${uid}-link`" class="hint" data-testid="share-link">{{ linkText }}</p>
      <p :id="`${uid}-facebook`" class="hint" data-testid="share-facebook">{{ t('share.facebook') }}</p>
      <div class="foot">
        <button type="submit" class="primary" data-testid="share-go" :disabled="busy" aria-live="polite">{{ goText }}</button>
      </div>
    </form>
  </FullLayer>
</template>

<style scoped>
.loading { margin: var(--s-6) 0; color: var(--muted); }
.share { display: flex; flex-direction: column; gap: var(--s-2); min-height: 100%; }
.pics { display: flex; flex-wrap: wrap; gap: var(--s-3); margin: 0; padding: 0; list-style: none; }
.pic { width: 96px; height: 96px; padding: 0; border: 1px solid var(--edge); border-radius: var(--r-ctl); overflow: hidden; background: var(--rule); opacity: 0.55; }
.pic[aria-pressed='true'] { opacity: 1; outline: 3px solid var(--open); outline-offset: 2px; }
.pic img { width: 100%; height: 100%; object-fit: cover; display: block; }
.label { font-weight: 600; margin-top: var(--s-3); }
.text {
  font: inherit; line-height: var(--lh-body); padding: var(--s-3); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: var(--panel); color: var(--ink); resize: none; min-height: 8em;
}
.hint { margin: 0; color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
/* stays in view at the foot of the layer's scrolling body, above the keyboard */
.foot { position: sticky; bottom: 0; margin-top: auto; padding: var(--s-3) 0; background: var(--panel); }
.primary { width: 100%; min-height: var(--target); border: 0; border-radius: var(--r-ctl); background: var(--open); color: var(--on-open); font: inherit; font-weight: 600; }
.primary:disabled { opacity: 0.5; }
</style>
