// The advertising network's banner, as the page sees it (decision I-38): whether it is on the screen over the slot, the
// slot's height for it, and whether Settings offers "Advertising choices". The life of the banner is lib/ads/banner.ts;
// this holds its snapshot reactively, keeps the slot's height for the next start (so the first paint already has it),
// and passes the slot's `want` on. Where the network is absent (a browser, an iPhone or iPad, an Android release
// without the AdMob ids) nothing here ever changes and nothing is asked of anyone: the slot is exactly as before.
import { computed, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { AdBanner, SLOT_MIN_PX, bannerSlotHeight } from '~/lib/ads/banner'
import type { AdBannerSnapshot } from '~/lib/ads/banner'
import { useServices } from '~/composables/useServices'

/** The slot's height for the banner, kept from the last start (CSS px above the gesture inset). */
export const AD_SLOT_HEIGHT_KEY = 'ir.ads.network.slot_h.v1'

export const useAdNetworkStore = defineStore('adNetwork', () => {
  const { adNetwork: port, clock, log, prefs } = useServices()
  const absent = port.absent !== null
  const snap = shallowRef<AdBannerSnapshot>({ absent, consent: 'not_asked', shown: false, slotHeight: SLOT_MIN_PX, choicesOffered: false })
  let banner: AdBanner | null = null
  let starting: Promise<AdBanner> | null = null
  let lastWant: { on: boolean; width: number } | null = null

  function take(s: AdBannerSnapshot): void {
    const was = snap.value.slotHeight
    snap.value = s
    if (s.slotHeight !== was) void prefs.set(AD_SLOT_HEIGHT_KEY, s.slotHeight).catch(() => undefined)
  }

  /** Reads the kept height and makes the banner's controller, once. */
  function start(): Promise<AdBanner> {
    starting ??= (async () => {
      let kept: number | null = null
      try {
        const v = await prefs.get<unknown>(AD_SLOT_HEIGHT_KEY, null)
        kept = typeof v === 'number' ? bannerSlotHeight(v) : null
      } catch {
        kept = null
      }
      banner = new AdBanner({ port, clock, log, onChange: take, keptSlotHeight: kept ?? undefined })
      snap.value = banner.snapshot()
      return banner
    })()
    return starting
  }

  /** The slot says whether it is on the screen and uncovered, and how wide it is. Nothing at all where it is absent. */
  async function want(on: boolean, width: number): Promise<void> {
    if (absent) return
    lastWant = { on, width }
    const b = await start()
    // a later call may have come while the kept height was read: the last word counts
    if (lastWant !== null) await b.want(lastWant.on, lastWant.width)
  }

  /** "Advertising choices" in Settings: Google's form, then the choice as it now stands. */
  async function showChoices(): Promise<void> {
    if (absent) return
    await (await start()).showChoices()
  }

  /** For tests: stop and forget the controller. */
  async function stop(): Promise<void> {
    const b = banner
    banner = null
    starting = null
    lastWant = null
    await b?.dispose()
  }

  return {
    absent,
    snapshot: computed(() => snap.value),
    shown: computed(() => snap.value.shown),
    slotHeight: computed(() => snap.value.slotHeight),
    choicesOffered: computed(() => snap.value.choicesOffered),
    start, want, showChoices, stop,
  }
})
