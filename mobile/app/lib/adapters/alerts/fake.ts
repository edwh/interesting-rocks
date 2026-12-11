import { POLICY, applyOps, fromPersisted, toPersisted } from '@rocks/core/alerts'
import type {
  AlertCapabilities,
  AlertDataFiles,
  AlertModel,
  AlertOutboxRow,
  AlertPermissionStatus,
  AlertSettings,
  AlertStatus,
  AlertsPlugin,
  AlertsPort,
  ChannelHealth,
  ChannelKey,
  ListenerHandle,
  LocationValue,
  MarksSets,
  MarksUpdate,
  NotificationTap,
  PermissionValue,
  PersistedEngineState,
  SettingsTarget,
  StateOp,
} from '@rocks/core/ports'
import { ALERTS_METHODS, pluginError } from './methods'

type EventName = 'statusChanged' | 'outboxChanged' | 'notificationTapped' | 'alertShown'
type Method = (typeof ALERTS_METHODS)[number]

export const OFF_STATUS: AlertStatus = {
  state: 'off',
  pausedReason: null,
  startedAtMs: null,
  lastFixAtMs: null,
  lastAlertAtMs: null,
  watching: null,
  warnings: [],
  lastExit: null,
  dataVersion: null,
  engineVersion: POLICY.policyVersion,
  quietForSpeed: false,
}

export interface FakeCall {
  name: Method
  args: unknown
}

/**
 * A scriptable AlertsPort. By default it is the milestone 1 stand-in: not available, every call rejects with
 * `alerts_unavailable`, listeners are accepted and never fire. `setAvailable(true)` makes it the phone: permissions and
 * the status are values a test sets, `requestPermissions` answers what `requestAnswers` says (and never re-asks a
 * refusal for good), `start` checks what the real plugin checks and rejects with its codes, the outbox and the taps are
 * lists a test fills (a row stays until acknowledged), and events are fired by `emit*`.
 *
 * Failure switches: `setFailing(true)` makes every call reject; `failNext(method, code)` makes the next call of that
 * method reject once with that code (`failAlways` keeps doing so); `hang(method)` makes a call never answer.
 */
export class FakeAlerts {
  available = false
  /** The names of the calls made, in order. */
  readonly calls: Method[] = []
  /** The calls with their arguments, in order. */
  readonly log: FakeCall[] = []

  capabilities: AlertCapabilities = {
    platform: 'android',
    backgroundService: true,
    nativeNotifications: true,
    canBuzz: true,
    playServices: true,
    debug: false,
    pluginVersion: 1,
    engineVersion: POLICY.policyVersion,
    sdkInt: 35,
  }
  permissions: AlertPermissionStatus = {
    notifications: 'prompt',
    location: 'prompt',
    locationServices: true,
    channels: { status: 'ok', buzz: 'ok', sound: 'ok', quiet: 'ok', attention: 'ok' },
  }
  /** What a request answers, per permission (a test sets 'denied' to refuse). */
  requestAnswers: { notifications: PermissionValue; location: LocationValue } = { notifications: 'granted', location: 'precise' }
  status: AlertStatus = { ...OFF_STATUS }
  /** What the page was last given. */
  settings: AlertSettings | null = null
  disclosureVersion = 0
  userAgent: string | null = null
  /** What the last `configure` said about "Mark visited" (I-25); null before any. */
  canMarkVisited: boolean | null = null
  /** The account the last `configure` gave for the visits marked on notifications (I-36); undefined before any. */
  markAccount: string | null | undefined = undefined
  dataFiles: AlertDataFiles | null = null
  marks: Required<MarksSets> = { visited: [], wanted: [], hidden: [] }
  outbox: AlertOutboxRow[] = []
  taps: NotificationTap[] = []
  engineState: PersistedEngineState = { fired: [], alertLog: [] }
  diagnostics: { atMs: number; code: string; detail: string }[] = []
  buzzes: number[][] = []
  /** What lastFixMock answers: whether the phone's latest position came from a mock-location app (null: cannot tell). */
  mockFix: boolean | null = false
  openedSettings: { target: SettingsTarget; channel?: ChannelKey }[] = []
  acked: { outbox: string[]; taps: string[] } = { outbox: [], taps: [] }
  /** Whether `start` finds the app in the foreground. */
  visible = true

  private failing = false
  private failOnce = new Map<Method, string>()
  private failAll = new Map<Method, string>()
  private hung = new Set<Method>()
  private listeners = new Map<EventName, Set<(e: never) => void>>()

  setAvailable(on: boolean): this {
    this.available = on
    return this
  }
  setFailing(on: boolean): void {
    this.failing = on
  }
  failNext(method: Method, code = 'FAKE_FAILURE'): void {
    this.failOnce.set(method, code)
  }
  failAlways(method: Method, code = 'FAKE_FAILURE'): void {
    this.failAll.set(method, code)
  }
  hang(method: Method): void {
    this.hung.add(method)
  }
  clearFailures(): void {
    this.failing = false
    this.failOnce.clear()
    this.failAll.clear()
    this.hung.clear()
  }

  /** The permission values a test sets in one call. */
  setPermissions(p: Partial<AlertPermissionStatus>): void {
    this.permissions = { ...this.permissions, ...p }
  }
  setChannel(key: ChannelKey, health: ChannelHealth): void {
    const channels = this.permissions.channels ?? { status: 'ok', buzz: 'ok', sound: 'ok', quiet: 'ok', attention: 'ok' }
    this.permissions = { ...this.permissions, channels: { ...channels, [key]: health } }
  }
  /** Sets the status and tells the listeners, as the plugin does on every change. */
  setStatus(s: Partial<AlertStatus>): void {
    this.status = { ...this.status, ...s }
    this.emit('statusChanged', { ...this.status })
  }
  addOutboxRow(row: Partial<AlertOutboxRow> & { placeId: string }): AlertOutboxRow {
    const seq = this.outbox.length + 1
    const r: AlertOutboxRow = { id: `row-${seq}`, seq, action: 'visited', atMs: 0, alertId: `alert-${seq}`, snapshot: null, ...row }
    this.outbox.push(r)
    this.emit('outboxChanged', { pending: this.outbox.length })
    return r
  }
  /** A tap on a notification. With `alive` the page hears it now; either way it waits to be taken and acknowledged. */
  addTap(tap: Partial<NotificationTap> & { tapId: string }, alive = false): NotificationTap {
    const t: NotificationTap = { kind: 'place', placeIds: [], navigate: false, problem: null, ...tap }
    this.taps.push(t)
    if (alive) this.emit('notificationTapped', t)
    return t
  }
  /** The card of an alert shown to a visible page (alerts.md D-ALERT-15). */
  emitAlertShown(model: AlertModel, alertId = 'alert-1'): void {
    this.emit('alertShown', { alertId, model })
  }
  listenerCount(event: EventName): number {
    return this.listeners.get(event)?.size ?? 0
  }
  emit(event: EventName, payload: unknown): void {
    for (const fn of [...(this.listeners.get(event) ?? [])]) (fn as (e: unknown) => void)(payload)
  }

  /** Runs a call: records it, applies the switches, then does what the phone would. */
  private async run<T>(name: Method, args: unknown, work: () => T | Promise<T>): Promise<T> {
    this.calls.push(name)
    this.log.push({ name, args })
    if (!this.available) throw new Error('alerts_unavailable')
    if (this.failing) throw new Error('FakeAlerts: failure switch is on')
    const code = this.failOnce.get(name) ?? this.failAll.get(name)
    if (code !== undefined) {
      this.failOnce.delete(name)
      throw pluginError(code, `FakeAlerts: ${name} failed (${code})`)
    }
    if (this.hung.has(name)) return new Promise<T>(() => undefined)
    return work()
  }

  getCapabilities = () => this.run('getCapabilities', undefined, () => ({ ...this.capabilities }))
  checkPermissions = () => this.run('checkPermissions', undefined, () => structuredClone(this.permissions))
  requestPermissions = (o: { notifications?: boolean; location?: boolean }) =>
    this.run('requestPermissions', o, () => {
      const p = this.permissions
      // A refusal for good is never asked again (alerts.md 8.2): the value stays as it is.
      const asks = (v: string): boolean => v === 'prompt' || v === 'prompt-with-rationale'
      this.permissions = {
        ...p,
        notifications: o.notifications && asks(p.notifications) ? this.requestAnswers.notifications : p.notifications,
        location: o.location && asks(p.location) ? this.requestAnswers.location : p.location,
      }
      return structuredClone(this.permissions)
    })
  openSettings = (o: { target: SettingsTarget; channel?: ChannelKey }) =>
    this.run('openSettings', o, () => {
      this.openedSettings.push(o)
    })
  configure = (o: { settings: AlertSettings; disclosureVersion: number; userAgent: string; canMarkVisited: boolean; markAccount?: string | null }) =>
    this.run('configure', o, () => {
      this.settings = structuredClone(o.settings)
      this.disclosureVersion = o.disclosureVersion
      this.userAgent = o.userAgent
      this.canMarkVisited = o.canMarkVisited
      // As the plugin keeps it: only while marking is allowed (I-36).
      this.markAccount = o.canMarkVisited ? (o.markAccount ?? null) : null
      return { stored: true as const }
    })
  setDataFiles = (o: AlertDataFiles) =>
    this.run('setDataFiles', o, () => {
      this.dataFiles = { ...o }
      return { ok: true as const, records: 0, layers: 0 }
    })
  setMarks = (o: MarksUpdate) =>
    this.run('setMarks', o, () => {
      const m = this.marks
      if (o.replace) {
        m.visited = [...(o.replace.visited ?? [])]
        m.wanted = [...(o.replace.wanted ?? [])]
        m.hidden = [...(o.replace.hidden ?? [])]
      }
      for (const k of ['visited', 'wanted', 'hidden'] as const) {
        if (o.add?.[k]) m[k] = [...new Set([...m[k], ...(o.add[k] as string[])])]
        if (o.remove?.[k]) m[k] = m[k].filter((id) => !(o.remove?.[k] as string[]).includes(id))
      }
      return { visited: m.visited.length, wanted: m.wanted.length, hidden: m.hidden.length }
    })
  start = () =>
    this.run('start', undefined, () => {
      const p = this.permissions
      if (this.disclosureVersion < 1) throw pluginError('DISCLOSURE_REQUIRED')
      if (p.notifications !== 'granted') throw pluginError('NOTIFICATIONS_NOT_ALLOWED')
      if (p.location === 'approximate') throw pluginError('LOCATION_NOT_PRECISE')
      if (p.location !== 'precise') throw pluginError('LOCATION_NOT_ALLOWED')
      if (p.locationServices === false) throw pluginError('LOCATION_SERVICES_OFF')
      if (this.dataFiles === null) throw pluginError('DATA_NOT_READY')
      if (!this.visible) throw pluginError('NOT_VISIBLE')
      this.setStatus({ state: 'running', pausedReason: null, startedAtMs: 1 })
      return { ...this.status }
    })
  stop = () =>
    this.run('stop', undefined, () => {
      this.setStatus({ state: 'off', pausedReason: null, startedAtMs: null, watching: null })
      return { ...this.status }
    })
  getStatus = () => this.run('getStatus', undefined, () => ({ ...this.status }))
  drainOutbox = (o?: { limit?: number }) =>
    this.run('drainOutbox', o, () => {
      const limit = o?.limit ?? 100
      const rows = this.outbox.slice(0, limit).map((r) => structuredClone(r))
      return { rows, remaining: Math.max(0, this.outbox.length - rows.length) }
    })
  ackOutbox = (o: { ids: string[] }) =>
    this.run('ackOutbox', o, () => {
      const before = this.outbox.length
      this.outbox = this.outbox.filter((r) => !o.ids.includes(r.id))
      this.acked.outbox.push(...o.ids)
      return { acked: before - this.outbox.length }
    })
  takeTaps = () => this.run('takeTaps', undefined, () => ({ taps: this.taps.map((t) => structuredClone(t)) }))
  ackTap = (o: { tapId: string }) =>
    this.run('ackTap', o, () => {
      this.taps = this.taps.filter((t) => t.tapId !== o.tapId)
      this.acked.taps.push(o.tapId)
    })
  loadEngineState = () => this.run('loadEngineState', undefined, () => structuredClone(this.engineState))
  applyStateOps = (o: { ops: StateOp[] }) =>
    this.run('applyStateOps', o, () => {
      const s = fromPersisted(this.engineState)
      applyOps(s, o.ops)
      this.engineState = toPersisted(s)
    })
  clearHistory = () =>
    this.run('clearHistory', undefined, () => {
      this.engineState = { fired: [], alertLog: [] }
      this.diagnostics = []
    })
  getDiagnostics = () => this.run('getDiagnostics', undefined, () => ({ entries: structuredClone(this.diagnostics) }))
  buzz = (o: { pattern: number[] }) =>
    this.run('buzz', o, () => {
      this.buzzes.push([...o.pattern])
    })
  lastFixMock = () => this.run('lastFixMock', undefined, () => ({ mock: this.mockFix }))

  addListener = (async (event: EventName, fn: (e: never) => void): Promise<ListenerHandle> => {
    this.calls.push('addListener')
    this.log.push({ name: 'addListener', args: event })
    let set = this.listeners.get(event)
    if (!set) this.listeners.set(event, (set = new Set()))
    set.add(fn)
    return { remove: async () => void set.delete(fn) }
  }) as AlertsPlugin['addListener']
  removeAllListeners = async (): Promise<void> => {
    this.calls.push('removeAllListeners')
    this.listeners.clear()
  }
}

export type FakeAlertsPort = FakeAlerts & AlertsPort
