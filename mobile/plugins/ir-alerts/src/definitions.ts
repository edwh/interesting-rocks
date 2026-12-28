// The TypeScript view of the native alerts plugin (alerts.md section 2.2). The wire types are owned by core
// (core/src/ports/alerts.ts, re-exported by core/src/alerts/); this file imports them with `import type`, which is erased
// at build time, and gives the plugin's own names to the ones the design names differently.
import type {
  AlertCapabilities,
  AlertDataFiles,
  AlertDataFilesResult,
  AlertModel,
  AlertOutboxRow,
  AlertPermissionStatus,
  AlertSettings,
  AlertStatus,
  AlertWarning,
  ChannelHealth,
  ChannelKey,
  ListenerHandle,
  LocationValue,
  MarksSets,
  MarksUpdate,
  NotificationTap,
  PausedReason,
  PermissionValue,
  PersistedEngineState,
  ProblemCode,
  SettingsTarget,
  StateOp,
} from '@rocks/core'

export type {
  AlertModel,
  AlertSettings,
  AlertStatus,
  ChannelHealth,
  ChannelKey,
  LocationValue,
  MarksSets,
  MarksUpdate,
  NotificationTap,
  PausedReason,
  PermissionValue,
  PersistedEngineState,
  ProblemCode,
  SettingsTarget,
  StateOp,
}

export type Capabilities = AlertCapabilities
export type PermissionStatus = AlertPermissionStatus
export type DataFiles = AlertDataFiles
export type DataFilesResult = AlertDataFilesResult
export type OutboxRow = AlertOutboxRow
export type Warning = AlertWarning
export type PluginListenerHandle = ListenerHandle

/** The codes a plugin call rejects with (alerts.md 2.2, "Rejection codes"). */
export const REJECTION_CODES = [
  'UNAVAILABLE', // browser, or no service
  'BAD_ARGUMENT',
  'DISCLOSURE_REQUIRED', // stored version below Policy.requiredDisclosureVersion
  'NOTIFICATIONS_NOT_ALLOWED',
  'LOCATION_NOT_ALLOWED',
  'LOCATION_NOT_PRECISE',
  'LOCATION_SERVICES_OFF',
  'DATA_NOT_READY',
  'DATA_MISMATCH', // hash or format differs
  'DATA_UNSUPPORTED', // schema or format version unknown
  'NOT_VISIBLE', // the app is not in the foreground
  'START_REFUSED', // Android refused the service
  'START_TIMEOUT', // no `running` within 5 s
] as const
export type RejectionCode = (typeof REJECTION_CODES)[number]

/** What `getDiagnostics` returns: codes only, never a position, a place id or a path. */
export interface DiagnosticEntry {
  atMs: number
  code: string
  detail: string
}

export interface IrAlertsPlugin {
  getCapabilities(): Promise<Capabilities>
  checkPermissions(): Promise<PermissionStatus>
  requestPermissions(options: { notifications?: boolean; location?: boolean }): Promise<PermissionStatus>
  openSettings(options: { target: SettingsTarget; channel?: ChannelKey }): Promise<void>

  /** `canMarkVisited` (I-25): whether alerts carry "Mark visited"; missing is read as false by the Android side. */
  configure(options: { settings: AlertSettings; disclosureVersion: number; userAgent: string; canMarkVisited: boolean }): Promise<{ stored: true }>
  setDataFiles(options: DataFiles): Promise<DataFilesResult>
  setMarks(options: MarksUpdate): Promise<{ visited: number; wanted: number; hidden: number }>

  /** Exploring on. Must be called while the app is visible, from a tap handler. */
  start(): Promise<AlertStatus>
  stop(): Promise<AlertStatus>
  getStatus(): Promise<AlertStatus>

  drainOutbox(options?: { limit?: number }): Promise<{ rows: OutboxRow[]; remaining: number }>
  ackOutbox(options: { ids: string[] }): Promise<{ acked: number }>
  takeTaps(): Promise<{ taps: NotificationTap[] }>
  ackTap(options: { tapId: string }): Promise<void>

  /** For the while-open engine. */
  loadEngineState(): Promise<PersistedEngineState>
  applyStateOps(options: { ops: StateOp[] }): Promise<void>
  /** Told places, the rate log and diagnostics. */
  clearHistory(): Promise<void>
  getDiagnostics(): Promise<{ entries: DiagnosticEntry[] }>
  /** While-open vibration, a ms on/off pattern. */
  buzz(options: { pattern: number[] }): Promise<void>
  /**
   * Whether the phone's latest position came from a mock-location app (api.md 8.0.2 step 2): Android's own flag on the newest
   * fix it has; null when it has none or cannot tell (no permission, the browser). Read only; it asks for no position.
   */
  lastFixMock(): Promise<{ mock: boolean | null }>
  /**
   * Which way?'s compass (architecture.md D-ARCH-07): `compass` events, ten a second, until stopCompass. The sensors are
   * on only while asked for and the app is on screen. `available` is false when the phone has no sensor for it.
   */
  startCompass(): Promise<{ available: boolean; sensor?: string | null }>
  stopCompass(): Promise<void>

  addListener(event: 'statusChanged', fn: (s: AlertStatus) => void): Promise<PluginListenerHandle>
  addListener(event: 'outboxChanged', fn: (e: { pending: number }) => void): Promise<PluginListenerHandle>
  addListener(event: 'notificationTapped', fn: (t: NotificationTap) => void): Promise<PluginListenerHandle>
  addListener(event: 'alertShown', fn: (e: { alertId: string; model: AlertModel }) => void): Promise<PluginListenerHandle>
  addListener(event: 'compass', fn: (r: CompassReading) => void): Promise<PluginListenerHandle>
  removeAllListeners(): Promise<void>
}

/** One reading of the phone's compass: degrees clockwise from magnetic north for the screen's up, and how sure it is. */
export interface CompassReading {
  deg: number
  accuracy: 'high' | 'medium' | 'low' | 'unreliable'
}
