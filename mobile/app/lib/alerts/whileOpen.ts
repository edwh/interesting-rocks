// The while-the-app-is-open mode (alerts.md section 9): the engine of core/src/alerts run by the page. This file only
// joins the ports the session wants to what the app has: the position port (with the places around a fix read first, see
// directory.ts), the plugin's state store (the one store of what has been told, D-ALERT-13), the marks as row numbers,
// the points file as the index, the clock and the buzz. Nothing here decides anything.
import { WhileOpenSession, pointIndexOf } from '@rocks/core/alerts'
import type { AlertModel, AlertSettings, MarkKind, MarksView, PointIndex, RawFix, SessionProblem } from '@rocks/core/alerts'
import { PointsFile } from '@rocks/core/points'
import type { AlertsPort, AppLog, Clock, PlacesStore, PositionPort } from '@rocks/core/ports'
import { PlaceCache } from './directory'

export interface WhileOpenDeps {
  position: Pick<PositionPort, 'watch'>
  /** The plugin's store (the browser adapter's in a page): what has been told, and the vibration. */
  alerts: Pick<AlertsPort, 'loadEngineState' | 'applyStateOps' | 'buzz'>
  clock: Clock
  log: Pick<AppLog, 'info' | 'warn'>
  /** The whole points file, read when the mode first starts. */
  loadPoints(): Promise<ArrayBuffer>
  places(): PlacesStore | null
  meta(): { dataVersion: string; contentHash: string }
  /** As the plugin is given them (units laid over), read at start and on `reload`. */
  settings(): AlertSettings
  marks(): { visited: ReadonlySet<string>; wanted: ReadonlySet<string>; hidden: ReadonlySet<string> }
  onAlert(model: AlertModel): void
  onProblem?(code: SessionProblem): void
  /** Called after each fix has been decided: why it gave no alert, or null when it gave one. */
  onFixHandled?(reason: string | null): void
}

/** The marks as the engine reads them: sets of row numbers, rebuilt from ids whenever data or marks change (D-ALERT-04). */
class NumberMarks implements MarksView {
  private sets: Record<MarkKind, Set<number>> = { visited: new Set(), wanted: new Set(), hidden: new Set() }
  has(kind: MarkKind, n: number): boolean {
    return this.sets[kind].has(n)
  }
  set(sets: Record<MarkKind, Set<number>>): void {
    this.sets = sets
  }
}

export class WhileOpen {
  private session: WhileOpenSession | null = null
  private cache: PlaceCache | null = null
  private index: PointIndex | null = null
  private indexFor = ''
  private readonly marksView = new NumberMarks()
  private starting: Promise<void> | null = null
  private wanted = false

  constructor(private readonly d: WhileOpenDeps) {}

  /** The session is watching the position. */
  get running(): boolean {
    return this.session?.running ?? false
  }
  /** The engine would answer 'speed' now (trips.md 6.2): the driving line of S-16's card. False while not watching. */
  get quietForSpeed(): boolean {
    return this.session?.quietForSpeed ?? false
  }
  /** Why the last fix gave no alert, for status and tests. */
  get lastReason(): string | null {
    return this.session?.lastReason ?? null
  }

  /** Starts watching. Reads the points file and the marks first; a failure is logged and the mode stays stopped. */
  start(): Promise<void> {
    this.wanted = true
    this.starting ??= this.doStart().finally(() => {
      this.starting = null
    })
    return this.starting
  }

  private async doStart(): Promise<void> {
    try {
      const store = this.d.places()
      if (store === null) throw new Error('the places are not open')
      const meta = this.d.meta()
      if (this.index === null || this.indexFor !== meta.contentHash || this.cache === null) {
        const file = PointsFile.parse(await this.d.loadPoints())
        this.index = pointIndexOf(file, meta)
        this.indexFor = meta.contentHash
        this.cache = new PlaceCache(store)
        this.session = null
      }
      await this.readMarks(store)
      if (!this.wanted) return
      this.session ??= new WhileOpenSession({
        position: { watch: (opts, onFix, onError) => this.watch(opts, onFix, onError) },
        store: { load: () => this.d.alerts.loadEngineState(), apply: (ops) => this.d.alerts.applyStateOps({ ops }) },
        clock: { wallMs: () => this.d.clock.now(), elapsedMs: () => Math.round(this.d.clock.monotonic()), utcOffsetMin: (w) => this.d.clock.offsetMinutes(w) },
        buzzer: { buzz: (pattern) => void this.d.alerts.buzz({ pattern }).catch(() => undefined) },
        index: this.index,
        directory: this.cache,
        marks: this.marksView,
        settings: () => this.d.settings(),
        onAlert: (m) => this.d.onAlert(m),
        onProblem: (c) => {
          this.d.log.warn('alerts', 'while-open problem', { code: c })
          this.d.onProblem?.(c)
        },
      })
      await this.session.start()
      this.d.log.info('alerts', 'while-open started')
    } catch (e) {
      this.d.log.warn('alerts', 'while-open could not start', { error: e instanceof Error ? e.message : String(e) })
    }
  }

  /** The position port's watch, with the places around each fix read before the engine sees it, in order. */
  private watch(
    opts: { minIntervalMs: number; highAccuracy: boolean },
    onFix: (raw: RawFix) => void,
    onError: (e: { code: 'denied' | 'unavailable' | 'timeout' }) => void,
  ): () => void {
    let live = true
    let chain: Promise<void> = Promise.resolve()
    const cancel = this.d.position.watch(
      { highAccuracy: opts.highAccuracy },
      (f) => {
        const at = this.d.clock.now()
        chain = chain.then(async () => {
          await this.cache?.prefetch(f.lat, f.lon)
          if (!live) return
          onFix({ wallMs: at, lat: f.lat, lon: f.lon, accuracyM: Number.isFinite(f.accuracyM) ? f.accuracyM : null, speedMps: f.speedMps !== undefined && Number.isFinite(f.speedMps) ? f.speedMps : null })
          // Told once the engine has dealt with this fix, so a test can wait for it instead of guessing a time.
          if (this.d.onFixHandled) {
            await this.session?.idle()
            this.d.onFixHandled(this.session?.lastReason ?? null)
          }
        })
      },
      (e) => onError({ code: e.code }),
    )
    return () => {
      live = false
      cancel()
    }
  }

  stop(): void {
    this.wanted = false
    this.session?.stop()
  }

  /** Settings, marks or places changed: rebuild what the engine caches and keep what has been told. */
  async reload(): Promise<void> {
    const store = this.d.places()
    if (store === null || this.session === null) return
    await this.readMarks(store)
    this.session.reload()
  }

  /** "Not now" on the card (alerts.md D-ALERT-08). */
  notNow(): Promise<void> {
    return this.session?.notNow() ?? Promise.resolve()
  }

  /** Resolves when every fix received so far has been handled (tests). */
  idle(): Promise<void> {
    return this.session?.idle() ?? Promise.resolve()
  }

  private async readMarks(store: PlacesStore): Promise<void> {
    const m = this.d.marks()
    const numbers = async (ids: ReadonlySet<string>): Promise<Set<number>> => (ids.size === 0 ? new Set() : new Set((await store.numbersForIds([...ids])).values()))
    this.marksView.set({ visited: await numbers(m.visited), wanted: await numbers(m.wanted), hidden: await numbers(m.hidden) })
  }
}
