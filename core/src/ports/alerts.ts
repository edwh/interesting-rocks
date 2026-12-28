// Types only. The TypeScript view of the native alerts plugin (alerts.md section 2.2). Milestone 2 builds
// the engine; milestone 1 only needs the type so that Services is complete. The wire types are copied
// from alerts.md; the engine task may move them to core/src/alerts/ and re-export from here.

export type PlaceId = string
export type LayerKey = string
export type ChannelKey = 'status' | 'buzz' | 'sound' | 'quiet' | 'attention'
export type Nearness = 'close' | 'normal' | 'wide'
export type BuzzStyle = 'vibrate' | 'sound' | 'quiet'
export type AlertMode = 'off' | 'whileOpen' | 'exploring'

export interface AlertSettings {
  layerKeys: LayerKey[]
  highlightsOnly: boolean
  onlyUnvisited: boolean
  nearness: Nearness
  buzz: BuzzStyle
  quietHours: { enabled: boolean; startMin: number; endMin: number }
  includeVehicles: boolean
  units: 'mi' | 'km'
  showNamesOnLockScreen: boolean
  pictures: boolean
  autoStopHours: 0 | 3 | 8 | 24
}

export interface AlertPlace {
  placeId: PlaceId
  name: string
  layerKey: LayerKey
  layerName: string
  kind: string | null
  distanceM: number
  bearingDeg: number
  lat5: number
  lon5: number
  wanted: boolean
  approx: boolean
}
export interface AlertPhoto {
  src: string
  page: string
  licence: string
  artist: string
}
export interface AlertModel {
  kind: 'single' | 'cluster'
  places: AlertPlace[]
  total: number
  title: string
  text: string
  bigText: string | null
  lines: string[]
  more: string | null
  photo: AlertPhoto | null
  credit: string | null
}

export type StateOp =
  | { op: 'fire'; placeId: PlaceId; firedMs: number; rearmMs: number; lat5: number; lon5: number; radiusM: number }
  | { op: 'left'; placeId: PlaceId }
  | { op: 'rearm'; placeId: PlaceId; rearmMs: number }
  | { op: 'forget'; placeId: PlaceId }
  | { op: 'log'; atMs: number }
  | { op: 'pruneLog'; beforeMs: number }
export interface FiredEntry {
  placeId: PlaceId
  firedMs: number
  rearmMs: number
  left: boolean
  lat5: number
  lon5: number
  radiusM: number
}
export interface PersistedEngineState {
  fired: FiredEntry[]
  alertLog: number[]
}

export type ProblemCode =
  | 'location_off'
  | 'permission_location'
  | 'permission_notifications'
  | 'data_missing'
  | 'notifications_blocked'
  | 'channel_blocked'
  | 'stopped_auto'
  | 'killed'
  | 'restarted'
  | 'updated'

export interface NotificationTap {
  tapId: string
  kind: 'place' | 'places' | 'problem' | 'status'
  placeIds: PlaceId[]
  navigate: boolean
  problem: ProblemCode | null
}

export interface AlertOutboxRow {
  id: string
  seq: number
  action: 'visited'
  placeId: PlaceId
  atMs: number
  alertId: string
  snapshot: { name: string; layerKey: LayerKey; lat5: number; lon5: number } | null
  /**
   * The account signed in when Mark visited was tapped (its sync id, as `configure` last gave it; decision I-36): the visit
   * is that account's only. Null or missing on a row from a plugin before the rule (0.2.1).
   */
  account?: string | null
}

export type PermissionValue = 'granted' | 'prompt' | 'prompt-with-rationale' | 'denied'
export type LocationValue = 'precise' | 'approximate' | 'prompt' | 'prompt-with-rationale' | 'denied'
export type ChannelHealth = 'ok' | 'silenced' | 'blocked' | 'missing'

export interface AlertCapabilities {
  /** 'ios': the page's own while-open alerts with the phone's position and haptics; no exploring yet (decision I-22). */
  platform: 'android' | 'ios' | 'web'
  backgroundService: boolean
  nativeNotifications: boolean
  canBuzz: boolean
  playServices: boolean
  debug: boolean
  pluginVersion: number
  engineVersion: number
  sdkInt: number | null
}

export interface AlertPermissionStatus {
  notifications: PermissionValue | 'unavailable'
  location: LocationValue | 'unavailable'
  locationServices: boolean | null
  channels: Record<ChannelKey, ChannelHealth> | null
}

export type SettingsTarget = 'app' | 'notifications' | 'channel' | 'location' | 'battery'

export interface AlertDataFiles {
  pointsPath: string
  placesDbPath: string
  dataVersion: string
  contentHash: string
}
export type AlertDataFilesResult = { ok: true; records: number; layers: number }

export interface MarksSets {
  visited?: PlaceId[]
  wanted?: PlaceId[]
  hidden?: PlaceId[]
}
export interface MarksUpdate {
  replace?: MarksSets
  add?: MarksSets
  remove?: MarksSets
}

export type PausedReason =
  | 'restarted'
  | 'updated'
  | 'killed'
  | 'location_off_timeout'
  | 'permission_location'
  | 'permission_notifications'
  | 'notifications_blocked'
  | 'channel_blocked'
  | 'data_missing'
  | 'stopped_auto'
export type AlertWarning = 'location_off' | 'battery_saver' | 'no_play_services' | 'no_fix_yet' | 'notification_dismissed'

export interface AlertStatus {
  state: 'off' | 'starting' | 'running' | 'paused'
  pausedReason: PausedReason | null
  startedAtMs: number | null
  lastFixAtMs: number | null
  lastAlertAtMs: number | null
  watching: {
    places: number
    withinM: number
    /** The nearest of them: its name, how far and which way (degrees clockwise from north). null or absent when there is none. */
    nearest?: { id: string; name: string; distanceM: number; bearingDeg: number } | null
  } | null
  warnings: AlertWarning[]
  lastExit: {
    atMs: number
    reason: 'user_requested' | 'system' | 'crash' | 'permission_change' | 'other'
  } | null
  dataVersion: string | null
  engineVersion: number
  /**
   * The engine would answer 'speed' now (trips.md 6.2; alerts.md 2.2): fast travel not allowed, and the smoothed speed
   * over the gate or the driving latch on. Not the last decision's reason, so a coarse fix in a drive leaves it true.
   * False unless exploring runs; the while-open mode's own value comes from its session, not from this status.
   */
  quietForSpeed: boolean
}

export interface ListenerHandle {
  remove(): Promise<void>
}

/** The plugin's methods, as alerts.md section 2.2. */
export interface AlertsPlugin {
  getCapabilities(): Promise<AlertCapabilities>
  checkPermissions(): Promise<AlertPermissionStatus>
  requestPermissions(options: { notifications?: boolean; location?: boolean }): Promise<AlertPermissionStatus>
  openSettings(options: { target: SettingsTarget; channel?: ChannelKey }): Promise<void>
  /**
   * `canMarkVisited` (decision I-25): whether an alert may carry "Mark visited", true only while the person is signed in.
   * The plugin treats a missing value as false: no button, and an action from an older notification writes nothing.
   * `markAccount` (decision I-36): the sync id of the account signed in, recorded with every outbox row written while
   * marking is allowed; kept only while `canMarkVisited` is true.
   */
  configure(options: { settings: AlertSettings; disclosureVersion: number; userAgent: string; canMarkVisited: boolean; markAccount?: string | null }): Promise<{ stored: true }>
  setDataFiles(options: AlertDataFiles): Promise<AlertDataFilesResult>
  setMarks(options: MarksUpdate): Promise<{ visited: number; wanted: number; hidden: number }>
  start(): Promise<AlertStatus>
  stop(): Promise<AlertStatus>
  getStatus(): Promise<AlertStatus>
  drainOutbox(options?: { limit?: number }): Promise<{ rows: AlertOutboxRow[]; remaining: number }>
  ackOutbox(options: { ids: string[] }): Promise<{ acked: number }>
  takeTaps(): Promise<{ taps: NotificationTap[] }>
  ackTap(options: { tapId: string }): Promise<void>
  loadEngineState(): Promise<PersistedEngineState>
  applyStateOps(options: { ops: StateOp[] }): Promise<void>
  clearHistory(): Promise<void>
  getDiagnostics(): Promise<{ entries: { atMs: number; code: string; detail: string }[] }>
  buzz(options: { pattern: number[] }): Promise<void>
  /**
   * Whether the phone's latest position came from a mock-location app (api.md 8.0.2 step 2, 8.0.4): Android's own flag; null
   * where the platform cannot tell (an iPhone, a browser, no position yet), which the app treats as a real position.
   */
  lastFixMock(): Promise<{ mock: boolean | null }>
  addListener(event: 'statusChanged', fn: (s: AlertStatus) => void): Promise<ListenerHandle>
  addListener(event: 'outboxChanged', fn: (e: { pending: number }) => void): Promise<ListenerHandle>
  addListener(event: 'notificationTapped', fn: (t: NotificationTap) => void): Promise<ListenerHandle>
  addListener(event: 'alertShown', fn: (e: { alertId: string; model: AlertModel }) => void): Promise<ListenerHandle>
  removeAllListeners(): Promise<void>
}

/** What the app holds: the plugin plus whether it exists here (true only on the phone). */
export interface AlertsPort extends AlertsPlugin {
  readonly available: boolean
}
