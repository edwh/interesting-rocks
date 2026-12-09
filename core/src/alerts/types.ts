// The wire types of nearby alerts (alerts.md section 2.2) and the engine's own types (section 4).
//
// The wire types that the plugin and the page both use (settings, the alert model, state operations, taps,
// outbox rows) are declared once, in ports/alerts.ts, which milestone 1 wrote before this folder existed. They
// are re-exported here so that `core/src/alerts` is the place the design names, without a second copy that could
// drift. The names that other areas of core also use (`Fix`, `OutboxRow`, `Clock`) keep their design name in
// this file and get an `Alert` prefix in `index.ts`, so that `core/src/index.ts` can export every area.

export type {
  AlertModel,
  AlertOutboxRow,
  AlertPhoto,
  AlertPlace,
  AlertSettings,
  AlertMode,
  BuzzStyle,
  ChannelKey,
  FiredEntry,
  LayerKey,
  Nearness,
  NotificationTap,
  PersistedEngineState,
  PlaceId,
  ProblemCode,
  StateOp,
} from '../ports/alerts'

import type { AlertModel, AlertOutboxRow, FiredEntry, LayerKey, PlaceId, StateOp } from '../ports/alerts'

/** The design's name for an outbox row (alerts.md 2.2). */
export type OutboxRow = AlertOutboxRow

/** What the engine is given: one position reading (alerts.md 2.2). */
export interface Fix {
  /** Epoch ms; may jump if the clock is changed. */
  wallMs: number
  /** Monotonic ms (Android elapsedRealtime; the page's monotonic clock rounded). */
  elapsedMs: number
  lat: number
  lon: number
  /** 68% radius in metres; null means unknown, which the engine treats as unusable. */
  accuracyM: number | null
  /** Metres per second; null means unknown. */
  speedMps: number | null
  /** Local offset at wallMs in minutes east of UTC, for quiet hours. */
  utcOffsetMin: number
}

// ---- the three things the engine reads (alerts.md 3.2) ----

/** One place in the points file, as the engine needs it. */
export interface PointRec {
  n: number
  lat5: number
  lon5: number
  layer: number
  tier: number
  access: number
  approx: boolean
}

/** The points file as the engine sees it. `PointsFile` of core/src/points is adapted to this by `pointIndexOf`. */
export interface PointIndex {
  readonly dataVersion: string
  readonly contentHash: string
  readonly layerCount: number
  /** Visits every record inside the box (both ends inclusive) and may visit a few outside it: callers re-test. */
  forEachInBox(la0: number, la1: number, lo0: number, lo1: number, visit: (r: PointRec) => void): void
}

export interface LayerInfo {
  idx: number
  key: LayerKey
  name: string
  curated: boolean
}
export interface PlaceInfo {
  n: number
  id: PlaceId
  name: string
  kind: string | null
  layerIdx: number
  lat5: number
  lon5: number
}
export interface PhotoInfo {
  src: string
  page: string
  licence: string
  artist: string
}

/** The places database as the engine sees it. */
export interface PlaceDirectory {
  layers(): readonly LayerInfo[]
  place(n: number): PlaceInfo | null
  /** The row numbers of the ids that exist; unknown ids are left out. */
  nOfIds(ids: readonly PlaceId[]): Map<PlaceId, number>
  photo(n: number): PhotoInfo | null
}

export type MarkKind = 'visited' | 'wanted' | 'hidden'
/** The person's marks, keyed by row number. Marks are inputs to the engine, not engine state. */
export interface MarksView {
  has(kind: MarkKind, n: number): boolean
}

// ---- the engine's answer (alerts.md 4.1) ----

export type NoneReason =
  | 'invalid'
  | 'accuracy'
  | 'stale'
  | 'jump'
  | 'speed'
  | 'quiet'
  | 'rate_gap'
  | 'rate_hour'
  | 'pending'
  | 'idle'

export interface RequestPlan {
  priority: 'high' | 'balanced'
  intervalMs: number
  minDistM: number
  /** 0 means none. */
  maxDelayMs: number
  /** 0 to 3 as the table of section 4.7, and 4 for the stationary row "S". */
  level: 0 | 1 | 2 | 3 | 4
}

export interface Decision {
  status: 'alert' | 'none'
  /** null when status is 'alert'. */
  reason: NoneReason | null
  alert: AlertModel | null
  /** State operations to persist, in order. The engine has already applied them to its own copy. */
  ops: StateOp[]
  request: RequestPlan
  /** The nearest cheap-eligible place within the wide box, for tests and status; null when none. */
  nearestM: number | null
}

/** The engine's state, as persisted (alerts.md 4.3), held in memory. */
export interface EngineState {
  fired: Map<PlaceId, FiredEntry>
  /** Wall times of alerts shown in the last hour, ascending. */
  alertLog: number[]
}
