// The rules of the Nearby alerts screen and the while-open mode, with no Vue (architecture.md 5.2: stores are thin).
// It holds what the page knows (the saved choices, what the phone can do and has allowed, the plugin's status, the
// card on screen), derives the one set-up state from it (setup.ts), and does what each button does: ask for a
// permission after its explanation, open the phone's settings, start and stop exploring, start the while-open mode
// when everything is allowed and the app is visible. The stores of the app mirror `state`.
import type { AlertMode, AlertModel, AlertPermissionStatus, AlertSettings, AlertStatus, AlertsPort, AppLog, Prefs, SettingsTarget } from '@rocks/core/ports'
import { POLICY } from '@rocks/core/alerts'
import { codeOf } from '../adapters/alerts/methods'
import { configurePlugin } from './handover'
import type { HandoverDeps } from './handover'
import { channelOf, defaultAlertsPrefs, loadAlertsPrefs, saveAlertsPrefs } from './settings'
import type { AlertsPrefs } from './settings'
import { REQUIRED_DISCLOSURE_VERSION, alertsSetupState } from './setup'
import type { SetupResult } from './setup'

import type { AlertCapabilities } from '@rocks/core/ports'

/** What went wrong with the last Start, in words the screen has (the catalogue's `alerts.status.*`). */
export type StartProblem = 'refused' | 'timeout' | 'not_visible' | 'unavailable' | 'failed'

export interface AlertsState {
  loaded: boolean
  prefs: AlertsPrefs
  capabilities: AlertCapabilities | null
  permissions: AlertPermissionStatus | null
  status: AlertStatus | null
  dataReady: boolean
  setup: SetupResult
  /** A permission is being asked, or the service is starting or stopping. */
  busy: 'requesting' | 'starting' | 'stopping' | null
  startProblem: StartProblem | null
  /** The in-app nearby card, or null. At most one (ux.md S-17). */
  card: AlertModel | null
  /** The while-open mode is watching the position now. */
  whileOpenRunning: boolean
  /**
   * The engine that decides now would answer 'speed' (trips.md 6.2): the plugin's status while exploring runs, the
   * while-open session while it watches. The card says `alerts.status_driving` while it is true.
   */
  quietForSpeed: boolean
  visible: boolean
}

/** The part of the while-open driver the controller needs (WhileOpen implements it). */
export interface WhileOpenLike {
  readonly running: boolean
  readonly quietForSpeed: boolean
  start(): Promise<void>
  stop(): void
  reload(): Promise<void>
  notNow(): Promise<void>
}

export interface AlertsControllerDeps {
  alerts: AlertsPort
  prefs: Prefs
  log: Pick<AppLog, 'info' | 'warn'>
  handover: Pick<HandoverDeps, 'alerts' | 'log' | 'userAgent' | 'prefs' | 'units' | 'canMark' | 'markAccount'>
  whileOpen: WhileOpenLike
  /** The app's own visited path (the marks store), by the place snapshot an alert model carries. */
  markVisited(snap: { placeId: string; name: string; layer: string; lat5: number; lon5: number }): Promise<boolean>
  clock: { now(): number }
}

const START_PROBLEMS: Record<string, StartProblem> = {
  START_REFUSED: 'refused',
  START_TIMEOUT: 'timeout',
  NOT_VISIBLE: 'not_visible',
  UNAVAILABLE: 'unavailable',
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export class AlertsController {
  private prefsNow: AlertsPrefs
  private capabilities: AlertCapabilities | null = null
  private permissions: AlertPermissionStatus | null = null
  private status: AlertStatus | null = null
  private dataReady = false
  private busy: AlertsState['busy'] = null
  private startProblem: StartProblem | null = null
  private card: AlertModel | null = null
  private visible = true
  private loaded = false
  private writes: Promise<void> = Promise.resolve()
  private readonly subs = new Set<(s: AlertsState) => void>()
  private snapshot: AlertsState

  constructor(private readonly d: AlertsControllerDeps) {
    this.prefsNow = defaultAlertsPrefs()
    this.snapshot = this.build()
  }

  get state(): AlertsState {
    return this.snapshot
  }
  subscribe(fn: (s: AlertsState) => void): () => void {
    this.subs.add(fn)
    return () => this.subs.delete(fn)
  }
  /** The saved choices right now (the hand-over reads them). */
  prefsView(): AlertsPrefs {
    return this.prefsNow
  }

  private build(): AlertsState {
    const p = this.prefsNow
    return {
      loaded: this.loaded,
      prefs: p,
      capabilities: this.capabilities,
      permissions: this.permissions,
      status: this.status,
      dataReady: this.dataReady,
      setup: alertsSetupState({
        mode: p.mode,
        capabilities: this.capabilities,
        disclosureVersion: p.disclosureVersion,
        disclosureOpenVersion: p.disclosureOpenVersion,
        permissions: this.permissions,
        dataReady: this.dataReady,
        status: this.status,
        channel: channelOf(p.settings.buzz),
      }),
      busy: this.busy,
      startProblem: this.startProblem,
      card: this.card,
      whileOpenRunning: this.d.whileOpen.running,
      quietForSpeed: this.quietNow(),
      visible: this.visible,
    }
  }
  private quietNow(): boolean {
    if (this.status?.state === 'running' && this.status.quietForSpeed === true) return true
    return this.d.whileOpen.running && this.d.whileOpen.quietForSpeed
  }
  private publish(): void {
    this.snapshot = this.build()
    for (const fn of [...this.subs]) fn(this.snapshot)
  }

  // ---- loading and reading the phone ----

  /** Reads the saved choices. Never throws. */
  async load(): Promise<void> {
    this.prefsNow = await loadAlertsPrefs(this.d.prefs, this.d.log)
    this.loaded = true
    this.publish()
  }

  /** Reads what the phone can do, what it allows and the plugin's status, without ever asking for anything. */
  async refresh(): Promise<void> {
    const a = this.d.alerts
    try {
      this.capabilities = await a.getCapabilities()
    } catch (e) {
      this.d.log.warn('alerts', 'capabilities could not be read', { error: errText(e) })
    }
    try {
      this.permissions = await a.checkPermissions()
    } catch (e) {
      this.d.log.warn('alerts', 'permissions could not be read', { error: errText(e) })
    }
    if (a.available) {
      try {
        this.status = await a.getStatus()
      } catch (e) {
        this.d.log.warn('alerts', 'the status could not be read', { error: errText(e) })
      }
    }
    this.publish()
    await this.syncWhileOpen()
  }

  /** The result of the start-up hand-over (stage B): the status, and whether the places were given. */
  adopt(r: { status: AlertStatus | null; dataReady: boolean }): void {
    if (r.status !== null) this.status = r.status
    this.setDataReady(r.dataReady || this.dataReady)
  }

  setDataReady(on: boolean): void {
    if (this.dataReady === on) return
    this.dataReady = on
    this.publish()
    void this.syncWhileOpen()
  }

  /** The plugin said its status changed. */
  statusChanged(s: AlertStatus): void {
    this.status = s
    if (s.state === 'running') this.startProblem = null
    this.publish()
    void this.syncWhileOpen()
  }

  /** The app came to the front or went to the back. Coming back reads the phone again: the person may have been in its settings. */
  async setVisible(on: boolean): Promise<void> {
    if (this.visible === on) return
    this.visible = on
    this.publish()
    if (on) await this.refresh()
    else await this.syncWhileOpen()
  }

  // ---- what the buttons do ----

  async setMode(mode: AlertMode): Promise<void> {
    const before = this.prefsNow.mode
    if (before === mode) return
    // Exactly one decider (D-ALERT-01): what stops is stopped before what starts.
    if (before === 'whileOpen') this.d.whileOpen.stop()
    if (before === 'exploring' && this.d.alerts.available && this.status !== null && this.status.state !== 'off') {
      try {
        this.status = await this.d.alerts.stop()
      } catch (e) {
        this.d.log.warn('alerts', 'exploring could not be stopped when the mode changed', { error: errText(e) })
      }
    }
    this.card = null
    this.startProblem = null
    this.prefsNow = { ...this.prefsNow, mode }
    await this.save()
    this.publish()
    await this.syncWhileOpen()
  }

  /**
   * "Continue" on the disclosure: the acceptance of the text on screen (the one of the current mode) is kept. Only the
   * background text's acceptance is given to the plugin, so the while-open one never lets exploring start.
   */
  async acceptDisclosure(): Promise<void> {
    this.prefsNow =
      this.prefsNow.mode === 'exploring'
        ? { ...this.prefsNow, disclosureVersion: REQUIRED_DISCLOSURE_VERSION }
        : { ...this.prefsNow, disclosureOpenVersion: REQUIRED_DISCLOSURE_VERSION }
    await this.save()
    await configurePlugin(this.d.handover)
    this.publish()
    await this.refresh()
  }

  /** "Not now" on the disclosure: back to off, nothing asked. */
  async declineDisclosure(): Promise<void> {
    await this.setMode('off')
  }

  /** Asks for notifications (after the explanation screen). A refusal for good is never asked again; the screen routes to settings. */
  async requestNotifications(): Promise<void> {
    await this.request({ notifications: true })
  }
  async requestLocation(): Promise<void> {
    await this.request({ location: true })
  }
  private async request(o: { notifications?: boolean; location?: boolean }): Promise<void> {
    this.busy = 'requesting'
    this.publish()
    try {
      this.permissions = await this.d.alerts.requestPermissions(o)
    } catch (e) {
      this.d.log.warn('alerts', 'a permission could not be asked for', { error: errText(e) })
    }
    this.busy = null
    this.publish()
    await this.refresh()
  }

  /** The route to the phone's settings. The state is read again when the app comes back (setVisible). */
  async openSettings(target: SettingsTarget, channel?: ReturnType<typeof channelOf>): Promise<boolean> {
    try {
      await this.d.alerts.openSettings(channel === undefined ? { target } : { target, channel })
      return true
    } catch (e) {
      this.d.log.warn('alerts', 'the phone settings could not be opened', { target, error: errText(e) })
      return false
    }
  }

  /** Start exploring. Only ever called from a tap while the app is visible (alerts.md 2.2 `start`). */
  async start(): Promise<void> {
    this.busy = 'starting'
    this.startProblem = null
    this.publish()
    try {
      this.status = await this.d.alerts.start()
    } catch (e) {
      const code = codeOf(e)
      this.startProblem = START_PROBLEMS[code] ?? 'failed'
      this.d.log.warn('alerts', 'exploring could not start', { code })
      this.busy = null
      this.publish()
      // Any permission or data refusal sends the person to the state it names after one read (alerts.md 8.2).
      await this.refresh()
      return
    }
    this.busy = null
    this.publish()
  }

  /** Stop exploring. Said at once (`busy`), since the phone's service may take a moment. False when it could not be stopped. */
  async stop(): Promise<boolean> {
    this.busy = 'stopping'
    this.publish()
    let stopped = true
    try {
      this.status = await this.d.alerts.stop()
    } catch (e) {
      stopped = false
      this.d.log.warn('alerts', 'exploring could not be stopped', { error: errText(e) })
    }
    this.busy = null
    this.startProblem = null
    this.publish()
    return stopped
  }

  /** Every change in the settings screen is saved and given to the plugin at once (ux.md S-16 "Writing settings"). */
  async changeSettings(patch: Partial<AlertSettings>): Promise<void> {
    this.prefsNow = { ...this.prefsNow, settings: { ...this.prefsNow.settings, ...patch, quietHours: patch.quietHours ?? this.prefsNow.settings.quietHours } }
    this.publish()
    await this.save()
    await configurePlugin(this.d.handover)
    await this.d.whileOpen.reload()
    // The driving line, worked out again by the reloaded engine (the switch), is told at once, not at the next fix
    // (trips.md 6.2; review 5, L5). While exploring runs, the plugin sends its own status after `configure`.
    if (this.snapshot.quietForSpeed !== this.quietNow()) this.publish()
  }

  /** "Forget which places I have been told about": the told places, the rate log and the diagnostics. */
  async forget(): Promise<boolean> {
    try {
      await this.d.alerts.clearHistory()
      await this.d.whileOpen.reload()
      return true
    } catch (e) {
      this.d.log.warn('alerts', 'the told places could not be forgotten', { error: errText(e) })
      return false
    }
  }

  /**
   * Signing in or out changed whether "Mark visited" is allowed (I-25): the plugin is told with the settings, and the
   * in-app card loses the button at once (the card reads the same rule).
   */
  async markingChanged(): Promise<void> {
    await configurePlugin(this.d.handover)
  }

  /** The units of the app's Settings changed: the plugin is told (its texts use them). */
  async unitsChanged(): Promise<void> {
    await configurePlugin(this.d.handover)
    await this.d.whileOpen.reload()
  }

  /** The marks changed (a visit, a wish): the engine's sets are rebuilt. */
  async marksChanged(): Promise<void> {
    await this.d.whileOpen.reload()
  }

  // ---- the in-app card ----

  /** A new alert replaces any earlier card (ux.md S-17: never more than one). */
  showCard(model: AlertModel): void {
    this.card = model
    this.publish()
  }
  dismissCard(): void {
    if (this.card === null) return
    this.card = null
    this.publish()
  }
  /** "Not now": the places of the card may speak again after 24 hours (D-ALERT-08). */
  async cardNotNow(): Promise<void> {
    const model = this.card
    this.card = null
    this.publish()
    if (model === null) return
    if (this.d.whileOpen.running) await this.d.whileOpen.notNow()
    else if (this.d.alerts.available) {
      // Exploring decided this alert and showed it as a card: the told places are in the plugin's store (D-ALERT-13), so the
      // snooze is the same state operation the notification's Not now makes: the places may speak again after 24 hours.
      const rearmMs = this.d.clock.now() + POLICY.snoozeMs
      try {
        await this.d.alerts.applyStateOps({ ops: model.places.map((p) => ({ op: 'rearm' as const, placeId: p.placeId, rearmMs })) })
      } catch (e) {
        this.d.log.warn('alerts', 'not now could not be stored', { error: errText(e) })
      }
    }
  }
  /** "Mark visited": the app's own visited path; then the card goes. Returns the place's name for the confirmation, or null. */
  async cardVisited(): Promise<string | null> {
    const model = this.card
    const p = model?.kind === 'single' ? model.places[0] : undefined
    if (model === null || p === undefined) return null
    this.card = null
    this.publish()
    const ok = await this.d.markVisited({ placeId: p.placeId, name: p.name, layer: p.layerKey, lat5: p.lat5, lon5: p.lon5 })
    return ok ? p.name : null
  }

  // ---- the while-open mode ----

  /** The mode runs when it is wanted, everything it needs is allowed, and the app is on screen. */
  async syncWhileOpen(): Promise<void> {
    const want = this.prefsNow.mode === 'whileOpen' && this.snapshot.setup.state === 'open' && this.visible
    if (want && !this.d.whileOpen.running) await this.d.whileOpen.start()
    else if (!want && this.d.whileOpen.running) this.d.whileOpen.stop()
    if (!want && this.card !== null && this.prefsNow.mode !== 'exploring') this.card = null
    if (this.snapshot.whileOpenRunning !== this.d.whileOpen.running || this.card !== this.snapshot.card || this.snapshot.quietForSpeed !== this.quietNow()) this.publish()
  }

  /** The while-open session has dealt with a fix: the driving line is published when it changed, and only then. */
  fixHandled(): void {
    if (this.snapshot.quietForSpeed !== this.quietNow()) this.publish()
  }

  private save(): Promise<void> {
    const snapshot = this.prefsNow
    this.writes = this.writes
      .then(() => saveAlertsPrefs(this.d.prefs, snapshot))
      .catch((e: unknown) => this.d.log.warn('alerts', 'alert settings could not be saved', { error: errText(e) }))
    return this.writes
  }
  /** Resolves when every write started so far has finished. */
  settled(): Promise<void> {
    return this.writes
  }
}
