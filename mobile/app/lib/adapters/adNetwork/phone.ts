// The advertising network on a phone (decision I-38): Google AdMob through @capacitor-community/admob (MIT), which
// brings Google's Mobile Ads kit and its consent kit, the User Messaging Platform (both closed source, used under
// Google's terms: LICENSE-ADDITIONAL-PERMISSIONS.md). On Android the plugin is in a debug build and in a release given
// the AdMob ids, and in no other build (mobile/android/app/build.gradle); on an iPhone or iPad only in a build the
// CircleCI job made with adverts (scripts/app/ios-ads.mjs). The banner is drawn by the kit over the web view at the
// bottom of the screen, above the gesture bar or the home bar; the page keeps the slot's room for it. The calls are the
// same on both; how the two kits' banners differ is handled in lib/ads/banner.ts, which reads `platform`.
//
// What is handed to the kit: the banner unit and the slot's width, nothing else. No position, no search text, no
// account, no place, no keywords and no content address. The requests are not marked child-directed or under the age
// of consent: the kit asks for no value (it leaves both unspecified), and the app is for people aged 13 and over. The
// app never asks Apple's tracking question, so on an iPhone the kit never has the advertising identifier; and the
// iPhone kit's own collection of the phone's coarse location is switched off at launch (AppDelegate.swift).
// What the kit collects by itself is in the privacy notice (core/text/privacy.en-GB.md, "Advertisements").
import type { AdBannerEvent, AdConsentInfo, AdConsentStatus, AdNetworkPlatform, AdNetworkPort, Cancel } from '@rocks/core/ports'

interface PluginConsentInfo {
  status: string
  isConsentFormAvailable?: boolean
  canRequestAds: boolean
  privacyOptionsRequirementStatus: string
}
interface Handle {
  remove(): Promise<void>
}
interface AdMobPlugin {
  requestConsentInfo(o?: object): Promise<PluginConsentInfo>
  showConsentForm(): Promise<PluginConsentInfo>
  showPrivacyOptionsForm(): Promise<void>
  initialize(o?: object): Promise<void>
  getAdaptiveBannerSize(o: { width: number }): Promise<{ width: number; height: number }>
  showBanner(o: { adId: string; adSize: string; position: string; margin: number }): Promise<void>
  hideBanner(): Promise<void>
  resumeBanner(): Promise<void>
  removeBanner(): Promise<void>
  addListener(event: string, fn: (info: unknown) => void): Promise<Handle>
}

let loading: Promise<{ p: AdMobPlugin }> | null = null
function load(): Promise<{ p: AdMobPlugin }> {
  loading ??= import('@capacitor-community/admob').then((m) => ({ p: m.AdMob as unknown as AdMobPlugin }))
  return loading
}

/** The plugin's event names and option values, written out so this file needs no enum import. */
const EVENT = { loaded: 'bannerAdLoaded', failed: 'bannerAdFailedToLoad', size: 'bannerAdSizeChanged' } as const
const ADAPTIVE = 'ADAPTIVE_BANNER'
const BOTTOM = 'BOTTOM_CENTER'

const STATUS: Record<string, AdConsentStatus> = { REQUIRED: 'required', NOT_REQUIRED: 'not_required', OBTAINED: 'obtained', UNKNOWN: 'unknown' }
export function consentInfo(i: PluginConsentInfo): AdConsentInfo {
  return {
    status: STATUS[i.status] ?? 'unknown',
    formAvailable: i.isConsentFormAvailable === true,
    canRequestAds: i.canRequestAds === true,
    privacyOptionsRequired: String(i.privacyOptionsRequirementStatus) === 'REQUIRED',
  }
}

/** True when the native side registered the plugin (MainActivity, in a build with the kit). Read from the bridge's global. */
export function adPluginPresent(): boolean {
  const cap = (globalThis as { Capacitor?: { isPluginAvailable?: (n: string) => boolean } }).Capacitor
  try {
    return cap?.isPluginAvailable?.('AdMob') === true
  } catch {
    return false
  }
}

/** `unit` is the banner unit this build asks for (Google's test unit in a debug build); `platform` whose kit it is. */
export function createPhoneAdNetwork(unit: string, platform: AdNetworkPlatform = 'android'): AdNetworkPort {
  return {
    absent: null,
    platform,
    async requestConsentInfo() {
      const { p } = await load()
      return consentInfo(await p.requestConsentInfo())
    },
    async showConsentForm() {
      const { p } = await load()
      return consentInfo(await p.showConsentForm())
    },
    async showPrivacyOptionsForm() {
      const { p } = await load()
      await p.showPrivacyOptionsForm()
    },
    async initialize() {
      const { p } = await load()
      // No testing devices, no child-directed or under-age tags (left unspecified: the kit requires neither), no rating.
      await p.initialize({})
    },
    async adaptiveHeight(width: number) {
      const { p } = await load()
      return (await p.getAdaptiveBannerSize({ width: Math.max(1, Math.floor(width)) })).height
    },
    async showBanner() {
      const { p } = await load()
      // The plugin adds the gesture bar's inset to the margin itself, so the banner stands on the slot's floor.
      await p.showBanner({ adId: unit, adSize: ADAPTIVE, position: BOTTOM, margin: 0 })
    },
    async hideBanner() {
      const { p } = await load()
      await p.hideBanner()
    },
    async resumeBanner() {
      const { p } = await load()
      await p.resumeBanner()
    },
    async removeBanner() {
      const { p } = await load()
      await p.removeBanner()
    },
    onBanner(fn: (e: AdBannerEvent) => void): Cancel {
      let stopped = false
      const handles: Promise<Handle | null>[] = []
      const add = (event: string, map: (info: unknown) => AdBannerEvent): void => {
        handles.push(
          load()
            .then(({ p }) => p.addListener(event, (info) => {
              if (!stopped) fn(map(info))
            }))
            .catch(() => null),
        )
      }
      add(EVENT.loaded, () => ({ kind: 'loaded' }))
      add(EVENT.failed, (info) => {
        const e = (info ?? {}) as { code?: unknown; message?: unknown }
        return { kind: 'failed', reason: `${typeof e.code === 'number' ? e.code : ''} ${typeof e.message === 'string' ? e.message : ''}`.trim() }
      })
      add(EVENT.size, (info) => {
        const s = (info ?? {}) as { width?: unknown; height?: unknown }
        return { kind: 'size', width: Number(s.width) || 0, height: Number(s.height) || 0 }
      })
      return () => {
        stopped = true
        for (const h of handles) void h.then((x) => x?.remove()).catch(() => undefined)
      }
    },
  }
}
