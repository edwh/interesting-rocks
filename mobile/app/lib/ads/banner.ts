// The life of the advertising network's banner (decision I-21 item 1, decision I-38). The banner is drawn by Google's
// kit natively, over the web view, at the bottom of the screen: it does not know what the page shows. So the page says,
// through `want`, whether the slot is on the screen and uncovered right now (lib/ads/cover.ts), and this decides every
// call to the kit, one call at a time, each acting on what is wanted when its turn comes:
//
//   1. Consent first, once a start, at the first moment the banner is wanted (so never before the Welcome sheet and the
//      offer of alerts are done with, and never on a screen without the slot): ask for the consent information; show
//      Google's form only if it is required and available; start the kit only if adverts may then be requested, which
//      here means only after Google's form has been answered on this phone (mayAskForAdverts, below). Where
//      the person must be able to change their choice, `choicesOffered` says so, and Settings offers "Advertising
//      choices" (`showChoices`). With no answer from the consent kit, it is asked again a minute later.
//   2. The slot's height for the banner: the adaptive size for the slot's width, asked before the banner is, so the
//      slot is tall enough before anything is drawn (bannerSlotHeight).
//   3. The banner: shown when wanted, hidden (kept) when not, put back when wanted again. A failed load destroys the
//      kit's banner: the slot shows the owner's own advertisement or the placeholder, and the banner is asked for again
//      a minute later while it is still wanted. A change of width (a turn of the device, a window made wider or
//      narrower, an iPad sharing its screen) takes the banner away and asks for one of the new width.
//
// The iPhone and iPad kit (the plugin's iOS code, read for 8.5.1) differs from Android's, and the owner's other app
// learned each difference the hard way; so where `port.platform` is 'ios':
//   - its banner view goes up only when the advert ARRIVES, so a hide sent while it is still loading finds nothing to
//     hide, and the advert then appears over whatever covers the slot. A banner whose advert is not on the screen is
//     therefore taken away (removed), never hidden; only one on the screen is hidden.
//   - a failed load keeps the kit's view (with its listener); it is removed at once, so nothing can put it up later.
//   - a refused resume leaves a loading banner behind: it is removed (as on Android).
// And on both: showBanner and resumeBanner never answer when the kit finds no view to draw in (iOS, with no root view),
// so the calls on the banner (show, hide, resume, remove) are given CALL_LIMIT_MS; one that does not answer in time
// counts as failed, so the queue of calls never stops.
//
// Nothing about the person is handed to the kit here or in the adapter: no position, no search, no account, no place.
import type { AdConsentInfo, AdNetworkPort, AppLog, Cancel, Clock } from '@rocks/core/ports'

/** How soon a failed consent request, start or advert is tried again. */
export const RETRY_MS = 60_000
/** How long a call on the banner may go unanswered before it counts as failed (the owner's other app uses 10 s). */
export const CALL_LIMIT_MS = 10_000
/** The slot's own height (decision I-21) and the most an adaptive banner can be (Google: at most 90 dp). */
export const SLOT_MIN_PX = 50
export const SLOT_MAX_PX = 90

/** The slot's height above the gesture inset for a banner of this height: never less than the slot, never more than 90. */
export function bannerSlotHeight(bannerPx: number | null): number {
  if (bannerPx === null || !Number.isFinite(bannerPx) || bannerPx <= SLOT_MIN_PX) return SLOT_MIN_PX
  return Math.min(SLOT_MAX_PX, Math.ceil(bannerPx))
}

/**
 * Whether adverts may be asked for under Google's answer. Google's own rule is `canRequestAds`, which is true when no
 * choice is needed (status not_required) as well as when one was given. The rule was written when the app was offered
 * only in the UK and Ireland, where the law asks for consent, so "no choice needed" there only means that no consent
 * message reaches the app (its message not yet published, or not yet delivered): then none is asked for, as the privacy
 * notice says (Google's form first, before any advertisement is asked for). So an advert is asked for only once Google's
 * form has been answered on this phone (status obtained) in a way that allows it.
 *
 * Since 10 December 2026 the app is offered in every country. Where Google asks for no choice (outside the UK and
 * Europe) the status stays not_required, so under this rule no advert is asked for there at all. That is left so on
 * purpose until the owner says otherwise (requirements.md, reading 29): asking there would change this rule and the
 * privacy notice's sentence about the form.
 */
export function mayAskForAdverts(info: AdConsentInfo): boolean {
  return info.canRequestAds && info.status === 'obtained'
}

export type ConsentStage =
  /** Nothing asked yet this start. */
  | 'not_asked'
  | 'asking'
  /** Google's form is on the screen. */
  | 'form'
  /** Adverts may be requested. */
  | 'allowed'
  /** The person's choice allows none: none are requested this start, unless they change it in Settings. */
  | 'refused'
  /** The consent kit gave no answer: asked again a minute later. */
  | 'failed'

export interface AdBannerSnapshot {
  /** The network is absent in this copy of the app: nothing below ever changes. */
  absent: boolean
  consent: ConsentStage
  /** An advert is on the screen over the slot now. */
  shown: boolean
  /** The slot's height above the gesture inset (bannerSlotHeight of the banner's size, once known). */
  slotHeight: number
  /** Settings offers "Advertising choices". */
  choicesOffered: boolean
}

export interface AdBannerDeps {
  port: AdNetworkPort
  clock: Pick<Clock, 'after' | 'now'>
  log: Pick<AppLog, 'info' | 'warn'>
  /** Called after every change of the snapshot. */
  onChange?: (s: AdBannerSnapshot) => void
  /** The slot's height kept from an earlier start, so the first paint is already right. */
  keptSlotHeight?: number
}

export class AdBanner {
  private readonly port: AdNetworkPort
  private readonly clock: AdBannerDeps['clock']
  private readonly log: AdBannerDeps['log']
  private readonly onChange: (s: AdBannerSnapshot) => void
  private consent: ConsentStage = 'not_asked'
  private choices = false
  private initialized = false
  /** The kit holds a banner of ours (on the screen or hidden). */
  private exists = false
  /** That banner is not hidden. */
  private visible = false
  /** An advert came for that banner. */
  private loaded = false
  private height: number
  private wanted = false
  private width = 0
  /** The width the banner was made for. */
  private madeFor = 0
  private notBefore = 0
  private retry: Cancel | null = null
  private queue: Promise<void> = Promise.resolve()
  private stopListening: Cancel | null = null
  private disposed = false
  /** The iPhone and iPad kit (see the top of this file). */
  private readonly ios: boolean

  constructor(d: AdBannerDeps) {
    this.port = d.port
    this.ios = d.port.platform === 'ios'
    this.clock = d.clock
    this.log = d.log
    this.onChange = d.onChange ?? (() => undefined)
    this.height = bannerSlotHeight(d.keptSlotHeight ?? null)
  }

  snapshot(): AdBannerSnapshot {
    return {
      absent: this.port.absent !== null,
      consent: this.consent,
      shown: this.exists && this.visible && this.loaded && this.wanted,
      // no banner can come (no network, or the person's choice allows none): the slot's own height
      slotHeight: this.port.absent === null && this.consent !== 'refused' ? this.height : SLOT_MIN_PX,
      choicesOffered: this.choices,
    }
  }

  /**
   * The page says whether the slot is on the screen and uncovered, and how wide it is (CSS px). Resolves when the kit
   * has been told (tests wait for it; the page need not).
   */
  want(on: boolean, width: number): Promise<void> {
    if (this.port.absent !== null || this.disposed) return Promise.resolve()
    const w = Math.round(width)
    const turned = this.width !== 0 && w > 0 && w !== this.width
    const was = this.wanted
    this.wanted = on
    if (w > 0) this.width = w
    if (was !== on) this.changed()
    if (turned) return this.renew()
    return this.settle()
  }

  /** Google's form for changing the choice (Settings, "Advertising choices"); then the choice as it now stands. */
  showChoices(): Promise<void> {
    if (this.port.absent !== null || this.disposed) return Promise.resolve()
    return this.enqueue(async () => {
      await this.port.showPrivacyOptionsForm()
      const info = await this.port.requestConsentInfo()
      this.choices = info.privacyOptionsRequired
      if (mayAskForAdverts(info)) {
        if (this.consent !== 'allowed') this.consent = 'allowed'
      } else {
        this.consent = 'refused'
        await this.takeAway()
      }
      this.changed()
    }).then(() => this.settle())
  }

  /** Stops listening and forgets the retry; the banner, if any, is taken away. */
  dispose(): Promise<void> {
    this.disposed = true
    this.retry?.()
    this.retry = null
    this.stopListening?.()
    this.stopListening = null
    return this.enqueue(() => this.takeAway())
  }

  private changed(): void {
    this.onChange(this.snapshot())
  }

  private enqueue(step: () => Promise<void>): Promise<void> {
    const run = this.queue.then(step)
    this.queue = run.catch(() => undefined)
    return run
  }

  /** A call on the banner, given CALL_LIMIT_MS to answer; after that it counts as failed. */
  private limited(what: string, call: () => Promise<void>): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let done = false
      const stop = this.clock.after(CALL_LIMIT_MS, () => {
        if (done) return
        done = true
        reject(new Error(`the kit gave no answer to ${what} in ${CALL_LIMIT_MS / 1000} s`))
      })
      call().then(
        () => {
          if (done) return
          done = true
          stop()
          resolve()
        },
        (e: unknown) => {
          if (done) return
          done = true
          stop()
          reject(e instanceof Error ? e : new Error(String(e)))
        },
      )
    })
  }

  /** iOS: the kit may still hold a banner view (a failed or unanswered load); removing it means it never goes up. */
  private async dropKept(): Promise<void> {
    try {
      await this.limited('remove', () => this.port.removeBanner())
    } catch (e) {
      this.log.warn('ads', 'the banner could not be taken away', { error: e instanceof Error ? e.message : String(e) })
    }
  }

  private later(stage: string, e: unknown): void {
    this.log.info('ads', 'the advertising network will be asked again in a minute', { stage, error: e instanceof Error ? e.message : String(e) })
    this.notBefore = this.clock.now() + RETRY_MS
    this.retry?.()
    this.retry = this.clock.after(RETRY_MS, () => {
      this.retry = null
      void this.settle()
    })
  }

  private listen(): void {
    if (this.stopListening !== null) return
    this.stopListening = this.port.onBanner((e) => {
      if (e.kind === 'loaded') {
        this.loaded = true
        // An advert that came while the slot was covered stays hidden until the slot is uncovered.
        if (!this.wanted) void this.settle()
      } else if (e.kind === 'failed') {
        // The kit has taken its banner off: the slot shows our own advertisement or the placeholder meanwhile.
        this.exists = false
        this.visible = false
        this.loaded = false
        // iOS keeps the failed banner's view and listener: removed, so that nothing can put it up later
        if (this.ios) void this.enqueue(() => this.dropKept())
        this.later('load', e.reason)
      } else if (e.height > 0) {
        this.height = bannerSlotHeight(e.height)
      }
      this.changed()
    })
  }

  /** Brings the kit in line with what is wanted now. */
  private settle(): Promise<void> {
    return this.enqueue(async () => {
      if (this.disposed) return
      if (!this.wanted) {
        if (this.exists && this.visible) {
          // iOS: a banner whose advert has not arrived has no view to hide, and would go up over the cover when it
          // does: it is taken away instead, and asked for afresh when the slot is uncovered.
          if (this.ios && !this.loaded) return this.takeAway()
          this.visible = false
          this.changed()
          try {
            await this.limited('hide', () => this.port.hideBanner())
          } catch (e) {
            this.log.warn('ads', 'the banner could not be hidden', { error: e instanceof Error ? e.message : String(e) })
          }
        }
        return
      }
      if (this.clock.now() < this.notBefore) return
      if (!(await this.consented())) return
      // (the form may have been answered on a screen the person has since left)
      if (!this.wanted || this.disposed) return
      if (!this.initialized) {
        try {
          await this.port.initialize()
          this.initialized = true
        } catch (e) {
          return this.later('start', e)
        }
      }
      this.listen()
      if (this.exists) {
        if (!this.visible) {
          try {
            await this.limited('resume', () => this.port.resumeBanner())
            this.visible = true
          } catch (e) {
            this.log.warn('ads', 'the banner could not be shown again', { error: e instanceof Error ? e.message : String(e) })
            await this.takeAway()
            return this.later('resume', e)
          }
          this.changed()
        }
        return
      }
      try {
        // The slot is made tall enough for the banner before the banner is asked for.
        this.height = bannerSlotHeight(await this.port.adaptiveHeight(this.width))
        this.changed()
        this.madeFor = this.width
        this.exists = true
        this.visible = true
        this.loaded = false
        await this.limited('show', () => this.port.showBanner())
      } catch (e) {
        const asked = this.exists
        this.exists = false
        this.visible = false
        this.changed()
        // iOS: a show that failed or gave no answer may still have left the kit a view that would go up by itself
        if (this.ios && asked) await this.dropKept()
        return this.later('show', e)
      }
      this.changed()
    })
  }

  /** The consent order (see the top of this file). True when adverts may be requested. */
  private async consented(): Promise<boolean> {
    if (this.consent === 'allowed') return true
    if (this.consent === 'refused') return false
    try {
      this.consent = 'asking'
      let info = await this.port.requestConsentInfo()
      if (info.status === 'required' && info.formAvailable) {
        this.consent = 'form'
        this.changed()
        info = await this.port.showConsentForm()
      }
      this.choices = info.privacyOptionsRequired
      this.consent = mayAskForAdverts(info) ? 'allowed' : 'refused'
    } catch (e) {
      this.consent = 'failed'
      this.changed()
      this.later('consent', e)
      return false
    }
    this.changed()
    return this.consent === 'allowed'
  }

  /** Takes the banner away altogether (not only off the screen). */
  private async takeAway(): Promise<void> {
    if (!this.exists) return
    this.exists = false
    this.visible = false
    this.loaded = false
    this.changed()
    try {
      await this.limited('remove', () => this.port.removeBanner())
    } catch (e) {
      this.log.warn('ads', 'the banner could not be taken away', { error: e instanceof Error ? e.message : String(e) })
    }
  }

  /** The width changed: the banner is made for one width, so it is taken away and asked for afresh. */
  private renew(): Promise<void> {
    void this.enqueue(async () => {
      if (this.exists && this.madeFor !== this.width) await this.takeAway()
    })
    return this.settle()
  }
}
