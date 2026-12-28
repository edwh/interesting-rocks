// "Where am I": the permission, the watch, the heading and follow mode, over the position and heading ports
// (architecture.md 2, D-ARCH-06, D-ARCH-07). Framework-free: the location store mirrors `state`. Position is never
// stored, and never written to the log or a beacon as a coordinate (brief K).
import type {
  AppLog,
  BeaconPort,
  Cancel,
  Clock,
  Fix,
  Heading,
  HeadingPort,
  PositionError,
  PositionPermission,
  PositionPort,
} from '@rocks/core/ports'
import { COMPASS_MAX_AGE_MS, chooseHeading, smoothHeading } from './heading'

/** No first fix after this long: say so (ux.md loc.still_looking). */
export const STILL_LOOKING_AFTER_MS = 20_000
/** No fix for this long after having one: the position is lost (loc.lost). */
export const LOST_AFTER_MS = 15_000
/** The compass is drawn at most this often. */
export const HEADING_MIN_GAP_MS = 100

export type LocationStatus = 'idle' | 'waiting' | 'still-looking' | 'fixed' | 'lost' | 'denied' | 'approximate' | 'off'

export interface LocationState {
  permission: PositionPermission
  status: LocationStatus
  fix: Fix | null
  watching: boolean
  follow: boolean
  headingDeg: number | null
  /**
   * How sure the compass is of its latest reading while it is under COMPASS_MAX_AGE_MS old, else null. Set even when
   * the reading is `unreliable` and so not used for headingDeg, so Which way? can ask for the figure of eight.
   */
  compassAccuracy: Heading['accuracy'] | null
  error: PositionError['code'] | null
}

export interface LocationDeps {
  position: PositionPort
  heading: HeadingPort
  clock: Clock
  log: Pick<AppLog, 'info' | 'warn'>
  beacon: BeaconPort
  /** The nearest place to a fix, for the emulator's `fix` beacon (an id and a distance, never a coordinate). */
  nearest?: (fix: Fix) => { id: string; dm: number } | null
}

export type OneOff = { ok: true; fix: Fix } | { ok: false; code: PositionError['code'] }

export class LocationController {
  private current: LocationState = {
    permission: 'prompt',
    status: 'idle',
    fix: null,
    watching: false,
    follow: false,
    headingDeg: null,
    compassAccuracy: null,
    error: null,
  }
  private listeners = new Set<(s: LocationState) => void>()
  private stopWatch: Cancel | null = null
  private stopCompass: Cancel | null = null
  private stillTimer: Cancel | null = null
  private lostTimer: Cancel | null = null
  private stillLooking = false
  private lost = false
  private compass: Heading | null = null
  private smoothed: number | null = null
  private lastCompassAt = -Infinity

  constructor(private readonly d: LocationDeps) {}

  get state(): LocationState {
    return this.current
  }

  subscribe(cb: (s: LocationState) => void): Cancel {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  /** Reads the permission; never prompts. A grant already given starts nothing: the screens decide when to watch. */
  async refreshPermission(): Promise<PositionPermission> {
    let p: PositionPermission = 'prompt'
    try {
      p = await this.d.position.permission()
    } catch (e) {
      this.d.log.warn('position', 'permission could not be read', { error: errText(e) })
    }
    this.set({ permission: p })
    return p
  }

  /** Prompts (called only after the explanation screen). A grant starts the watch. */
  async request(): Promise<PositionPermission> {
    let p: PositionPermission = 'denied'
    try {
      p = await this.d.position.request()
    } catch (e) {
      this.d.log.warn('position', 'permission request failed', { error: errText(e) })
    }
    this.set({ permission: p })
    if (p === 'granted') this.start()
    return p
  }

  /** Starts watching (once). Does nothing unless the permission is granted. */
  start(): void {
    if (this.stopWatch !== null || this.current.permission !== 'granted') return
    this.stillLooking = false
    this.lost = false
    this.stillTimer = this.d.clock.after(STILL_LOOKING_AFTER_MS, () => {
      this.stillLooking = true
      this.set({})
    })
    this.stopWatch = this.d.position.watch(
      { highAccuracy: true },
      (f) => this.onFix(f),
      (e) => this.onError(e),
    )
    this.stopCompass = this.d.heading.watch((h) => this.onCompass(h))
    this.set({ watching: true, error: null })
  }

  stop(): void {
    this.stopWatch?.()
    this.stopCompass?.()
    this.stillTimer?.()
    this.lostTimer?.()
    this.stopWatch = this.stopCompass = this.stillTimer = this.lostTimer = null
    this.stillLooking = false
    this.lost = false
    this.compass = null
    this.smoothed = null
    this.set({ watching: false, follow: false, headingDeg: null, compassAccuracy: null })
  }

  /** The map task tells the controller how to name the nearest place, for the emulator's `fix` beacon. */
  setNearest(fn: LocationDeps['nearest']): void {
    this.d.nearest = fn
  }

  setFollow(on: boolean): void {
    this.set({ follow: on })
  }

  /** One position read, for "Show where I am" and "Places near me"; says why when it cannot. */
  async locateOnce(): Promise<OneOff> {
    const perm = await this.refreshPermission()
    if (perm !== 'granted') return { ok: false, code: 'denied' }
    try {
      const fix = await this.d.position.current({ timeoutMs: 20_000, highAccuracy: true })
      this.onFix(fix)
      return { ok: true, fix }
    } catch (e) {
      const code = (e as Partial<PositionError>)?.code ?? 'unavailable'
      this.set({ error: code })
      return { ok: false, code }
    }
  }

  private onFix(f: Fix): void {
    this.lost = false
    this.lostTimer?.()
    this.lostTimer = this.d.clock.after(LOST_AFTER_MS, () => {
      this.lost = true
      this.set({})
    })
    const near = this.d.nearest?.(f)
    // Only an id and a rounded distance: never a coordinate.
    this.d.beacon.emit('fix', near ? { nearest: near.id, dm: Math.round(near.dm / 10) * 10 } : { acc: Math.round(f.accuracyM) })
    this.set({ fix: f, error: null, headingDeg: this.pickHeading(f), compassAccuracy: this.compassAccuracy() })
  }

  private onError(e: PositionError): void {
    this.d.log.warn('position', 'watch error', { code: e.code })
    this.set({ error: e.code })
  }

  private onCompass(h: Heading): void {
    const mono = this.d.clock.monotonic()
    if (mono - this.lastCompassAt < HEADING_MIN_GAP_MS) return
    this.lastCompassAt = mono
    this.smoothed = smoothHeading(this.smoothed, h.deg)
    this.compass = { ...h, deg: this.smoothed }
    this.set({ headingDeg: this.pickHeading(this.current.fix), compassAccuracy: this.compassAccuracy() })
  }

  private compassAccuracy(): Heading['accuracy'] | null {
    const c = this.compass
    return c !== null && this.d.clock.now() - c.atMs < COMPASS_MAX_AGE_MS ? c.accuracy : null
  }

  private pickHeading(fix: Fix | null): number | null {
    return chooseHeading(this.compass, fix, this.d.clock.now())
  }

  private statusFor(s: Omit<LocationState, 'status'>): LocationStatus {
    if (s.permission === 'denied') return 'denied'
    if (s.permission === 'approximate') return 'approximate'
    if (!s.watching) return s.fix ? (this.lost ? 'lost' : 'fixed') : 'idle'
    if (s.fix === null) return s.error === 'unavailable' ? 'off' : this.stillLooking ? 'still-looking' : 'waiting'
    return this.lost ? 'lost' : 'fixed'
  }

  private set(patch: Partial<Omit<LocationState, 'status'>>): void {
    const next = { ...this.current, ...patch }
    this.current = { ...next, status: this.statusFor(next) }
    for (const l of [...this.listeners]) l(this.current)
  }
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
