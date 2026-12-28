// The start-up sequence (architecture.md section 6). Stage A gets the map on the screen without waiting for the
// network, the server, the sign-in state, the position or the alerts plugin; stage B starts those afterwards and can
// fail without anyone noticing. The storage and map pieces belong to other tasks and are called through the small
// ports below; every failure path of 6.2 is a test with fakes (boot.test.ts).
import type { AppLog, BeaconPort, Clock } from '@rocks/core/ports'
import type { BootStage, Delays } from '../testhooks'

export type FatalCode = 'open_failed' | 'bundle_missing'
export interface Fatal {
  code: FatalCode
  /** Technical, for the log and the details link only. */
  detail: string
}

/** What the data step throws when it cannot open the places. `bundle_missing` is a broken build (nothing to fall back on). */
export class BootFailure extends Error {
  readonly code: FatalCode
  readonly detail: string
  constructor(code: FatalCode, detail: string) {
    super(`${code}: ${detail}`)
    this.name = 'BootFailure'
    this.code = code
    this.detail = detail
  }
}

export type Banner = 'userdb_memory' | 'pins_failed'
export type Notice = 'data_needs_newer_app'

export interface DataOpened {
  count: number
  version: string
  /** The data's minAppVersion is above this app: it opened anyway, and the person is told (never a block). */
  needsNewerApp: boolean
}

/** Where start-up state goes: the app store implements it. */
export interface BootSink {
  setStage(s: BootStage): void
  /** The first start copies the bundled snapshot: 0 up to 1, or null when there is nothing to show. */
  setProgress(p: number | null): void
  setFatal(f: Fatal | null): void
  setBanner(b: Banner, on: boolean): void
  setNotice(n: Notice, on: boolean): void
}

/** The pieces boot calls, each wired to a store or service by the plugin. */
export interface BootDeps {
  clock: Clock
  log: Pick<AppLog, 'info' | 'warn' | 'error'>
  beacon: BeaconPort
  sink: BootSink
  delays: Delays
  /** The link the system opened the app with; held, and acted on at step 7. */
  launchUrl(): Promise<string | null>
  settings: { load(): Promise<void> }
  filters: { load(): Promise<void> }
  data: {
    /** Reads the active pointer, installs the bundled snapshot when there is none, opens, checks. Throws BootFailure. */
    openActive(onProgress: (p: number) => void): Promise<DataOpened>
    /** The version kept from before the last update, if the data service has one. */
    openPrevious?(): Promise<DataOpened>
    /** Puts the bundled snapshot in place and opens it. */
    installBundled?(onProgress: (p: number) => void): Promise<DataOpened>
  }
  user: {
    /** Opens and migrates the user database. Never deletes or recreates it. */
    open(): Promise<void>
    /** The fallback when open() threw: an empty database in memory, so the app still runs. */
    openInMemory(): Promise<void>
  }
  map: {
    /** Mounts the map with the plain background at once. */
    mountShell(): Promise<void> | void
    /** Starts the overview base layer; a failure leaves the plain background. */
    startOverview(): Promise<void>
    /** Loads the points file and starts clustering. */
    loadPins(): Promise<{ n: number }>
  }
  marks: { load(): Promise<void> }
  /** Acts on a link (openLink). */
  openLink(url: string): Promise<void>
  /** Stage B: each job is logged and ignored if it throws or hangs. */
  stageB: { name: string; run(): Promise<void> }[]
  /** Started with the map, before stage B's wait for the pins: small reads that a control on the map needs. Never waited for. */
  withMap?: { name: string; run(): Promise<void> }[]
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const fatalOf = (e: unknown): Fatal =>
  e instanceof BootFailure ? { code: e.code, detail: e.detail } : { code: 'open_failed', detail: errText(e) }

export class Boot {
  private st: BootStage = 'html'
  private pins: Promise<boolean> | null = null
  private opened: Promise<void>
  private markReady!: () => void

  constructor(private readonly d: BootDeps) {
    this.opened = new Promise<void>((resolve) => {
      this.markReady = resolve
    })
  }

  stage(): BootStage {
    return this.st
  }

  /** Resolves when stage A has finished, on the map or on the fatal screen. */
  ready(): Promise<void> {
    return this.opened
  }

  /** Resolves true when the pins loaded (or no load has started), false when they failed. */
  pinsSettled(): Promise<boolean> {
    return this.pins ?? Promise.resolve(true)
  }

  private setStage(s: BootStage): void {
    this.st = s
    this.d.sink.setStage(s)
  }

  private fatal(f: Fatal): void {
    this.d.log.error('boot', 'the places could not be opened', { code: f.code, detail: f.detail })
    this.d.sink.setProgress(null)
    this.d.sink.setFatal(f)
    this.setStage('fatal')
    this.markReady()
  }

  /** Steps 1 to 7 (architecture.md 6.1). */
  async runStageA(): Promise<void> {
    await this.stageA({ again: false, reinstall: false })
  }

  /** The fatal screen's "Try again": the data step and everything after it run again. */
  async retry(): Promise<void> {
    if (this.st !== 'fatal') return
    this.d.sink.setFatal(null)
    await this.stageA({ again: true, reinstall: false })
  }

  /** The fatal screen's "Get the places again": the bundled snapshot is put back, then start-up carries on. */
  async reinstall(): Promise<void> {
    if (this.st !== 'fatal') return
    this.d.sink.setFatal(null)
    await this.stageA({ again: true, reinstall: true })
  }

  private async stageA(o: { again: boolean; reinstall: boolean }): Promise<void> {
    const { log, beacon, sink } = this.d
    let launch: string | null = null
    if (!o.again) {
      this.setStage('config')
      beacon.emit('boot-config')
      launch = await this.safe(() => this.d.launchUrl(), null, 'launch link could not be read')

      this.setStage('prefs')
      await this.safe(() => this.d.settings.load(), undefined, 'settings could not be loaded')
      await this.safe(() => this.d.filters.load(), undefined, 'filters could not be loaded')
      beacon.emit('boot-prefs')
    }
    this.heldLaunch = o.again ? this.heldLaunch : launch
    if (launch !== null) this.launched = true

    // Steps 3 and 4 run side by side: the places and the user database do not depend on each other.
    this.setStage('data')
    const [data, user] = await Promise.all([
      this.openData(o.reinstall).then(
        (v) => ({ ok: true as const, v }),
        (e: unknown) => ({ ok: false as const, e }),
      ),
      this.openUser(),
    ])
    sink.setProgress(null)
    if (!data.ok) {
      this.fatal(fatalOf(data.e))
      return
    }
    beacon.emit('data-open', { count: data.v.count, version: data.v.version })
    sink.setNotice('data_needs_newer_app', data.v.needsNewerApp)
    if (user === 'ok') beacon.emit('userdb-open')

    // Step 5: the map shell appears at once on its plain background; the overview and the pins follow.
    this.setStage('map')
    try {
      await this.d.map.mountShell()
    } catch (e) {
      this.fatal({ code: 'open_failed', detail: `the map could not be mounted: ${errText(e)}` })
      return
    }
    beacon.emit('map-shell')
    void this.d.map.startOverview().catch((e: unknown) => log.warn('boot', 'overview map could not be started, plain background kept', { error: errText(e) }))
    this.startPins()

    // Step 6: visited and wanted. A failure leaves the pins without badges.
    this.setStage('marks')
    try {
      await this.d.marks.load()
      beacon.emit('marks-ready')
    } catch (e) {
      log.warn('boot', 'marks could not be loaded, pins drawn without badges', { error: errText(e) })
    }

    // Step 7: the link the app was opened with, then ready. Whatever opening it does, the start never waits for it for
    // ever: a link that has not opened in the time allowed is left to finish by itself.
    const link = this.heldLaunch
    this.heldLaunch = null
    if (link !== null) await this.openLaunch(link)
    this.setStage('ready')
    beacon.emit('app-ready')
    this.markReady()
  }

  private heldLaunch: string | null = null
  private launched = false

  /** Opens the launch link, logged and ignored if it throws or gives no answer in time. The link itself is never logged. */
  private async openLaunch(link: string): Promise<void> {
    let cancel: () => void = () => undefined
    const timeout = new Promise<'timeout'>((resolve) => {
      cancel = this.d.clock.after(this.d.delays.launchLinkMs, () => resolve('timeout'))
    })
    try {
      const r = await Promise.race([this.safe(() => this.d.openLink(link), undefined, 'launch link could not be opened').then(() => 'ok' as const), timeout])
      if (r === 'timeout') this.d.log.warn('boot', 'launch link gave no answer, left to finish by itself')
    } finally {
      cancel()
    }
  }

  /** The system opened the app with a link (a place link, a sign-in link): the first-start offer then waits (I-27). */
  openedByLink(): boolean {
    return this.launched
  }

  private async openData(reinstall: boolean): Promise<DataOpened> {
    const d = this.d.data
    const progress = (p: number): void => this.d.sink.setProgress(p)
    let last: unknown = new BootFailure('open_failed', 'no places could be opened')
    if (!reinstall) {
      try {
        return await d.openActive(progress)
      } catch (e) {
        this.d.log.warn('boot', 'the active places could not be opened', { error: errText(e) })
        // Nothing active and nothing bundled is a broken build: there is no fallback to try.
        if (e instanceof BootFailure && e.code === 'bundle_missing') throw e
        last = e
      }
      if (d.openPrevious) {
        try {
          return await d.openPrevious()
        } catch (e) {
          this.d.log.warn('boot', 'the previous places could not be opened', { error: errText(e) })
          last = e
        }
      }
    }
    if (!d.installBundled) throw last
    return await d.installBundled(progress)
  }

  private async openUser(): Promise<'ok' | 'memory'> {
    try {
      await this.d.user.open()
      return 'ok'
    } catch (e) {
      // The file is left exactly as it is: the next start tries again. Nothing is deleted or recreated.
      this.d.log.error('boot', 'the user database could not be opened, running on a temporary one', { error: errText(e) })
      try {
        await this.d.user.openInMemory()
      } catch (e2) {
        this.d.log.error('boot', 'the temporary user database failed too', { error: errText(e2) })
      }
      this.d.sink.setBanner('userdb_memory', true)
      return 'memory'
    }
  }

  private startPins(): void {
    const t0 = this.d.clock.monotonic()
    this.pins = this.d.map.loadPins().then(
      (r) => {
        this.d.sink.setBanner('pins_failed', false)
        this.d.beacon.emit('pins-ready', { n: r.n, ms: Math.round(this.d.clock.monotonic() - t0) })
        return true
      },
      (e: unknown) => {
        this.d.log.warn('boot', 'the places layer could not be loaded', { error: errText(e) })
        this.d.sink.setBanner('pins_failed', true)
        return false
      },
    )
  }

  /** The banner's Retry. */
  async retryPins(): Promise<void> {
    this.startPins()
    await this.pins
  }

  /**
   * Step 8: after the pins are in (or three seconds), the things that must never delay the map. Each job is logged and
   * ignored if it throws or hangs.
   */
  async runStageB(): Promise<void> {
    if (this.st === 'fatal') return
    this.setStage('stage-b')
    for (const j of this.d.withMap ?? []) void this.guarded(j)
    let cancel: () => void = () => undefined
    const waited = new Promise<void>((resolve) => {
      cancel = this.d.clock.after(this.d.delays.stageBWaitMs, resolve)
    })
    await Promise.race([this.pinsSettled().then(() => undefined), waited])
    cancel()
    await Promise.all(this.d.stageB.map((j) => this.guarded(j)))
    this.d.beacon.emit('stage-b-done')
    this.setStage('done')
  }

  private async guarded(job: { name: string; run(): Promise<void> }): Promise<void> {
    let cancel: () => void = () => undefined
    const timeout = new Promise<'timeout'>((resolve) => {
      cancel = this.d.clock.after(this.d.delays.stageBJobMs, () => resolve('timeout'))
    })
    try {
      const r = await Promise.race([job.run().then(() => 'ok' as const), timeout])
      if (r === 'timeout') this.d.log.warn('boot', `stage B job ${job.name} gave no answer, left to finish by itself`)
    } catch (e) {
      this.d.log.warn('boot', `stage B job ${job.name} failed`, { error: errText(e) })
    } finally {
      cancel()
    }
  }

  private async safe<T>(fn: () => Promise<T>, fallback: T, message: string): Promise<T> {
    try {
      return await fn()
    } catch (e) {
      this.d.log.warn('boot', message, { error: errText(e) })
      return fallback
    }
  }
}
