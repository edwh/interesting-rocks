import type { AdBannerEvent, AdConsentInfo, AdNetworkAbsence, AdNetworkPort, Cancel } from '@rocks/core/ports'

/** The consent kit's answer where no choice is needed (outside the regions with consent rules). */
export const CONSENT_NOT_REQUIRED: AdConsentInfo = Object.freeze({ status: 'not_required', formAvailable: false, canRequestAds: true, privacyOptionsRequired: false })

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
 * `failNext(call)` makes the next such call reject. The banner's events are sent by the test: `load()`, `fail()`,
 * `size(w, h)`. A banner exists from showBanner until a failure or removeBanner, as the real kit's does.
 */
export class FakeAdNetwork implements AdNetworkPort {
  readonly calls: Call[] = []
  consentInfo: AdConsentInfo = CONSENT_NOT_REQUIRED
  formAnswer: AdConsentInfo = { status: 'obtained', formAvailable: true, canRequestAds: true, privacyOptionsRequired: true }
  /** What the privacy-options form leaves the choice as (read by the requestConsentInfo that follows it). */
  choicesAnswer: AdConsentInfo | null = null
  adaptive = 56
  /** The banner the kit holds: on the screen or hidden. */
  banner: 'none' | 'shown' | 'hidden' = 'none'
  private failures = new Map<Call, number>()
  private listeners = new Set<(e: AdBannerEvent) => void>()

  constructor(readonly absent: AdNetworkAbsence | null = null) {}

  failNext(call: Call, times = 1): this {
    this.failures.set(call, (this.failures.get(call) ?? 0) + times)
    return this
  }

  /** How many times a call was made. */
  count(call: Call): number {
    return this.calls.filter((c) => c === call).length
  }

  private async call(name: Call): Promise<void> {
    this.calls.push(name)
    if (this.absent !== null) throw new Error(`FakeAdNetwork: no network (${this.absent})`)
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
  async adaptiveHeight(_width: number): Promise<number> {
    await this.call('adaptiveHeight')
    return this.adaptive
  }
  async showBanner(): Promise<void> {
    await this.call('showBanner')
    this.banner = 'shown'
  }
  async hideBanner(): Promise<void> {
    await this.call('hideBanner')
    if (this.banner !== 'none') this.banner = 'hidden'
  }
  async resumeBanner(): Promise<void> {
    await this.call('resumeBanner')
    if (this.banner !== 'none') this.banner = 'shown'
  }
  async removeBanner(): Promise<void> {
    await this.call('removeBanner')
    this.banner = 'none'
  }

  onBanner(fn: (e: AdBannerEvent) => void): Cancel {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  /** An advert came. */
  load(): void {
    this.emit({ kind: 'loaded' })
  }
  /** No advert came: the kit destroys its banner, as the real one does. */
  fail(reason = '3 No fill'): void {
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
