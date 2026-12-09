package io.github.edwh.interestingrocks.alerts.engine

/**
 * State operations (alerts.md 4.3): the one way the told-places state changes. The native store and the browser
 * store apply the same operations with the same meaning, and the engine applies them to its own copy at once.
 */
object StateOps {
    fun emptyState(): EngineState = EngineState()

    /** Applies one operation in place. Every operation can be applied again with no further effect. */
    fun applyOp(state: EngineState, op: StateOp) {
        when (op) {
            is StateOp.Fire -> state.fired[op.placeId] = FiredEntry(op.placeId, op.firedMs, op.rearmMs, false, op.lat5, op.lon5, op.radiusM)
            is StateOp.Left -> state.fired[op.placeId]?.left = true
            is StateOp.Rearm -> state.fired[op.placeId]?.rearmMs = op.rearmMs
            is StateOp.Forget -> state.fired.remove(op.placeId)
            is StateOp.Log -> {
                if (state.alertLog.contains(op.atMs)) return
                state.alertLog.add(op.atMs)
                state.alertLog.sort()
            }
            is StateOp.PruneLog -> state.alertLog = state.alertLog.filterTo(ArrayList()) { it >= op.beforeMs }
        }
    }

    fun applyOps(state: EngineState, ops: List<StateOp>) {
        for (op in ops) applyOp(state, op)
    }

    /** The stored shape: entries sorted by place id so that two copies compare equal; nothing is shared with the state. */
    fun toPersisted(state: EngineState): PersistedEngineState =
        PersistedEngineState(state.fired.values.map { it.copy() }.sortedBy { it.placeId }, state.alertLog.toList())

    fun fromPersisted(p: PersistedEngineState): EngineState {
        val s = emptyState()
        for (e in p.fired) s.fired[e.placeId] = e.copy()
        s.alertLog = p.alertLog.sorted().toMutableList()
        return s
    }
}
