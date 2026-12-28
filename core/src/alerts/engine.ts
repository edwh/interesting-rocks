// The deciding logic of nearby alerts (alerts.md 4.4): pure rules over explicit state. It reads places through
// `PointIndex` and `PlaceDirectory`, never the clock (every time comes in with the fix), and persists nothing:
// it returns state operations, applies them to its own copy at once, and the caller stores the same operations.
import { bearingDeg, boxFor, distM, roundHalfUp } from './geo'
import { coarsePlan, initialPlanState, nextPlan, requestFor, silenceDue, silencePlan, type PlanState } from './plan'
import { POLICY, type Policy } from './policy'
import { alertLayerIndexes, eligible, isQuiet, radiusFor, rankPlaces, type Rankable } from './rules'
import { applyOp, emptyState, fromPersisted } from './stateOps'
import { buildAlertModel, textMargin } from './texts'
import type { Nearest } from './texts'
import type {
  AlertPlace,
  AlertSettings,
  Decision,
  EngineState,
  Fix,
  LayerInfo,
  MarksView,
  NoneReason,
  PersistedEngineState,
  PlaceDirectory,
  PlaceId,
  PlaceInfo,
  PointIndex,
  PointRec,
  RequestPlan,
  StateOp,
} from './types'

export interface EngineParts {
  index: PointIndex
  directory: PlaceDirectory
  marks: MarksView
  settings: AlertSettings
  policy?: Policy
  /** The told places and the alert log; empty when absent. */
  state?: PersistedEngineState
}

/** What the engine measured on a fix, for the margin test of the trace fixtures (alerts.md 4.9). */
export type Explain =
  | { kind: 'radius'; marginM: number }
  | { kind: 'leave'; marginM: number }
  | { kind: 'compass'; marginDeg: number }
  | { kind: 'text'; marginM: number }
  | { kind: 'plan'; marginM: number }

interface Pos {
  lat: number
  lon: number
  elapsedMs: number
}

interface Kept extends Rankable {
  info: PlaceInfo
  rec: PointRec
  radiusM: number
  distance: number
  bearing: number
  layer: LayerInfo
}

const ID_CACHE_MAX = 512

export class AlertEngine {
  /** Set by the margin test to see how close every decision came to a threshold. */
  explain: ((e: Explain) => void) | null = null

  private index!: PointIndex
  private directory!: PlaceDirectory
  private marks!: MarksView
  private settings!: AlertSettings
  private policy: Policy = POLICY
  private state: EngineState = emptyState()
  private layerByIdx = new Map<number, LayerInfo>()
  private alertLayers = new Set<number>()

  // volatile state (alerts.md 4.3)
  private last: Pos | null = null
  private jumpAnchor: Pos | null = null
  private speedSmooth: number | null = null
  // The driving latch (step 5b; trips.md 6.2, fourth version): on after 20 s of net travel over 11 m/s, confirmed; off
  // once the person is 80 m from where a walk could begin, or 5 minutes after the last travel over the gate (counted for
  // at most 15 minutes after the last travel over 11 m/s). Emptied by `clearDriving`; its measures by `resumeDriving`.
  private driving = false
  /** Where the window of fast travel is measured from. */
  private travelFrom: Pos | null = null
  /** The fix (position and time) at which fast travel was first seen and not yet confirmed. */
  private fastSeen: Pos | null = null
  /** When fast travel was last confirmed, or travel faster than the gate last seen while driving. */
  private lastFastMs: number | null = null
  /** When travel above the latch speed was last confirmed: the hold starts again only drivingMaxHoldMs after it. */
  private lastLatchMs: number | null = null
  /** Where the present walk could have begun: the last fix that was plainly not walking. */
  private walkFrom: Pos | null = null
  /** Steps running whose own speed is over drivingRideMps. */
  private fastSteps = 0
  private anchor: Pos | null = null
  private streak = new Map<PlaceId, number>()
  private plan: PlanState = initialPlanState()
  private lastRequest!: RequestPlan
  private lastNearestM: number | null = null
  private nearCache: { lat: number; lon: number; atElapsedMs: number; nearestM: number | null } | null = null
  private idCache = new Map<number, PlaceInfo | null>()
  private lastPruneMs: number | null = null

  constructor(parts: EngineParts) {
    this.install(parts)
    this.lastRequest = requestFor(1, null, null, this.policy)
  }

  /** The parts the engine was last given, with its current told-places state. */
  parts(): EngineParts {
    return {
      index: this.index,
      directory: this.directory,
      marks: this.marks,
      settings: this.settings,
      policy: this.policy,
      state: { fired: [...this.state.fired.values()].map((e) => ({ ...e })), alertLog: [...this.state.alertLog] },
    }
  }

  /**
   * New data, marks or settings: the caches are emptied and the layer indexes rebuilt. The told places are kept
   * (state keyed by place id survives a change of row numbers) unless new state is given.
   */
  reload(parts: Omit<EngineParts, 'state'> & { state?: PersistedEngineState }): void {
    this.install({ ...parts, state: parts.state ?? this.persisted() })
  }

  /**
   * Step 10's condition for the present state (trips.md 6.2, the status line of S-16): fast travel not allowed, and the
   * smoothed speed over the gate or the driving latch on. Unlike the last decision's reason, a coarse, stale or jumped
   * fix in the middle of a drive leaves it as it was.
   */
  get quietForSpeed(): boolean {
    return !this.settings.includeVehicles && ((this.speedSmooth !== null && this.speedSmooth > this.policy.speedGateMps) || this.driving)
  }

  /**
   * Watching starts afresh (Start exploring; the while-open session after a pause of `drivingHoldMs` or more): the
   * driving state is emptied (trips.md 6.2, "Where it runs"). The speed, the last position and the told places are kept.
   */
  clearDriving(): void {
    this.driving = false
    this.travelFrom = null
    this.fastSeen = null
    this.lastFastMs = null
    this.lastLatchMs = null
    this.walkFrom = null
    this.fastSteps = 0
  }

  /**
   * The while-open session starts to watch again after a pause shorter than `drivingHoldMs` by the wall clock
   * (trips.md 6.2, "Where it runs"): `driving` is kept, the measures start afresh, and `unseenMs`, the part of the pause
   * the page's own clock did not count (never less than nought), is taken off the times of the last fast travel, so
   * that the five minutes run in real time.
   */
  resumeDriving(unseenMs: number): void {
    const unseen = Math.max(0, unseenMs)
    this.travelFrom = null
    this.fastSeen = null
    this.walkFrom = null
    this.fastSteps = 0
    if (this.lastFastMs !== null) this.lastFastMs -= unseen
    if (this.lastLatchMs !== null) this.lastLatchMs -= unseen
  }

  /** The told places and the alert log as the engine holds them. */
  persistedState(): EngineState {
    return this.state
  }

  /** The request the engine last asked for (level 1 until the first accepted position). */
  currentRequest(): RequestPlan {
    return this.lastRequest
  }

  /**
   * No position has come (alerts.md 4.7 rule 6): the platform calls this when exploring starts, which starts the
   * clock, and again at `silenceDueMs`. A balanced request may give nothing at all (no Wi-Fi, no signal, or the
   * phone's location accuracy switched off), and the plan only moves on positions, so without this a walker could
   * reach a place with no precise position ever asked for. Returns the request now in force.
   */
  /**
   * Exploring starts (again): the plan goes back to its first level, level 1, and the silence clock starts now
   * (alerts.md 4.7). The engine outlives a stop and a start, so without this a new start would carry the old level and
   * the old clock. Returns the first request.
   */
  startPlan(elapsedMs: number): RequestPlan {
    this.plan = initialPlanState()
    this.plan.quietSinceMs = elapsedMs
    this.lastRequest = requestFor(1, null, null, this.policy)
    return this.lastRequest
  }

  onSilence(elapsedMs: number): RequestPlan {
    // the hold can end on a still phone that gets no position (trips.md 6.2); nothing is decided now
    this.holdCheck(elapsedMs)
    this.lastRequest = silencePlan(this.plan, elapsedMs, this.lastRequest, this.policy)
    return this.lastRequest
  }

  /** The elapsed time at which `onSilence` should next be called, or null when only a position can change the plan. */
  silenceDueMs(): number | null {
    return silenceDue(this.plan, this.lastRequest, this.policy)
  }

  private persisted(): PersistedEngineState {
    return { fired: [...this.state.fired.values()].map((e) => ({ ...e })), alertLog: [...this.state.alertLog] }
  }

  private install(parts: EngineParts): void {
    this.index = parts.index
    this.directory = parts.directory
    this.marks = parts.marks
    this.settings = parts.settings
    this.policy = parts.policy ?? POLICY
    if (parts.state) this.state = fromPersisted(parts.state)
    const layers = this.directory.layers()
    this.layerByIdx = new Map(layers.map((l) => [l.idx, l]))
    this.alertLayers = alertLayerIndexes(this.settings, layers)
    this.nearCache = null
    this.idCache.clear()
  }

  private none(reason: NoneReason, ops: StateOp[] = [], request: RequestPlan = this.lastRequest): Decision {
    return { status: 'none', reason, alert: null, ops, request, nearestM: this.lastNearestM }
  }

  /**
   * A fix too coarse to decide on (over the 60 m gate) still moves the request plan, or a walker who gets only coarse
   * balanced fixes is never asked for a precise one (review 2, AN-02). The plan is worked out from the nearest place less
   * the fix's accuracy, the nearest it can be. Nothing else changes: not the last position, the speed, the stationary
   * anchor, the streaks or the nearest reported; the fix is never stationary. Unknown accuracy, and a fix no later than
   * the last accepted one, move nothing. A coarse fix that asks for high accuracy asks for a bounded burst of it, not for
   * level 0 for good (alerts.md 4.7 rule 7, `coarsePlan`; review 3 FA-01).
   */
  private coarse(f: Fix): Decision {
    const acc = f.accuracyM
    const prev = this.last
    if (acc === null || !Number.isFinite(acc) || acc < 0 || (prev !== null && f.elapsedMs <= prev.elapsedMs)) return this.none('accuracy')
    const centre = this.nearest(f)
    const nearestM = centre === null ? null : Math.max(0, centre - acc)
    if (nearestM !== null) for (const band of [300, 1000, 3000]) this.explain?.({ kind: 'plan', marginM: Math.abs(nearestM - band) })
    const a = this.plan.coarseAnchor
    if (a !== null) this.explain?.({ kind: 'plan', marginM: Math.abs(distM(a.lat, a.lon, f.lat, f.lon) - (a.accM + acc)) })
    const input = { nearestM, speedSmooth: this.speedSmooth, stationary: false, inside: this.streak.size > 0, elapsedMs: f.elapsedMs }
    const request = coarsePlan(this.plan, input, { lat: f.lat, lon: f.lon, accM: acc }, this.lastRequest, this.policy)
    this.lastRequest = request
    return this.none('accuracy', [], request)
  }

  private emit(ops: StateOp[], op: StateOp): void {
    applyOp(this.state, op)
    ops.push(op)
  }

  private infoOf(n: number): PlaceInfo | null {
    const cached = this.idCache.get(n)
    if (cached !== undefined) return cached
    if (this.idCache.size >= ID_CACHE_MAX) this.idCache.clear()
    const info = this.directory.place(n)
    this.idCache.set(n, info)
    return info
  }

  private ctx() {
    return { settings: this.settings, alertLayers: this.alertLayers, marks: this.marks }
  }

  /** The nearest cheap-eligible place in the wide box, from a cache or a search (alerts.md 4.7 rule 5). */
  private nearest(f: Fix): number | null {
    const p = this.policy
    const c = this.nearCache
    if (c !== null) {
      const moved = distM(c.lat, c.lon, f.lat, f.lon)
      if (moved < p.planCacheMoveM && f.elapsedMs - c.atElapsedMs <= p.planCacheAgeMs) {
        return c.nearestM === null ? null : Math.max(0, c.nearestM - moved)
      }
    }
    let best: number | null = null
    const b = boxFor(f.lat, f.lon, p.planWideBoxM)
    const ctx = this.ctx()
    this.index.forEachInBox(b.la0, b.la1, b.lo0, b.lo1, (r) => {
      if (!eligible(r, ctx)) return
      const d = distM(f.lat, f.lon, r.lat5 / 1e5, r.lon5 / 1e5)
      if (best === null || d < best) best = d
    })
    this.nearCache = { lat: f.lat, lon: f.lon, atElapsedMs: f.elapsedMs, nearestM: best }
    return best
  }

  /** The cheap-eligible places within `radiusM` of a position: how many, and the nearest by name (for the status text). */
  watching(lat: number, lon: number, radiusM: number): { places: number; nearest: Nearest | null } {
    const b = boxFor(lat, lon, radiusM)
    const ctx = this.ctx()
    let count = 0
    let best: { n: number; d: number } | null = null as { n: number; d: number } | null
    this.index.forEachInBox(b.la0, b.la1, b.lo0, b.lo1, (r) => {
      if (!eligible(r, ctx)) return
      const d = distM(lat, lon, r.lat5 / 1e5, r.lon5 / 1e5)
      if (d > radiusM) return
      count++
      if (best === null || d < best.d) best = { n: r.n, d }
    })
    const info = best === null ? null : this.directory.place(best.n)
    if (best === null || !info) return { places: count, nearest: null }
    const bearing = bearingDeg(lat, lon, info.lat5 / 1e5, info.lon5 / 1e5)
    return { places: count, nearest: { id: info.id, name: info.name, distanceM: roundHalfUp(best.d), bearingDeg: roundHalfUp(bearing) % 360 } }
  }

  /** What to do after the person taps an action on an alert. Visited is a mark change made by the platform. */
  onAction(type: 'notNow' | 'visited', placeIds: readonly PlaceId[], wallMs: number): StateOp[] {
    if (type !== 'notNow') return []
    const ops: StateOp[] = []
    for (const id of placeIds) {
      const e = this.state.fired.get(id)
      if (!e) continue
      this.emit(ops, { op: 'rearm', placeId: id, rearmMs: Math.min(e.rearmMs, wallMs + this.policy.snoozeMs) })
    }
    return ops
  }

  /** Forgets expired entries, at most once in ten minutes of elapsed time (alerts.md 4.4 notes). */
  private pruneFired(f: Fix, ops: StateOp[]): void {
    const p = this.policy
    if (this.lastPruneMs !== null && f.elapsedMs - this.lastPruneMs < p.pruneEveryMs) return
    this.lastPruneMs = f.elapsedMs
    const ids = [...this.state.fired.keys()].sort()
    for (const id of ids) {
      const e = this.state.fired.get(id)
      if (e && e.left && f.wallMs >= e.rearmMs) this.emit(ops, { op: 'forget', placeId: id })
    }
    if (this.state.fired.size > p.maxFiredEntries) {
      const left = [...this.state.fired.values()].filter((e) => e.left).sort((a, b) => a.firedMs - b.firedMs || (a.placeId < b.placeId ? -1 : 1))
      let over = this.state.fired.size - p.maxFiredEntries
      for (const e of left) {
        if (over <= 0) break
        this.emit(ops, { op: 'forget', placeId: e.placeId })
        over--
      }
    }
  }

  /**
   * Step 5b, the driving latch (trips.md 6.2, fourth version), line for line. `dt` and `d` are step 4's (`dt` null on
   * the first fix and after an accepted jump); the smoothed speed is step 5's, already worked out for `f`.
   */
  private drivingStep(f: Fix, dt: number | null, d: number): void {
    const p = this.policy
    const here: Pos = { lat: f.lat, lon: f.lon, elapsedMs: f.elapsedMs }
    if (dt === null) {
      // no step to judge: the first fix, or an accepted jump (which leaves `driving` as it was)
      this.travelFrom = here
      this.fastSeen = null
      this.walkFrom = null
      this.fastSteps = 0
    } else if (this.travelFrom === null) {
      // the first step after the measures were emptied: measure from here
      this.travelFrom = here
    } else {
      // fast travel: the net speed from travelFrom, once that is at least drivingWindowMs old
      const from = this.travelFrom
      const age = f.elapsedMs - from.elapsedMs
      if (age >= p.drivingWindowMs) {
        const vNet = (distM(from.lat, from.lon, f.lat, f.lon) * 1000) / age
        // a fix on which the phone states a walking pace never counts towards driving: the person is on foot now
        const walkingNow = f.speedMps !== null && f.speedMps <= p.drivingWalkMps
        // still travelling faster than the gate: the hold starts again, for at most drivingMaxHoldMs after the last travel
        // above the latch speed
        const lastLatch = this.lastLatchMs
        if (this.driving && vNet > p.speedGateMps && !walkingNow && lastLatch !== null && f.elapsedMs - lastLatch < p.drivingMaxHoldMs) {
          this.lastFastMs = f.elapsedMs
        }
        if (vNet > p.drivingLatchMps && !walkingNow) {
          const seen = this.fastSeen
          const stated = f.speedMps !== null && f.speedMps > p.drivingLatchMps
          const again = seen !== null && f.elapsedMs - seen.elapsedMs >= p.drivingWindowMs
          if (stated || (again && seen !== null && (distM(seen.lat, seen.lon, f.lat, f.lon) * 1000) / (f.elapsedMs - seen.elapsedMs) > p.drivingLatchMps)) {
            this.driving = true
            this.lastFastMs = f.elapsedMs
            this.lastLatchMs = f.elapsedMs
            this.travelFrom = here
            this.fastSeen = null
            this.walkFrom = null
            this.fastSteps = 0
          } else if (again) {
            // the travel did not go on: a gap, or a position that strayed
            this.travelFrom = here
            this.fastSeen = null
          } else if (seen === null) {
            this.fastSeen = here // travelFrom stays: the second look is from both places
          }
        } else {
          this.travelFrom = here
          this.fastSeen = null
        }
      }
    }
    // on foot again: only while driving, and only when there is a step to judge
    if (dt !== null && this.driving) {
      // nothing says how this ground was covered: no stated speed, after a gap longer than the speed reset
      const gapUnknown = f.speedMps === null && dt > p.speedResetGapMs
      // the step's own speed: the stated one, else worked out over a step neither too short nor too long, else unknown
      const vOwn = f.speedMps !== null ? f.speedMps : dt >= p.drivingStepMinMs && dt <= p.speedResetGapMs ? (d * 1000) / dt : null
      if (vOwn !== null) this.fastSteps = vOwn > p.drivingRideMps ? this.fastSteps + 1 : 0
      let notWalking = this.fastSteps >= 2 || (this.speedSmooth !== null && this.speedSmooth > p.speedGateMps)
      let wAge = 0
      let wDist = 0
      const from = this.walkFrom
      if (from !== null && !notWalking) {
        wAge = f.elapsedMs - from.elapsedMs
        wDist = distM(from.lat, from.lon, f.lat, f.lon)
        if (wAge >= p.drivingWindowMs && (wDist * 1000) / wAge > p.drivingRideMps) notWalking = true
      }
      if (notWalking || from === null) {
        this.walkFrom = here // a walk can only begin here
      } else if (!gapUnknown && !(vOwn !== null && vOwn > p.drivingRideMps) && wAge >= p.drivingWindowMs && wDist >= p.drivingWalkM) {
        // walked: 80 m from where the walk began, at a walker's pace, at a fix neither fast itself nor of unknown speed
        this.driving = false
      }
      this.holdCheck(f.elapsedMs)
      if (!this.driving) {
        this.walkFrom = null
        this.fastSteps = 0
      }
    }
  }

  /** The five minutes after the last travel faster than the gate end driving, unless fast travel waits to be confirmed. */
  private holdCheck(elapsedMs: number): void {
    const lastFast = this.lastFastMs
    if (this.driving && this.fastSeen === null && lastFast !== null && elapsedMs - lastFast >= this.policy.drivingHoldMs) {
      this.driving = false
      this.walkFrom = null
      this.fastSteps = 0
    }
  }

  onFix(f: Fix): Decision {
    const p = this.policy
    // 1. validity
    if (
      !Number.isFinite(f.lat) || !Number.isFinite(f.lon) || !Number.isFinite(f.wallMs) || !Number.isFinite(f.elapsedMs) ||
      f.lat < -90 || f.lat > 90 || f.lon < -180 || f.lon > 180 || (f.lat === 0 && f.lon === 0)
    ) {
      return this.none('invalid')
    }
    // 2. accuracy: too coarse to decide on, but it may still move the request plan
    if (f.accuracyM === null || !(f.accuracyM <= p.fixMaxAccuracyM)) return this.coarse(f)
    // 3. stale
    const prev = this.last
    if (prev !== null && f.elapsedMs <= prev.elapsedMs) return this.none('stale')
    // 4. the jump gate
    let dt: number | null = null
    let d = 0
    let baseline = false
    if (prev !== null) {
      dt = f.elapsedMs - prev.elapsedMs
      d = distM(prev.lat, prev.lon, f.lat, f.lon)
      if (dt > 0 && dt <= p.jumpWindowMs && (d / dt) * 1000 > p.jumpSpeedMps) {
        const a = this.jumpAnchor
        if (a !== null && distM(a.lat, a.lon, f.lat, f.lon) <= p.jumpAgreeM && f.elapsedMs - a.elapsedMs <= p.jumpAgreeWindowMs) {
          baseline = true
          this.speedSmooth = null
          this.streak.clear()
          this.jumpAnchor = null
          dt = null
        } else {
          this.jumpAnchor = { lat: f.lat, lon: f.lon, elapsedMs: f.elapsedMs }
          return this.none('jump')
        }
      } else {
        this.jumpAnchor = null
      }
    }
    // 5. speed
    let vInst: number | null = f.speedMps
    if (vInst === null && dt !== null && dt >= 1000 && dt <= p.speedResetGapMs) vInst = (d / dt) * 1000
    if (dt !== null && dt > p.speedResetGapMs) this.speedSmooth = vInst
    else if (vInst !== null) {
      this.speedSmooth = this.speedSmooth === null ? vInst : p.speedSmoothAlpha * vInst + (1 - p.speedSmoothAlpha) * this.speedSmooth
    }
    // 5b. the driving latch (trips.md 6.2): runs whatever includeVehicles says
    this.drivingStep(f, dt, d)
    // 6. the gap to the last position, then this one becomes the last
    const gapOk = !baseline && prev !== null && f.elapsedMs - prev.elapsedMs <= p.confirmGapMs
    this.last = { lat: f.lat, lon: f.lon, elapsedMs: f.elapsedMs }
    // 7. stationary
    if (this.anchor === null || distM(this.anchor.lat, this.anchor.lon, f.lat, f.lon) >= p.stationaryMoveM) {
      // the phone moved 50 m (not merely a first position): the silence rule's waits start again (4.7 rule 6), and the
      // next coarse call for high accuracy is a new one (rule 7)
      if (this.anchor !== null) {
        this.plan.bursts = 0
        this.plan.coarseAnchor = null
      }
      this.anchor = { lat: f.lat, lon: f.lon, elapsedMs: f.elapsedMs }
    }
    const stationary = f.elapsedMs - this.anchor.elapsedMs >= p.stationaryAfterMs
    // 8. leaving: a told place the person has gone twice its radius away from
    const ops: StateOp[] = []
    for (const e of [...this.state.fired.values()].sort((a, b) => (a.placeId < b.placeId ? -1 : 1))) {
      if (e.left) continue
      const dd = distM(f.lat, f.lon, e.lat5 / 1e5, e.lon5 / 1e5)
      const limit = p.leaveFactor * e.radiusM
      this.explain?.({ kind: 'leave', marginM: Math.abs(dd - limit) })
      if (dd > limit) this.emit(ops, { op: 'left', placeId: e.placeId })
    }
    this.pruneFired(f, ops)
    // 9. the request plan, always
    const nearestM = this.nearest(f)
    this.lastNearestM = nearestM
    if (nearestM !== null) for (const band of [300, 1000, 3000]) this.explain?.({ kind: 'plan', marginM: Math.abs(nearestM - band) })
    const request = nextPlan(this.plan, { nearestM, speedSmooth: this.speedSmooth, stationary, inside: this.streak.size > 0, elapsedMs: f.elapsedMs }, p)
    this.lastRequest = request
    const answer = (reason: NoneReason): Decision => ({ status: 'none', reason, alert: null, ops, request, nearestM })
    // 10. the speed gate and the driving latch: quiet, and nothing is marked told, so a place passed can be told later on foot
    if (this.quietForSpeed) {
      this.streak.clear()
      return answer('speed')
    }
    // 11. candidates
    const kept: Kept[] = []
    const b = boxFor(f.lat, f.lon, p.decisionBoxM)
    const ctx = this.ctx()
    this.index.forEachInBox(b.la0, b.la1, b.lo0, b.lo1, (rec) => {
      if (!eligible(rec, ctx)) return
      const layer = this.layerByIdx.get(rec.layer)
      if (!layer) return
      const radiusM = radiusFor(layer.key, this.settings.nearness, rec.approx, p)
      const dd = distM(f.lat, f.lon, rec.lat5 / 1e5, rec.lon5 / 1e5)
      this.explain?.({ kind: 'radius', marginM: Math.abs(dd - radiusM) })
      if (dd > radiusM) return
      const info = this.infoOf(rec.n)
      if (!info) return
      const entry = this.state.fired.get(info.id)
      if (entry) {
        const wall = Math.max(f.wallMs, entry.firedMs)
        if (wall < entry.rearmMs || !entry.left) return
      }
      const bearing = bearingDeg(f.lat, f.lon, rec.lat5 / 1e5, rec.lon5 / 1e5)
      const whole = roundHalfUp(dd)
      const place: AlertPlace = {
        placeId: info.id,
        name: info.name,
        layerKey: layer.key,
        layerName: layer.name,
        kind: info.kind,
        distanceM: whole,
        bearingDeg: roundHalfUp(bearing) % 360,
        lat5: rec.lat5,
        lon5: rec.lon5,
        wanted: this.marks.has('wanted', rec.n),
        approx: rec.approx,
      }
      kept.push({ place, n: rec.n, tier: rec.tier, curated: layer.curated, info, rec, radiusM, distance: dd, bearing, layer })
    })
    // 12. streaks
    const keptIds = new Set(kept.map((k) => k.info.id))
    for (const id of [...this.streak.keys()]) if (!keptIds.has(id)) this.streak.delete(id)
    for (const k of kept) {
      const id = k.info.id
      const old = this.streak.get(id)
      this.streak.set(id, gapOk && old !== undefined ? old + 1 : 1)
    }
    // 13. due
    if (kept.length === 0) return answer('idle')
    const trusted = f.accuracyM <= p.fixTrustedAccuracyM
    const due = kept.some((k) => trusted || (this.streak.get(k.info.id) ?? 0) >= p.confirmFixes)
    if (!due) return answer('pending')
    // 14. gates: the places stay pending and nothing is marked told
    if (isQuiet(f.wallMs, f.utcOffsetMin, this.settings.quietHours)) return answer('quiet')
    const log = this.state.alertLog.filter((t) => t <= f.wallMs) // an entry from the future means the clock went back: it blocks nothing
    const lastAlertMs = log.length > 0 ? Math.max(...log) : null
    if (lastAlertMs !== null && f.wallMs - lastAlertMs < p.minGapMs) return answer('rate_gap')
    if (log.filter((t) => f.wallMs - t < p.hourMs).length >= p.maxAlertsPerHour) return answer('rate_hour')
    // 15. fire: every place inside a radius joins the alert
    const ranked = rankPlaces(kept)
    for (const k of ranked) {
      this.emit(ops, {
        op: 'fire',
        placeId: k.info.id,
        firedMs: f.wallMs,
        rearmMs: f.wallMs + p.coolDownMs,
        lat5: k.rec.lat5,
        lon5: k.rec.lon5,
        radiusM: k.radiusM,
      })
      this.streak.delete(k.info.id)
    }
    this.emit(ops, { op: 'log', atMs: f.wallMs })
    this.emit(ops, { op: 'pruneLog', beforeMs: f.wallMs - p.hourMs })
    const lead = ranked[0] as Kept
    const photo = ranked.length === 1 && this.settings.pictures ? this.directory.photo(lead.n) : null
    const alert = buildAlertModel(
      ranked.map((k) => k.place),
      this.settings.units,
      photo,
      this.settings.pictures,
    )
    if (this.explain) {
      for (const k of ranked.slice(0, p.maxLines)) {
        const rem = (((k.bearing + 22.5) % 45) + 45) % 45
        this.explain({ kind: 'compass', marginDeg: Math.min(rem, 45 - rem) })
        this.explain({ kind: 'text', marginM: textMargin(k.distance, this.settings.units) })
      }
    }
    return { status: 'alert', reason: null, alert, ops, request, nearestM }
  }
}
