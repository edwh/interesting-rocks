<script setup lang="ts">
// S-25 The advertisement slot (ux.md; REQ-18, decisions.md I-21). The frame's last row, 50 px plus the bottom inset;
// the layout decides when it shows and keeps everything else above it (--ad-slot-h). With an advertisement the whole
// slot is one link, opened through the links port with exactly the list's address; with the placeholder it is quiet
// words, not a link and not focusable, at the same height, so nothing moves when an advertisement comes or goes.
//
// The advertising network (decision I-38), where this copy of the app has it (an Android or iPhone build with Google's
// kit): its banner is drawn natively over this slot, so the slot says, every time something changes, whether it is on
// the screen and uncovered (lib/ads/cover.ts) and how wide it is (on an iPad's wide window, the whole width), and shows
// nothing of its own while the banner is there. Anything that opens over the screen (a sheet, a layer, the menu, a
// dialog), the keyboard, anything else standing over the slot, the app going off the screen and the slot itself going
// takes the banner off; under it the slot shows the owner's advertisement or the placeholder as before. Where the
// network is absent (a browser, a phone build without the AdMob ids) none of this runs.
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { t } from '@rocks/core/text'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
import { bannerHold, slotCovered, takesText } from '~/lib/ads/cover'
import { useServices } from '~/composables/useServices'
import { useAdNetworkStore } from '~/stores/adNetwork'
import { useAdsStore } from '~/stores/ads'
import { useUiStore } from '~/stores/ui'

const props = withDefaults(defineProps<{ networkReady?: boolean }>(), { networkReady: false })
const ads = useAdsStore()
const net = useAdNetworkStore()
const { links, log } = useServices()
// The account side, when the app provides it, runs the ads job on the sync engine (taken here: inject works in setup).
const sync = inject(ACCOUNT_ACCESS_KEY, null)?.sync ?? null

const ad = computed(() => (ads.fill.kind === 'ad' ? ads.fill.ad : null))
const pictureFailed = ref(false)
watch(
  () => ad.value?.id,
  () => {
    pictureFailed.value = false
  },
)
const picture = computed(() => (ad.value === null || pictureFailed.value ? null : ads.imageUrl(ad.value)))
const name = computed(() => (ad.value === null ? '' : t('ad.link_label', { advertiser: ad.value.advertiser, title: ad.value.title })))

function open(e: Event): void {
  e.preventDefault()
  const a = ad.value
  if (a === null) return
  links.openExternal(a.url).catch((err) => log.warn('ads', 'the advertisement could not be opened', { error: err instanceof Error ? err.message : String(err) }))
}

onMounted(() => {
  void ads.start(sync)
})

// ---- the network's banner (decision I-38) ----
const root = ref<HTMLElement | null>(null)
const typing = ref(false)
const covered = ref(false)
const visible = ref(typeof document === 'undefined' || document.visibilityState !== 'hidden')
const width = ref(0)
let ui: ReturnType<typeof useUiStore> | null = null
let looking: ReturnType<typeof setTimeout> | null = null

function measure(): void {
  const el = root.value
  if (el === null || typeof document === 'undefined') return
  width.value = el.getBoundingClientRect().width || (typeof window === 'undefined' ? 0 : window.innerWidth)
  covered.value = typeof document.elementFromPoint === 'function' && slotCovered(el, (x, y) => document.elementFromPoint(x, y))
}
/** Looks now, and once more when an opening or closing layer has had time to settle. */
function look(): void {
  measure()
  if (looking !== null) clearTimeout(looking)
  looking = setTimeout(() => {
    looking = null
    measure()
  }, 250)
}
const onFocus = (): void => {
  typing.value = takesText(document.activeElement)
}
const onVisibility = (): void => {
  visible.value = document.visibilityState !== 'hidden'
}

if (!net.absent) {
  ui = useUiStore()
  const u = ui
  const hold = computed(() =>
    bannerHold({
      slotShown: true,
      firstStartDone: props.networkReady,
      layersOpen: u.depth,
      typing: typing.value,
      covered: covered.value,
      online: ads.online,
      visible: visible.value,
    }),
  )
  watch([hold, width], ([h, w]) => void net.want(h === null, w).catch(() => undefined), { flush: 'post' })
  watch([() => u.depth, () => u.toasts.length, () => props.networkReady], look, { flush: 'post' })
  onMounted(() => {
    look()
    document.addEventListener('focusin', onFocus)
    document.addEventListener('focusout', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('resize', look)
    void net.want(hold.value === null, width.value).catch(() => undefined)
  })
  onBeforeUnmount(() => {
    if (looking !== null) clearTimeout(looking)
    document.removeEventListener('focusin', onFocus)
    document.removeEventListener('focusout', onFocus)
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('resize', look)
    // The slot goes (a screen without it): the banner goes with it.
    void net.want(false, width.value).catch(() => undefined)
  })
}
const networkShown = computed(() => ads.fill.kind === 'network')
</script>

<template>
  <aside ref="root" class="ad-slot" data-testid="ad-slot" :data-fill="networkShown ? 'network' : ad ? 'ad' : 'placeholder'" :aria-label="t('ad.label')">
    <!-- The network's banner is drawn by the phone over this place; the slot keeps it clear and shows nothing of its own. -->
    <div v-if="networkShown" class="ad-network" data-testid="ad-slot-network" />
    <a
      v-else-if="ad"
      class="ad-link"
      data-testid="ad-slot-link"
      :href="ad.url"
      target="_blank"
      rel="noopener noreferrer sponsored"
      :aria-label="name"
      @click="open"
    >
      <img
        v-if="picture"
        class="ad-picture"
        data-testid="ad-slot-picture"
        :src="picture"
        alt=""
        width="42"
        height="42"
        decoding="async"
        referrerpolicy="no-referrer"
        @error="pictureFailed = true"
      />
      <span class="ad-words">
        <span class="ad-label" data-testid="ad-slot-label">{{ t('ad.label_from', { advertiser: ad.advertiser }) }}</span>
        <span class="ad-line">
          <span class="ad-title" data-testid="ad-slot-title">{{ ad.title }}</span>
          <span v-if="ad.text" class="ad-text" data-testid="ad-slot-text">{{ ad.text }}</span>
        </span>
      </span>
    </a>
    <div v-else class="ad-quiet" data-testid="ad-slot-placeholder">
      <span class="ad-label">{{ t('ad.label') }}</span>
      <span class="ad-line ad-muted">{{ t('ad.placeholder') }}</span>
    </div>
  </aside>
</template>

<style scoped>
/* The height is the layout's --ad-slot-h (50 px plus the bottom inset); the words sit in the 50 px above the inset. */
.ad-slot {
  position: absolute; left: 0; right: 0; bottom: 0; z-index: 80;
  height: var(--ad-slot-h, calc(50px + var(--safe-bottom)));
  padding: 0 var(--safe-right) var(--safe-bottom) var(--safe-left);
  background: var(--panel); color: var(--ink); border-top: 1px solid var(--rule);
  overflow: hidden;
}
.ad-link, .ad-quiet {
  display: flex; align-items: center; gap: var(--s-4);
  height: 100%; padding: 0 var(--page-pad);
  color: inherit; text-decoration: none;
}
.ad-quiet { flex-direction: column; align-items: flex-start; justify-content: center; gap: 0; }
.ad-network { height: 100%; }
/* A wide window (ux.md 1.5): the strip keeps its place along the bottom; what is in it stays a phone's width, in the middle. */
.is-wide .ad-link, .is-wide .ad-quiet { max-width: 36rem; margin: 0 auto; }
.is-wide .ad-quiet { align-items: center; text-align: center; }
.ad-link:focus-visible { outline: 3px solid var(--sand); outline-offset: -3px; }
.ad-picture { flex: none; width: 42px; height: 42px; object-fit: cover; border-radius: var(--r-ctl); background: var(--bg); }
.ad-words { display: flex; flex-direction: column; justify-content: center; min-width: 0; flex: 1; }
/* The type follows the Text size setting up to 125 % and no further, so the two lines always fit the 50 px (D-UX-92). */
.ad-label {
  display: block; max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
  font-size: min(var(--fs-label), 15px); line-height: 1.25; letter-spacing: var(--ls-label); text-transform: uppercase; color: var(--muted);
}
.ad-line {
  display: block; max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
  font-size: min(var(--fs-small), 16.25px); line-height: 1.35;
}
.ad-title { font-weight: 600; color: var(--ink); }
.ad-text { margin-left: var(--s-3); color: var(--muted); }
.ad-muted { color: var(--muted); }
</style>
