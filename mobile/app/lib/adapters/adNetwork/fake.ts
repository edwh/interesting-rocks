import type { AdBannerEvent, AdConsentInfo, AdNetworkAbsence, AdNetworkPlatform, AdNetworkPort, Cancel } from '@rocks/core/ports'

/** The consent kit's answer where no choice is needed (outside the regions with consent rules, or no message for the app). */
export const CONSENT_NOT_REQUIRED: AdConsentInfo = Object.freeze({ status: 'not_required', formAvailable: false, canRequestAds: true, privacyOptionsRequired: false })
/** The consent kit's answer once Google's form was answered on an earlier start so that adverts may be asked for. */
export const CONSENT_GIVEN: AdConsentInfo = Object.freeze({ status: 'obtained', formAvailable: true, canRequestAds: true, privacyOptionsRequired: false })

type Call =
  | 'requestConsentInfo'
  | 'showConsentForm'
  | 'showPrivacyOptionsForm'
  | 'initialize'
  | 'adaptiveHeight'
  | 'showBanner'
  | 'hideBanner'
  | 'resumeBanner'
  | 'removeBanner'

/**
 * A scriptable advertising network. Every call is recorded in `calls`, in order. `consentInfo` is what the next
 * requestConsentInfo answers; `formAnswer` what the consent form ends with (by default: allowed, choices offered);
 * `failNext(call)` makes the next such call reject; `hangNext(call)` makes it never answer (an iPhone plugin with no
 * root view does that). The banner's events are sent by the test: `load()`, `fail()`, `size(w, h)`. `widths` holds
 * the width of every adaptiveHeight asked.
 *
 * It behaves as the platform's plugin does (`platform`, Android by default):
 * - Android: a banner is on the screen from showBanner (`shown`) until it is hidden, fails or is removed.
 * - iOS (@capacitor-community/admob 8.5.1, ios/Sources/AdMobPlugin/Banner/BannerExecutor.swift): showBanner only starts
 *   the request (`loading`); the view goes up when the advert arrives (`load()`), whatever covers the slot by then. A
 *   hide while it is loading finds no view and does nothing; a resume then is refused and leaves it loading. An advert
 *   refreshed while hidden stays hidden. A failed load keeps the kit's view object (`kept`) until removeBanner.
 */
export class FakeAdNetwork implements AdNetworkPort {
  readonly calls: Call[] = []
  readonly widths: number[] = []
  consentInfo: AdConsentInfo = CONSENT_GIVEN
  formAnswer: AdConsentInfo = { status: 'obtained', formAvailable: true, canRequestAds: true, privacyOptionsRequired: true }
  /** What the privacy-options form leaves the choice as (read by the requestConsentInfo that follows it). */
  choicesAnswer: AdConsentInfo | null = null
  adaptive = 56
  /** The banner the kit holds: on the screen, hidden, or (iOS) asked for and not yet arrived. */
  banner: 'none' | 'loading' | 'shown' | 'hidden' = 'none'
  /** iOS: the kit still holds the view of a failed load, with its delegate. */
  kept = false
  readonly platform: AdNetworkPlatform | null
  private failures = new Map<Call, number>()
  private hangs = new Map<Call, number>()
  private listeners = new Set<(e: AdBannerEvent) => void>()

  constructor(readonly absent: AdNetworkAbsence | null = null, platform: AdNetworkPlatform = 'android') {
    this.platform = absent === null ? platform : null
  }

  failNext(call: Call, times = 1): this {
    this.failures.set(call, (this.failures.get(call) ?? 0) + times)
    return this
  }

  hangNext(call: Call, times = 1): this {
    this.hangs.set(call, (this.hangs.get(call) ?? 0) + times)
    return this
  }

  /** How many times a call was made. */
  count(call: Call): number {
    return this.calls.filter((c) => c === call).length
  }

  private get ios(): boolean {
    return this.platform === 'ios'
  }

  /** Records the call, then fails it or leaves it unanswered when the test said so. */
  private async call(name: Call): Promise<void> {
    this.calls.push(name)
    if (this.absent !== null) throw new Error(`FakeAdNetwork: no network (${this.absent})`)
    const h = this.hangs.get(name) ?? 0
    if (h > 0) {
      this.hangs.set(name, h - 1)
      await new Promise<never>(() => undefined)
    }
    const n = this.failures.get(name) ?? 0
    if (n > 0) {
      this.failures.set(name, n - 1)
      throw new Error(`FakeAdNetwork: ${name} failed`)
    }
  }

  async requestConsentInfo(): Promise<AdConsentInfo> {
    await this.call('requestConsentInfo')
    return { ...this.consentInfo }
  }
  async showConsentForm(): Promise<AdConsentInfo> {
    await this.call('showConsentForm')
    this.consentInfo = { ...this.formAnswer }
    return { ...this.consentInfo }
  }
  async showPrivacyOptionsForm(): Promise<void> {
    await this.call('showPrivacyOptionsForm')
    if (this.choicesAnswer !== null) this.consentInfo = { ...this.choicesAnswer }
  }
  async initialize(): Promise<void> {
    await this.call('initialize')
  }
  async adaptiveHeight(width: number): Promise<number> {
    await this.call('adaptiveHeight')
    this.widths.push(width)
    return this.adaptive
  }
  async showBanner(): Promise<void> {
    await this.call('showBanner')
    this.kept = false
    this.banner = this.ios ? 'loading' : 'shown'
  }
  async hideBanner(): Promise<void> {
    await this.call('hideBanner')
    // iOS: a banner still loading has no view on the screen to hide
    if (this.banner === 'shown') this.banner = 'hidden'
  }
  async resumeBanner(): Promise<void> {
    await this.call('resumeBanner')
    if (this.banner === 'hidden') this.banner = 'shown'
    else if (this.ios) throw new Error('AdMob: not find subView for resumeBanner')
  }
  async removeBanner(): Promise<void> {
    await this.call('removeBanner')
    this.banner = 'none'
    this.kept = false
  }

  onBanner(fn: (e: AdBannerEvent) => void): Cancel {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  /** An advert came. On iOS a banner that was loading goes up now, over whatever is there. */
  load(): void {
    if (this.banner === 'loading') this.banner = 'shown'
    this.emit({ kind: 'loaded' })
  }
  /** No advert came: the kit takes its banner off (Android destroys it; iOS keeps the view object), as the real ones do. */
  fail(reason = '3 No fill'): void {
    if (this.ios && this.banner !== 'none') this.kept = true
    this.banner = 'none'
    this.emit({ kind: 'size', width: 0, height: 0 })
    this.emit({ kind: 'failed', reason })
  }
  size(width: number, height: number): void {
    this.emit({ kind: 'size', width, height })
  }
  private emit(e: AdBannerEvent): void {
    for (const fn of [...this.listeners]) fn(e)
  }
}
