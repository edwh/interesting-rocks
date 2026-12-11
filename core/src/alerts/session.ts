// The while-the-app-is-open mode (alerts.md section 9): the same engine as the trace tests, fed by the page's
// position source, with no Vue and no timers of its own. The app starts it when the page becomes visible and
// stops it when it is hidden; the engine's volatile state (the count of inside fixes, the speed) is kept between,
// the driving state too, unless the pause was of drivingHoldMs or more (trips.md 6.2).
import { AlertEngine } from './engine'
import { roundHalfUp } from './geo'
import { POLICY, type Policy } from './policy'
import type { Buzzer, Clock, PositionSource, RawFix, StateStore } from './ports'
import type { AlertModel, AlertSettings, MarksView, NoneReason, PlaceDirectory, PointIndex, RequestPlan, StateOp } from './types'

/** Android is asked for a changed request at most once in this long (alerts.md 4.7 rule 4). */
const PLAN_CHANGE_MIN_MS = 10000

export type SessionProblem = 'denied' | 'unavailable' | 'timeout' | 'store'

export interface SessionDeps {
  position: PositionSource
  store: StateStore
  clock: Clock
  buzzer: Buzzer
  index: PointIndex
  directory: PlaceDirectory
  marks: MarksView
  /** Read at start and on `reload`, so a changed setting takes effect for the next fix. */
  settings: () => AlertSettings
  /** Shows the card. Called after the state operations are stored. */
  onAlert: (model: AlertModel) => void
  onProblem?: (code: SessionProblem) => void
  policy?: Policy
}

export class WhileOpenSession {
  private readonly deps: SessionDeps
  private readonly policy: Policy
  private engine: AlertEngine | null = null
  private stopWatching: (() => void) | null = null
  private active = false
  /** The wall time and the page clock's time of the last stop of watching, for the pause rule of trips.md 6.2. */
  private stoppedAtWallMs: number | null = null
  private stoppedAtElapsedMs: number | null = null
  private queue: Promise<void> = Promise.resolve()
  private watchedIntervalMs: number | null = null
  private lastPlanChangeMs: number | null = null
  private cardPlaceIds: string[] = []
  private current: AlertModel | null = null
  /** Why the last fix gave no alert (null after an alert, or before any fix). For status text and tests. */
  lastReason: NoneReason | null = null

  constructor(deps: SessionDeps) {
    this.deps = deps
    this.policy = deps.policy ?? POLICY
  }

  get running(): boolean {
    return this.active
  }

  /** The engine would answer 'speed' now (trips.md 6.2): the driving line of S-16's card. False while not watching. */
  get quietForSpeed(): boolean {
    return this.active && (this.engine?.quietForSpeed ?? false)
  }

  /** The card on screen, if any. There is never more than one: a new alert replaces it. */
  get card(): AlertModel | null {
    return this.current
  }

  /** Reads what has been told from the store (it may have changed while exploring ran), then starts watching. */
  async start(): Promise<void> {
    if (this.active) return
    this.active = true
    const persisted = await this.deps.store.load()
    if (!this.active) return // stopped while loading
    const parts = { index: this.deps.index, directory: this.deps.directory, marks: this.deps.marks, settings: this.deps.settings(), policy: this.policy, state: persisted }
    if (this.engine) this.engine.reload(parts)
    else this.engine = new AlertEngine(parts)
    // After a pause of drivingHoldMs or more by the wall clock (the page's own clock may stand still while a phone
    // sleeps), nothing known of a drive still holds: the driving state starts empty. A shorter pause (the screen locked
    // at the lights, a glance at another app) keeps `driving`, starts the measures afresh, and takes the part of the
    // pause the page's clock did not count off the five minutes (trips.md 6.2, "Where it runs"). A negative pause (the
    // wall clock set back meanwhile) cannot be measured and counts as a long one (review 5, P2). A new engine starts empty.
    const stoppedAt = this.stoppedAtWallMs
    const stoppedAtElapsed = this.stoppedAtElapsedMs
    if (stoppedAt !== null && stoppedAtElapsed !== null) {
      const wallPause = this.deps.clock.wallMs() - stoppedAt
      if (wallPause < 0 || wallPause >= this.policy.drivingHoldMs) this.engine.clearDriving()
      else this.engine.resumeDriving(wallPause - (this.deps.clock.elapsedMs() - stoppedAtElapsed))
    }
    this.stoppedAtWallMs = null
    this.stoppedAtElapsedMs = null
    this.beginWatch(this.engine.currentRequest(), null)
  }

  /** Removes the watch. The engine, and what it knows about the last fixes, is kept for the next start. */
  stop(): void {
    // only if no stop is pending: a stop while start() still loads the stored state keeps the earlier stop's times, which
    // start() has not used yet (review 5, P2)
    if (this.active && this.stoppedAtWallMs === null) {
      this.stoppedAtWallMs = this.deps.clock.wallMs()
      this.stoppedAtElapsedMs = this.deps.clock.elapsedMs()
    }
    this.active = false
    if (this.stopWatching) this.stopWatching()
    this.stopWatching = null
    this.watchedIntervalMs = null
  }

  /** New settings, marks or places: the engine rebuilds its caches and keeps what has been told. */
  reload(): void {
    if (!this.engine) return
    this.engine.reload({ index: this.deps.index, directory: this.deps.directory, marks: this.deps.marks, settings: this.deps.settings(), policy: this.policy })
  }

  /** "Not now" on the card: the places in it may alert again after 24 hours (and after the person has left). */
  async notNow(): Promise<void> {
    const engine = this.engine
    if (!engine || this.current === null) return
    const ops = engine.onAction('notNow', this.cardPlaceIds, this.deps.clock.wallMs())
    this.current = null
    this.cardPlaceIds = []
    if (ops.length > 0) await this.store(ops)
  }

  /** Resolves when every fix received so far has been handled. */
  idle(): Promise<void> {
    return this.queue
  }

  private beginWatch(plan: RequestPlan, atElapsedMs: number | null): void {
    this.watchedIntervalMs = plan.intervalMs
    this.lastPlanChangeMs = atElapsedMs
    this.stopWatching = this.deps.position.watch(
      { minIntervalMs: roundHalfUp(plan.intervalMs / 2), highAccuracy: true },
      (raw) => this.receive(raw),
      (e) => this.deps.onProblem?.(e.code),
    )
  }

  private receive(raw: RawFix): void {
    if (!this.active) return
    const elapsedMs = this.deps.clock.elapsedMs()
    this.queue = this.queue.then(() => this.handle(raw, elapsedMs))
  }

  private async store(ops: StateOp[]): Promise<void> {
    try {
      await this.deps.store.apply(ops)
    } catch {
      this.deps.onProblem?.('store')
    }
  }

  private async handle(raw: RawFix, elapsedMs: number): Promise<void> {
    const engine = this.engine
    if (!this.active || !engine) return
    const d = engine.onFix({
      wallMs: raw.wallMs,
      elapsedMs,
      lat: raw.lat,
      lon: raw.lon,
      accuracyM: raw.accuracyM,
      speedMps: raw.speedMps,
      utcOffsetMin: this.deps.clock.utcOffsetMin(raw.wallMs),
    })
    this.lastReason = d.reason
    if (d.ops.length > 0) await this.store(d.ops)
    if (d.status === 'alert' && d.alert) {
      this.current = d.alert
      this.cardPlaceIds = d.ops.filter((o) => o.op === 'fire').map((o) => (o as { placeId: string }).placeId)
      this.deps.onAlert(d.alert)
      if (this.deps.settings().buzz !== 'quiet') this.deps.buzzer.buzz([...this.policy.buzzPattern])
    }
    if (this.active && d.request.intervalMs !== this.watchedIntervalMs && (this.lastPlanChangeMs === null || elapsedMs - this.lastPlanChangeMs >= PLAN_CHANGE_MIN_MS)) {
      if (this.stopWatching) this.stopWatching()
      this.beginWatch(d.request, elapsedMs)
    }
  }
}
