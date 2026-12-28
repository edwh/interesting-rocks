// The whole set-up of nearby alerts from one tap (decision I-28, alerts.md 8.2, ux.md S-16). Choosing a mode, "Turn it
// on" on the first-start offer (I-27) and the status card's one button all come here; each step that is still missing
// then follows by itself as the one before it finishes: the explanation (it waits for its one Continue), the phone's
// notification question (exploring only), the phone's location question, then exploring starts (the while-open mode
// switches on by itself once location is allowed). No step waits on a button whose purpose has to be guessed.
//
// A system question is only ever raised by a tap or by the step before it finishing, and only while the app is on
// screen: if the app leaves the screen in the middle, the chain stops where it is and the card shows the next step with
// its button. The one exception is the phone's settings: the card's "Open settings" leaves the app on purpose, and
// coming back from there carries on by itself. A refusal stops the chain on the mode the person picked; the card says
// what is missing. The rules of each state stay in setup.ts and the calls in controller.ts.
import type { AlertMode, PausedReason, SettingsTarget } from '@rocks/core/ports'
import type { AlertsState } from './controller'
import { REQUIRED_DISCLOSURE_VERSION } from './setup'
import type { SetupAction } from './setup'

/** The part of the controller the chain drives (AlertsController implements it). */
export interface ChainHost {
  readonly state: AlertsState
  subscribe(fn: (s: AlertsState) => void): () => void
  setMode(mode: AlertMode): Promise<void>
  acceptDisclosure(): Promise<void>
  declineDisclosure(): Promise<void>
  requestNotifications(): Promise<void>
  requestLocation(): Promise<void>
  openSettings(target: SettingsTarget): Promise<boolean>
  refresh(): Promise<void>
  start(): Promise<void>
  stop(): Promise<unknown>
}

/**
 * Where a run of the chain ended. `done`: exploring runs or the while-open mode is on. `disclosure`: the explanation is
 * on screen, waiting for its Continue. `data`: waiting for the places (it carries on when they are ready). `refused`: a
 * permission was refused, the phone's location is off, or Start failed; the card says what. `settings`: the phone's
 * settings were opened; coming back carries on. `away`: the app left the screen; nothing more is asked. `off`: nothing
 * is wanted, or another choice took over.
 */
export type ChainEnd = 'done' | 'disclosure' | 'data' | 'refused' | 'settings' | 'away' | 'off'

/** The reasons a pause means exploring was on when the app or the phone stopped (not a choice or a problem). */
const RESUMABLE: readonly PausedReason[] = ['restarted', 'updated', 'killed']

/**
 * Decision I-27: opening the app resumes exploring without a question when it was on when the app or the phone was last
 * stopped and the permissions are still there (the set-up state is `paused`, so every permission rule before it holds).
 * Decision I-34: only Stop, in the app or on the notice, is the person stopping it (the plugin then says `off`); a force
 * stop or a swipe that ended the process is a kill like any other and is resumed. The time limit, which the person set,
 * and a pause for a problem are left alone.
 */
export function resumesOnOpen(s: AlertsState): boolean {
  if (s.prefs.mode !== 'exploring' || !s.visible || s.busy !== null) return false
  if (s.setup.state !== 'paused' || s.status?.state !== 'paused') return false
  const reason = s.status.pausedReason
  return reason !== null && RESUMABLE.includes(reason)
}

const SETTINGS_OF: Partial<Record<SetupAction, SettingsTarget>> = {
  open_notification_settings: 'notifications',
  open_app_settings: 'app',
  open_location_settings: 'location',
}

export class SetupChain {
  /** The mode whose set-up is in progress, or null when none is. */
  private wanted: AlertMode | null = null
  /** The person went to the phone's settings from the card: coming back carries on. */
  private toSettings = false
  private visible: boolean
  private dataReady: boolean
  /** Each run has a number; a newer run (another tap) makes an older one stop at its next step. */
  private run = 0

  constructor(private readonly c: ChainHost) {
    this.visible = c.state.visible
    this.dataReady = c.state.dataReady
    c.subscribe((s) => this.seen(s))
  }

  /** The mode whose set-up is in progress (for the screens and the tests). */
  get pending(): AlertMode | null {
    return this.wanted
  }

  private seen(s: AlertsState): void {
    if (s.visible !== this.visible) {
      this.visible = s.visible
      if (!s.visible && !this.toSettings) {
        // Left the screen in the middle: nothing more is asked or started until the next tap.
        this.wanted = null
      } else if (s.visible && this.toSettings && this.wanted !== null) {
        this.toSettings = false
        const mode = this.wanted
        void this.carryOn(mode, true)
      }
    }
    if (s.dataReady !== this.dataReady) {
      this.dataReady = s.dataReady
      // The places arrived while a set-up waited for them: the step before (the data install) has finished.
      if (s.dataReady && this.wanted !== null && s.visible && !this.toSettings) void this.carryOn(this.wanted, false)
    }
  }

  /** A mode chosen on the Nearby alerts screen: the only tap needed. Off stops whatever runs and asks nothing. */
  async choose(mode: AlertMode): Promise<ChainEnd> {
    this.run++
    this.toSettings = false
    await this.c.setMode(mode)
    if (mode === 'off') {
      this.wanted = null
      return 'off'
    }
    return this.carryOn(mode, false)
  }

  /** Continue on the explanation: it is agreed to, and the steps after it follow. */
  async acceptDisclosure(): Promise<ChainEnd> {
    const mode = this.c.state.prefs.mode
    this.run++
    await this.c.acceptDisclosure()
    if (mode === 'off') return 'off'
    return this.carryOn(mode, false)
  }

  /** Not now on the explanation: back to off, nothing asked. */
  async declineDisclosure(): Promise<void> {
    this.run++
    this.wanted = null
    this.toSettings = false
    await this.c.declineDisclosure()
  }

  /**
   * "Turn it on" (the first-start offer, I-27): exploring, with the explanation agreed to (the offer is that
   * explanation, in its words), then the rest of the chain.
   */
  async turnOnExploring(): Promise<ChainEnd> {
    return this.turnOn('exploring')
  }

  /**
   * "Turn it on" for a mode: the offer showed that mode's explanation, so it is agreed to, and the rest of the chain
   * follows. An iPhone, which cannot explore yet, is offered the while-open mode (decision I-22).
   */
  async turnOn(mode: Exclude<AlertMode, 'off'>): Promise<ChainEnd> {
    this.run++
    this.toSettings = false
    await this.c.setMode(mode)
    if (this.c.state.prefs.disclosureVersion < REQUIRED_DISCLOSURE_VERSION) await this.c.acceptDisclosure()
    return this.carryOn(mode, false)
  }

  /** The status card's one button. Each one carries on with the whole chain from where it is. */
  async act(action: SetupAction): Promise<ChainEnd> {
    const mode = this.c.state.prefs.mode
    if (action === 'stop') {
      this.run++
      this.wanted = null
      await this.c.stop()
      return 'off'
    }
    if (action === 'accept_disclosure') return this.acceptDisclosure()
    if (action === 'none' || mode === 'off') return 'off'
    this.run++
    const target = SETTINGS_OF[action]
    if (target !== undefined) {
      this.wanted = mode
      this.toSettings = true
      const opened = await this.c.openSettings(target)
      if (!opened) {
        this.toSettings = false
        this.wanted = null
        return 'refused'
      }
      return 'settings'
    }
    return this.carryOn(mode, false)
  }

  /** Decision I-27: at start-up and on coming back to the app, exploring that the phone stopped starts again. */
  async resumeOnOpen(): Promise<boolean> {
    if (this.wanted !== null || !resumesOnOpen(this.c.state)) return false
    await this.c.start()
    return this.c.state.setup.state === 'running'
  }

  /** The steps from where the set-up is now; each one starts when the one before has finished. */
  private async carryOn(mode: AlertMode, reread: boolean): Promise<ChainEnd> {
    const mine = ++this.run
    this.wanted = mode
    if (reread) await this.c.refresh()
    const asked = new Set<'notifications' | 'location'>()
    let started = false
    // Each pass does one step; a chain has at most four (explanation, two questions, start).
    for (let pass = 0; pass < 8; pass++) {
      if (mine !== this.run) return 'off'
      if (!this.c.state.visible) return this.end('away')
      if (this.wanted !== mode || this.c.state.prefs.mode !== mode) return 'off'
      const st = this.c.state.setup.state
      switch (st) {
        case 'needs_disclosure':
          return 'disclosure'
        case 'needs_notifications':
          if (asked.has('notifications')) return this.end('refused')
          asked.add('notifications')
          await this.c.requestNotifications()
          continue
        case 'needs_location':
          if (asked.has('location')) return this.end('refused')
          asked.add('location')
          await this.c.requestLocation()
          continue
        case 'needs_data':
          // The places are being installed: the chain waits, and carries on when they are ready (seen()).
          return 'data'
        case 'ready':
        case 'paused':
          if (started) return this.end('refused')
          started = true
          await this.c.start()
          continue
        case 'running':
        case 'open':
          return this.end('done')
        default:
          // Off, unavailable, refused for good, approximate only, the phone's location off: the card says what.
          return this.end(st === 'off' ? 'off' : 'refused')
      }
    }
    return this.end('refused')
  }

  private end(e: ChainEnd): ChainEnd {
    this.wanted = null
    return e
  }
}
