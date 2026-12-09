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

export class LocateFlow {
  constructor(
    private readonly location: LocationLike,
    private readonly dialogs: LocateDialogs,
    /** Centre the map on a fix at this zoom or closer. */
    private readonly centreOn: (fix: { lat: number; lon: number }, minZoom: number) => void,
    private readonly fixOf: () => { lat: number; lon: number } | null,
  ) {}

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
        await this.ensure()
        break
      case 'none':
        break
      case 'follow': {
        const fix = this.fixOf()
        if (fix !== null) this.centreOn(fix, 15)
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
