// SyncEngine (architecture section 8): the triggers, the ordered jobs, one retry policy, single flight. Framework-free;
// the jobs are small objects behind SyncJob that the app builds around its repositories. Nothing here knows what a job
// sends. The engine runs only while the app is alive and in the foreground; nothing syncs from the background.

import type { Cancel, Clock } from '../ports/clock'
import type { AppLifePort, NetworkPort } from '../ports/device'
import type { AppLog } from '../ports/log'
import { ServerError } from '../server/error'
import { delayFor, retryDelay, RETRY_BASE_MS } from './retry'

export type SyncReason = 'start' | 'foreground' | 'online' | 'enqueue' | 'retry' | 'tick' | 'manual'

export interface SyncDelays {
  /** The back-off steps (the retryBaseMs seam of architecture 3.1). */
  retryBaseMs: readonly number[]
  syncEnqueueDebounceMs: number
  syncForegroundMinGapMs: number
  syncTickMs: number
}
export const DEFAULT_SYNC_DELAYS: SyncDelays = {
  retryBaseMs: RETRY_BASE_MS,
  syncEnqueueDebounceMs: 2000,
  syncForegroundMinGapMs: 30000,
  syncTickMs: 300000,
}

export interface SyncJobContext {
  reason: SyncReason
  online: boolean
}
/** A job may report that it chose to do nothing (for example a data check not yet due). */
export interface JobResult {
  skipped?: string
}
export interface SyncJob {
  readonly name: string
  /** Skipped, without counting an attempt, while the phone has no connection. */
  readonly needsNetwork: boolean
  /** Skipped while the person is signed out. */
  readonly needsSignIn: boolean
  /** Skipped when no server address is set. Default: the same as needsNetwork. */
  readonly needsServer?: boolean
  /** Cheap check for the tick trigger: is anything waiting to be done? Default: no. */
  hasWork?(): Promise<boolean>
  /**
   * Throw a ServerError for a server failure (the engine decides about retrying). Any other throw is a local error: it is
   * logged and the job is tried again at the next trigger, not by the network timer.
   */
  run(ctx: SyncJobContext): Promise<JobResult | void>
}

export type JobState = 'idle' | 'ok' | 'skipped' | 'waiting' | 'failed' | 'needs_sign_in'
export interface JobStatus {
  state: JobState
  /** Failed tries since the last success, online or manual trigger. */
  attempt: number
  skipped?: string
  error?: string
}
export interface SyncStatus {
  running: boolean
  /** When the retry timer fires, epoch ms, or null. */
  retryAt: number | null
  needsSignIn: boolean
  needsUpgrade: boolean
  lastRunAt: number | null
  jobs: Record<string, JobStatus>
}

export interface SyncDeps {
  clock: Clock
  network: Pick<NetworkPort, 'status' | 'onChange'>
  appLife: Pick<AppLifePort, 'onForeground'> & { onBackground(cb: () => void): Cancel }
  jobs: readonly SyncJob[]
  log: Pick<AppLog, 'debug' | 'info' | 'warn' | 'error'>
  rand: () => number
  delays: SyncDelays
  /** Whether a server address is set. */
  configured: () => boolean
  signedIn: () => boolean
  /** A 401 came back: register a new device (DeviceIdentity). 'wait' means the ten-minute guard is running. */
  onUnauthorised?: () => Promise<'registered' | 'wait'>
  /** Called on every return to the foreground, before the engine decides to run: re-read the sign-in state. */
  onForeground?: () => void
}

interface Pending {
  reason: SyncReason
  /** Run only these jobs (a retry); null runs all. */
  only: Set<string> | null
}

export class SyncEngine {
  private readonly d: SyncDeps
  private started = false
  private foreground = true
  private lastOnline = true
  private cancelNet: Cancel | null = null
  private cancelFg: Cancel | null = null
  private cancelBg: Cancel | null = null
  private cancelTick: Cancel | null = null
  private cancelRetry: Cancel | null = null
  private cancelDebounce: Cancel | null = null
  private retryAt: number | null = null
  private running = false
  private again: Pending | null = null
  private readonly tracked = new Set<Promise<unknown>>()
  private lastAttemptAt: number | null = null
  private lastRunAt: number | null = null
  private needsSignIn = false
  private needsUpgrade = false
  private readonly blocked = new Set<string>()
  private readonly attempts = new Map<string, number>()
  private readonly states = new Map<string, JobStatus>()
  private readonly failedDelay = new Map<string, number>()
  private lastFailureUnreachable = false
  private listeners: ((s: SyncStatus) => void)[] = []

  constructor(deps: SyncDeps) {
    this.d = deps
    for (const j of deps.jobs) this.states.set(j.name, { state: 'idle', attempt: 0 })
  }

  start(): void {
    if (this.started) return
    this.started = true
    this.cancelNet = this.d.network.onChange((s) => {
      const wasOnline = this.lastOnline
      this.lastOnline = s.online
      if (s.online && !wasOnline) this.trigger('online')
    })
    this.cancelFg = this.d.appLife.onForeground(() => {
      this.foreground = true
      this.startTick()
      this.trigger('foreground')
    })
    this.cancelBg = this.d.appLife.onBackground(() => {
      this.foreground = false
      this.cancelTick?.()
      this.cancelTick = null
    })
    this.startTick()
    this.trigger('start')
  }

  stop(): void {
    this.started = false
    for (const c of [this.cancelNet, this.cancelFg, this.cancelBg, this.cancelTick, this.cancelRetry, this.cancelDebounce]) c?.()
    this.cancelNet = this.cancelFg = this.cancelBg = this.cancelTick = this.cancelRetry = this.cancelDebounce = null
    this.retryAt = null
  }

  /** Ask for a run for this reason; each reason has its own rule (architecture 8.1). */
  trigger(reason: SyncReason): void {
    if (!this.started) return
    switch (reason) {
      case 'start':
        this.request({ reason, only: null })
        return
      case 'foreground': {
        this.d.onForeground?.()
        if (this.retryAt !== null) return
        const now = this.d.clock.now()
        if (this.lastAttemptAt !== null && now - this.lastAttemptAt < this.d.delays.syncForegroundMinGapMs) return
        this.request({ reason, only: null })
        return
      }
      case 'online':
        this.resetBackoff()
        this.request({ reason, only: null })
        return
      case 'manual':
        this.resetBackoff()
        this.needsSignIn = false
        this.request({ reason, only: null })
        return
      case 'enqueue':
        if (this.retryAt !== null) return
        this.cancelDebounce?.()
        this.cancelDebounce = this.d.clock.after(this.d.delays.syncEnqueueDebounceMs, () => {
          this.cancelDebounce = null
          if (this.retryAt === null) this.request({ reason, only: null })
        })
        return
      case 'tick':
        if (this.retryAt !== null) return
        this.track(this.tickCheck())
        return
      case 'retry': {
        this.cancelRetry = null
        this.retryAt = null
        this.request({ reason, only: new Set(this.failedDelay.keys()) })
        return
      }
    }
  }

  /** Any server call succeeded after an "unreachable": run now and reset the back-off (architecture 8.1, online). */
  noteReachable(): void {
    if (this.retryAt !== null && this.lastFailureUnreachable) this.trigger('online')
  }

  /** Resolves when no run is under way or queued. Timers are not waited for. */
  async idle(): Promise<void> {
    while (this.tracked.size > 0) await Promise.all([...this.tracked])
  }

  status(): SyncStatus {
    const jobs: Record<string, JobStatus> = {}
    for (const [name, st] of this.states) jobs[name] = { ...st, attempt: this.attempts.get(name) ?? 0 }
    return {
      running: this.running,
      retryAt: this.retryAt,
      needsSignIn: this.needsSignIn,
      needsUpgrade: this.needsUpgrade,
      lastRunAt: this.lastRunAt,
      jobs,
    }
  }

  onStatus(cb: (s: SyncStatus) => void): Cancel {
    this.listeners.push(cb)
    return () => {
      this.listeners = this.listeners.filter((x) => x !== cb)
    }
  }

  // ---- internals ----

  private startTick(): void {
    this.cancelTick?.()
    this.cancelTick = this.d.clock.every(this.d.delays.syncTickMs, () => this.trigger('tick'))
  }

  private async tickCheck(): Promise<void> {
    for (const j of this.d.jobs) {
      try {
        if (j.hasWork && (await j.hasWork())) {
          this.request({ reason: 'tick', only: null })
          return
        }
      } catch (e) {
        this.d.log.warn('sync', `hasWork failed for ${j.name}: ${describe(e)}`)
      }
    }
  }

  private resetBackoff(): void {
    this.cancelRetry?.()
    this.cancelRetry = null
    this.retryAt = null
    this.failedDelay.clear()
    this.attempts.clear()
  }

  private request(p: Pending): void {
    if (this.running) {
      const q = this.again
      this.again = q === null ? p : { reason: p.reason === 'retry' && q.reason !== 'retry' ? q.reason : p.reason, only: q.only === null || p.only === null ? null : new Set([...q.only, ...p.only]) }
      return
    }
    this.running = true
    this.emit()
    this.track(this.loop(p))
  }

  private async loop(first: Pending): Promise<void> {
    let next: Pending | null = first
    try {
      while (next) {
        this.again = null
        await this.pass(next)
        next = this.again
      }
    } finally {
      this.running = false
      this.emit()
    }
  }

  private track(p: Promise<unknown>): void {
    const t = p.finally(() => this.tracked.delete(t))
    this.tracked.add(t)
  }

  private async pass(p: Pending): Promise<void> {
    const now = this.d.clock.now()
    this.lastAttemptAt = now
    this.lastRunAt = now
    let online = true
    try {
      online = (await this.d.network.status()).online
    } catch {
      online = true
    }
    this.lastOnline = online
    this.cancelRetry?.()
    this.cancelRetry = null
    this.retryAt = null

    for (const job of this.d.jobs) {
      if (p.only && !p.only.has(job.name)) continue
      const skip = this.skipReason(job, online)
      if (skip) {
        this.set(job.name, { state: 'skipped', skipped: skip })
        this.failedDelay.delete(job.name)
        continue
      }
      await this.runJob(job, p.reason)
    }
    this.scheduleRetry()
    this.emit()
  }

  private skipReason(job: SyncJob, online: boolean): string | null {
    if (this.blocked.has(job.name)) return 'upgrade_required'
    if ((job.needsServer ?? job.needsNetwork) && !this.d.configured()) return 'not_configured'
    if (job.needsNetwork && !online) return 'offline'
    if (job.needsSignIn && !this.d.signedIn()) return 'not_signed_in'
    return null
  }

  private async runJob(job: SyncJob, reason: SyncReason): Promise<void> {
    let reRegistered = false
    for (;;) {
      try {
        const r = await job.run({ reason, online: true })
        if (r && r.skipped) this.set(job.name, { state: 'skipped', skipped: r.skipped })
        else {
          this.set(job.name, { state: 'ok' })
          if (job.needsNetwork) this.lastFailureUnreachable = false
        }
        this.attempts.set(job.name, 0)
        this.failedDelay.delete(job.name)
        return
      } catch (e) {
        if (!(e instanceof ServerError)) {
          this.d.log.warn('sync', `${job.name}: ${describe(e)}`)
          this.set(job.name, { state: 'failed', error: describe(e) })
          this.failedDelay.delete(job.name)
          return
        }
        if (e.kind === 'not_configured') {
          this.set(job.name, { state: 'skipped', skipped: 'not_configured' })
          this.failedDelay.delete(job.name)
          return
        }
        if (e.action === 're_register') {
          if (!reRegistered && this.d.onUnauthorised) {
            reRegistered = true
            let res: 'registered' | 'wait' = 'wait'
            try {
              res = await this.d.onUnauthorised()
            } catch (err) {
              this.d.log.warn('sync', `${job.name}: registering a new device failed: ${describe(err)}`)
            }
            if (res === 'registered') continue
          }
          this.failBackoff(job, e, true)
          return
        }
        if (e.action === 'sign_in') {
          this.needsSignIn = true
          this.set(job.name, { state: 'needs_sign_in' })
          this.failedDelay.delete(job.name)
          return
        }
        if (e.action === 'upgrade') {
          this.needsUpgrade = true
          this.blocked.add(job.name)
          this.set(job.name, { state: 'skipped', skipped: 'upgrade_required' })
          this.failedDelay.delete(job.name)
          return
        }
        if (e.retryable) {
          this.failBackoff(job, e, false)
          return
        }
        this.d.log.warn('sync', `${job.name}: not retried: ${e.detail}`)
        this.set(job.name, { state: 'failed', error: e.detail })
        this.failedDelay.delete(job.name)
        return
      }
    }
  }

  private failBackoff(job: SyncJob, e: ServerError, forceBackoff: boolean): void {
    const attempt = this.attempts.get(job.name) ?? 0
    const delay = forceBackoff ? retryDelay(attempt, this.d.rand, undefined, this.d.delays.retryBaseMs) : delayFor(e, attempt, this.d.rand, this.d.delays.retryBaseMs)
    this.attempts.set(job.name, attempt + 1)
    this.lastFailureUnreachable = e.kind === 'unreachable' || e.kind === 'timeout'
    this.d.log.info('sync', `${job.name}: will retry (${e.kind})`)
    if (delay === null) {
      this.set(job.name, { state: 'failed', error: e.detail })
      this.failedDelay.delete(job.name)
      return
    }
    this.set(job.name, { state: 'waiting', error: e.detail })
    this.failedDelay.set(job.name, Math.round(delay))
  }

  private scheduleRetry(): void {
    if (this.failedDelay.size === 0) return
    const delay = Math.min(...this.failedDelay.values())
    this.retryAt = this.d.clock.now() + delay
    this.cancelRetry = this.d.clock.after(delay, () => this.trigger('retry'))
  }

  private set(name: string, st: Omit<JobStatus, 'attempt'>): void {
    this.states.set(name, { ...st, attempt: this.attempts.get(name) ?? 0 })
  }

  private emit(): void {
    if (this.listeners.length === 0) return
    const s = this.status()
    for (const cb of [...this.listeners]) cb(s)
  }
}

function describe(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
