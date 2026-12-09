// What a tap on Locate and "My location" do about permission (ux.md S-04, D-UX-20): the position is asked for only
// after the explainer and only when the person has asked for it. The location store is behind a small interface so
// this can be tested with a fake; the page gives it the real store and the dialogs.
import type { PositionPermission } from '@rocks/core/ports'
import { locateState, locateTap } from './locate'
import type { LocateInput } from './locate'

export interface LocationLike {
  /** The state the Locate button reads. */
  state(): LocateInput
  refreshPermission(): Promise<PositionPermission>
  request(): Promise<PositionPermission>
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
}

/** Locate centres at this zoom or closer (S-04). */
const LOCATE_ZOOM = 15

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
    /** Centre the map on a fix at this zoom or closer. */
    private readonly centreOn: (fix: { lat: number; lon: number }, minZoom: number) => void,
    private readonly fixOf: () => { lat: number; lon: number } | null,
    /** At the first fix after the start: the app was opened by a link or a notification, a card or layer is open, or the person has moved the map. */
    private readonly startBlocked: () => boolean = () => true,
  ) {}

  /** The app started with location allowed and the watch running: the first fix may bring the map to the person. */
  armStart(): void {
    if (this.pending === null && this.fixOf() === null) this.pending = 'start'
  }

  /** A fix arrived (the page calls this on every fix; only the first after arming does anything). */
  onFix(): void {
    const p = this.pending
    const fix = this.fixOf()
    if (p === null || fix === null) return
    this.pending = null
    if (p === 'tap') this.follow(fix)
    else if (!this.startBlocked()) this.centreOn(fix, LOCATE_ZOOM)
  }

  private follow(fix: { lat: number; lon: number }): void {
    this.centreOn(fix, LOCATE_ZOOM)
    this.location.setFollow(true)
  }

  /** Makes sure the position is being read, asking first if it must. True when it is (a fix may not have come yet). */
  async ensure(): Promise<boolean> {
    if (this.location.state().fix !== null) return true
    const perm = await this.location.refreshPermission()
    if (perm === 'granted' || perm === 'approximate') {
      this.location.start()
      return true
    }
    if (perm === 'denied') {
      await this.dialogs.denied()
      return false
    }
    if (!(await this.dialogs.explain())) return false
    const after = await this.location.request()
    if (after === 'granted' || after === 'approximate') return true
    await this.dialogs.denied()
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
        if (fix !== null) this.centreOn(fix, LOCATE_ZOOM)
        this.location.setFollow(true)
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
