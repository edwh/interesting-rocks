// State operations (alerts.md 4.3): the one way the told-places state changes. The native store and the browser
// store apply the same operations with the same meaning, and the engine applies them to its own copy at once.
import type { EngineState, FiredEntry, PersistedEngineState, PlaceId, StateOp } from './types'

export function emptyState(): EngineState {
  return { fired: new Map<PlaceId, FiredEntry>(), alertLog: [] }
}

/** Applies one operation in place. Every operation can be applied again with no further effect. */
export function applyOp(state: EngineState, op: StateOp): void {
  switch (op.op) {
    case 'fire':
      state.fired.set(op.placeId, {
        placeId: op.placeId,
        firedMs: op.firedMs,
        rearmMs: op.rearmMs,
        left: false,
        lat5: op.lat5,
        lon5: op.lon5,
        radiusM: op.radiusM,
      })
      return
    case 'left': {
      const e = state.fired.get(op.placeId)
      if (e) e.left = true
      return
    }
    case 'rearm': {
      const e = state.fired.get(op.placeId)
      if (e) e.rearmMs = op.rearmMs
      return
    }
    case 'forget':
      state.fired.delete(op.placeId)
      return
    case 'log': {
      if (state.alertLog.includes(op.atMs)) return
      state.alertLog.push(op.atMs)
      state.alertLog.sort((a, b) => a - b)
      return
    }
    case 'pruneLog':
      state.alertLog = state.alertLog.filter((t) => t >= op.beforeMs)
      return
  }
}

export function applyOps(state: EngineState, ops: readonly StateOp[]): void {
  for (const op of ops) applyOp(state, op)
}

/** The stored shape: entries sorted by place id so that two copies compare equal. */
export function toPersisted(state: EngineState): PersistedEngineState {
  const fired = [...state.fired.values()].map((e) => ({ ...e })).sort((a, b) => (a.placeId < b.placeId ? -1 : a.placeId > b.placeId ? 1 : 0))
  return { fired, alertLog: [...state.alertLog] }
}

export function fromPersisted(p: PersistedEngineState): EngineState {
  const s = emptyState()
  for (const e of p.fired) s.fired.set(e.placeId, { ...e })
  s.alertLog = [...p.alertLog].sort((a, b) => a - b)
  return s
}
