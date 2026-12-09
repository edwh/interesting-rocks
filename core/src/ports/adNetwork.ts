// The advertising network's port (decision I-21 item 1, decision I-38): Google AdMob, on Android and on the iPhone and
// iPad, in a build that carries Google's kit. The kit draws its banner natively, over the web view, at the bottom of the
// screen; the page keeps the slot's room for it and says when it may be there (mobile/app/lib/ads/banner.ts). Nothing
// of the person is ever handed to the kit through this port: no position, no search text, no account, no place. Every
// method that talks to the kit rejects when the kit fails; the caller decides what follows.
import type { Cancel } from './clock'

/** Why this copy of the app has no network banner. */
export type AdNetworkAbsence =
  /** The web app (the browser tests, a local preview): there is no native kit. */
  | 'browser'
  /** A phone build made without the AdMob ids (an Android release, or an iPhone build without adverts): no kit in it. */
  | 'no_kit'

/**
 * Whose kit it is. Their banners differ (mobile/app/lib/ads/banner.ts): Android's is on the screen from the moment it
 * is shown, while the iPhone's goes up only when its advert arrives, so a hide sent while it loads does nothing.
 */
export type AdNetworkPlatform = 'android' | 'ios'

/** The consent kit's answer about the person's choice (Google's User Messaging Platform). */
export type AdConsentStatus = 'unknown' | 'required' | 'not_required' | 'obtained'

export interface AdConsentInfo {
  status: AdConsentStatus
  /** Google has a consent form for this app that it can show. */
  formAvailable: boolean
  /** Adverts may be requested under the choice as it now stands. */
  canRequestAds: boolean
  /** The person must be offered a way to change their choice (Settings, "Advertising choices"). */
  privacyOptionsRequired: boolean
}

/** What the kit says about the banner, as it happens. */
export type AdBannerEvent =
  /** An advert came and is drawn. */
  | { kind: 'loaded' }
  /** No advert came: the kit has destroyed its banner, and the next show asks afresh. */
  | { kind: 'failed'; reason: string }
  /** The banner's size on screen in CSS px (0 by 0 when it is gone). */
  | { kind: 'size'; width: number; height: number }

export interface AdNetworkPort {
  /** Null when this copy of the app has the network; otherwise why it has none (and every method then rejects). */
  readonly absent: AdNetworkAbsence | null
  /** Whose kit answers (null when absent). */
  readonly platform: AdNetworkPlatform | null
  /** Asks the consent kit for the person's choice as it stands (every start, before anything else). */
  requestConsentInfo(): Promise<AdConsentInfo>
  /** Shows Google's consent form and resolves with the choice made. Only when required and available. */
  showConsentForm(): Promise<AdConsentInfo>
  /** Shows Google's form for changing the choice (Settings, "Advertising choices"). */
  showPrivacyOptionsForm(): Promise<void>
  /** Starts the Mobile Ads kit. Only once adverts may be requested. */
  initialize(): Promise<void>
  /** The adaptive banner's height in CSS px for a slot this many CSS px wide. */
  adaptiveHeight(width: number): Promise<number>
  /** Asks for an advert and draws the banner at the bottom when one comes ('loaded' or 'failed' follow). */
  showBanner(): Promise<void>
  /** Takes the banner off the screen, keeping it. */
  hideBanner(): Promise<void>
  /** Puts a hidden banner back. */
  resumeBanner(): Promise<void>
  /** Takes the banner away altogether: the next show asks for a new one. */
  removeBanner(): Promise<void>
  /** Every event of the banner; the return value stops listening. */
  onBanner(fn: (e: AdBannerEvent) => void): Cancel
}
