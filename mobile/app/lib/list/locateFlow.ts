// What a tap on Locate and "My location" do about permission (ux.md S-04, D-UX-20): the position is asked for only
// after the explainer and only when the person has asked for it. The location store is behind a small interface so
// this can be tested with a fake; the page gives it the real store and the dialogs.
import type { PositionPermission } from '@rocks/core/ports'
import { outsideMapArea } from '~/lib/map/rules'
import { locateState, locateTap } from './locate'
import type { LocateInput } from './locate'

export interface LocationLike {
  /** The state the Locate button reads. */
  state(): LocateInput
  refreshPermission(): Promise<PositionPermission>
  request(): Promise<PositionPermission>
  /** An iPhone: the phone's question comes at once, with no explainer of ours before it (I-100). */
  asksPlainly?(): boolean
  start(): void
  setFollow(on: boolean): void
}

export interface LocateDialogs {
  /** The explainer: true when the person chose Allow. */
  explain(): Promise<boolean>
  /** "Location is off for this app". */
  denied(): Promise<void>
  /** The phone's location is switched off: a snackbar. */
  offNote(): void
  /** Only approximate location is allowed, which never gives a position here (D-ARCH-06): a snackbar (D-UX-20). */
  approximate(): void
  /** The person is outside the map's area (ux.md S-04): the note `loc.far`, and the whole country shown. */
  far(): void
}

const isFar = (fix: { lat: number; lon: number }): boolean => outsideMapArea(fix.lat, fix.lon)

/**
 * Locate and the start put the map at this zoom (S-04). It is the closest at which the tiles under the person are sharp:
 * they are held to zoom 14 (I-18), and at 15 the map drew them blown up (Edward, 29 December 2026: "zoom out one level when
 * you are at location because it's showing blurred maps").
 */
export const LOCATE_ZOOM = 14

export class LocateFlow {
  /**
   * What the next fix does (decision I-26): after a tap that had to wait for a position, it centres and follows; after a
   * start with location already allowed, it centres once without following, unless `startBlocked` says the person is
   * looking at something else. Either way only the first fix does it.
   */
  private pending: 'tap' | 'start' | null = null

  constructor(
    private readonly location: LocationLike,
    private readonly dialogs: LocateDialogs,
    /** Centre the map on a fix at this zoom. */
    private readonly centreOn: (fix: { lat: number; lon: number }, zoom: number) => void,
    private readonly fixOf: () => { lat: number; lon: number } | null,
    /** At the first fix after the start: the app was opened by a link or a notification, a card or layer is open, or the person has moved the map. */
    private readonly startBlocked: () => boolean = () => true,
  ) {}

  /** The app started with location allowed and the watch running: the first fix may bring the map to the person. */
  armStart(): void {
    if (this.pending === null && this.fixOf() === null) this.pending = 'start'
  }

  /** The app came back after a while with the watch running: the next fix brings the map to the person, as at a start (I-86). */
  armReturn(): void {
    if (this.pending === null) this.pending = 'start'
  }

  /** A tap is waiting for its first fix, which will finish it. */
  get awaitingFix(): boolean {
    return this.pending === 'tap'
  }

  /**
   * A fix arrived (the page calls this on every fix). The first after arming finishes the tap or the start; and while
   * the map follows, a fix outside the map's area ends the following with the note (S-04: positions can jump).
   */
  onFix(): void {
    const p = this.pending
    const fix = this.fixOf()
    if (fix === null) return
    if (p === null) {
      if (this.location.state().follow && isFar(fix)) {
        this.location.setFollow(false)
        this.dialogs.far()
      }
      return
    }
    this.pending = null
    if (p === 'tap') this.follow(fix)
    else if (!this.startBlocked() && !isFar(fix)) this.centreOn(fix, LOCATE_ZOOM)
  }

  /** Centres on the person and follows; a person the map cannot show is told so and shown the whole country instead. */
  private follow(fix: { lat: number; lon: number }): void {
    if (isFar(fix)) {
      if (this.location.state().follow) this.location.setFollow(false)
      this.dialogs.far()
      return
    }
    this.centreOn(fix, LOCATE_ZOOM)
    this.location.setFollow(true)
  }

  /** Makes sure the position is being read, asking first if it must. True when it is (a fix may not have come yet). */
  async ensure(): Promise<boolean> {
    if (this.location.state().fix !== null) return true
    const perm = await this.location.refreshPermission()
    if (perm === 'granted') {
      this.location.start()
      return true
    }
    // Approximate location gives no position (only a precise one is used), so say so rather than wait for nothing.
    if (perm === 'approximate') {
      this.dialogs.approximate()
      return false
    }
    if (perm === 'denied') {
      await this.dialogs.denied()
      return false
    }
    const plainly = this.location.asksPlainly?.() === true
    if (!plainly && !(await this.dialogs.explain())) return false
    const after = await this.location.request()
    if (after === 'granted') return true
    if (after === 'approximate') this.dialogs.approximate()
    // On an iPhone a no just given is not argued with; the next tap says where to change it (I-100).
    else if (!plainly) await this.dialogs.denied()
    return false
  }

  /** A tap on the Locate button. */
  async tap(): Promise<void> {
    const state = locateState(this.location.state())
    switch (locateTap(state)) {
      case 'explain':
        // The position has to be waited for: the first fix finishes the tap (I-26). Not now or a refusal undoes that.
        this.pending = 'tap'
        if (!(await this.ensure()) && this.pending === 'tap') this.pending = null
        break
      case 'none':
        // Still waiting for the first fix: it will finish this tap.
        this.pending = 'tap'
        break
      case 'follow': {
        const fix = this.fixOf()
        if (fix !== null) this.follow(fix)
        else this.location.setFollow(true)
        break
      }
      case 'stop':
        this.location.setFollow(false)
        break
      case 'denied-dialog':
        await this.dialogs.denied()
        break
      case 'off-note':
        this.dialogs.offNote()
        break
    }
  }
}
