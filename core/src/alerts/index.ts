// Nearby alerts: the deciding logic (alerts.md section 4) and the while-the-app-is-open session (section 9).
// `Fix`, `OutboxRow` and `Clock` are names that other areas of core also use, so they leave this index with an
// `Alert` prefix; the design names stay inside the folder. Wire types that milestone 1 already declared in
// ports/alerts.ts are re-exported from the same declaration, so there is only one of each.
export type {
  AlertMode,
  AlertModel,
  AlertOutboxRow,
  AlertPhoto,
  AlertPlace,
  AlertSettings,
  BuzzStyle,
  ChannelKey,
  Decision,
  EngineState,
  Fix as AlertFix,
  FiredEntry,
  LayerInfo,
  LayerKey,
  MarkKind,
  MarksView,
  Nearness,
  NoneReason,
  NotificationTap,
  PersistedEngineState,
  PhotoInfo,
  PlaceDirectory,
  PlaceId,
  PlaceInfo,
  PointIndex,
  PointRec,
  ProblemCode,
  RequestPlan,
  StateOp,
} from './types'
export { POLICY } from './policy'
export type { Policy, PlanLevelRow, RadiusRow } from './policy'
export { DEFAULT_SETTINGS, resolveSettings } from './defaults'
export { AlertEngine } from './engine'
export type { EngineParts } from './engine'
export { pointIndexOf } from './pointIndex'
export { alertLayerIndexes, eligible, isQuiet, radiusFor, rankPlaces } from './rules'
export { initialPlanState, nextPlan, requestFor, wantedLevel } from './plan'
export { applyOp, applyOps, emptyState, fromPersisted, toPersisted } from './stateOps'
export { LOCK_SCREEN_PUBLIC, buildAlertModel, cut, distancePhrase, placePhrase, statusText } from './texts'
export type { StatusSituation } from './texts'
export { cleanCredit, creditFor, fitCredit, sourceOf } from './credit'
export type { Credit } from './credit'
export { WhileOpenSession } from './session'
export type { SessionDeps, SessionProblem } from './session'
export type { Buzzer, Clock as AlertClock, PositionSource, RawFix, StateStore } from './ports'
