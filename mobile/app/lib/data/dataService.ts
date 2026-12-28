// The data service (data.md 11.3, architecture.md 6.1 steps 3 and 4): opens the active places database and the user
// database, installs the bundled snapshot when there is none or it is newer, repairs, rolls back, reconciles, and
// carries the update machine of core/src/data/updater.ts. Plain TypeScript over the ports, so it runs in Vitest with
// the real stores on fixture data; the Pinia store (stores/data.ts) is a thin shell around it.
import {
  activeVersionFor,
  checkPointsAgainst,
  compareAppVersion,
  createUpdater,
  needsReconcile,
  parseManifest,
  planStartup,
  reconcile,
  settledAfterHealthyStart,
} from '@rocks/core/data'
import type { ReconcileUser, UpdateResult, Updater, UpdaterState } from '@rocks/core/data'
import type {
  ActiveState,
  ActiveVersion,
  AppLog,
  Clock,
  DataInstaller,
  LayerRow,
  Manifest,
  NearRow,
  PhotoFilesPort,
  PlacesStore,
  StageProgress,
  StorageFactory,
  UserStore,
} from '@rocks/core/ports'
import type { PlacesStoreWithMeta } from '../adapters/storage/places'
import type { UserStoreWithWipe } from '../adapters/storage/user'
import { BootFailure } from '../boot/boot'
import type { DataOpened } from '../boot/boot'

export interface DataServiceDeps {
  storage: StorageFactory
  installer: DataInstaller
  clock: Clock
  log: Pick<AppLog, 'info' | 'warn' | 'error'>
  appVersion: string
  /** The data address (RuntimeConfig.dataUrl): '' means the bundled snapshot only. */
  dataUrl(): string
  /** The text of the bundled manifest.json, or null when it cannot be read (a broken build). */
  readBundledManifest(): Promise<string | null>
  /** An empty user database in memory, for when the real one cannot be opened. */
  memoryUser(): Promise<UserStore>
  /** Something changed that a store should copy: the places, the user database or the update state. */
  onChange(): void
  /** The person's choice "Update places" (ux.md S-19): 'ask' is never downloaded to automatically. Default 'unmetered'. */
  autoDownload?(): 'unmetered' | 'ask'
  /**
   * True when the connection costs the person money though the installer cannot tell (the browser build has no metered
   * flag; the network port says 'cellular'). Combined with the installer's own answer.
   */
  meteredHint?(): Promise<boolean>
  /** The places were replaced by an update (not the first install, a repair or a rollback): the one notice of ux.md S-19. */
  onUpdated?(n: UpdateNotice): void
  /** The newer places that came with the app could not be put in, and why; at most once for each reason since the app started. */
  onBundledFailed?(code: string): void
  /** The phone's own copies of the person's photos: emptied with the user database. */
  photoFiles?: Pick<PhotoFilesPort, 'list' | 'remove'>
}

/** What the person is told after an update switched in (ux.md S-19): data.done and data.removed_* once, the new layers until closed. */
export interface UpdateNotice {
  dataVersion: string
  dataDate: string
  places: number
  /** Saved places this update left without a place (orphans since this version, not kept). */
  gone: number
  /** The keys of the layers this update added. */
  newLayers: string[]
}

/** A saved place that left the map, or that the app relinked on a guess it is not sure of (data.md 7.3). */
export type GonePlace =
  | { kind: 'gone'; id: string; name: string; layer: string; lat5: number; lon5: number; reason: string }
  | { kind: 'unsure'; id: string; newId: string; name: string; newName: string; layer: string; lat5: number; lon5: number }

/** How far round a place that left the map "Relink" looks for the place it became, and how many it offers. */
export const RELINK_RADIUS_M = 2000
export const RELINK_LIMIT = 30
const BYTES_KEY = 'data.bytes'

/** The keys of the layers in `next` that are not in `before`, in the order of `next`. */
export function newLayerKeys(before: readonly { key: string }[], next: readonly { key: string }[]): string[] {
  const had = new Set(before.map((l) => l.key))
  return next.filter((l) => !had.has(l.key)).map((l) => l.key)
}

/** The share of the install bar each phase takes: the database file is nine tenths of the work, the points file one. */
const PHASES: Record<StageProgress['phase'], [number, number]> = { download: [0, 0.7], verify: [0.7, 0.75], unpack: [0.75, 0.95], check: [0.95, 1] }

export function progressFraction(p: StageProgress): number {
  const [from, to] = PHASES[p.phase]
  const within = p.total > 0 ? Math.min(1, Math.max(0, p.done / p.total)) : 0
  const file = from + (to - from) * within
  return p.file === 'db' ? 0.9 * file : 0.9 + 0.1 * file
}

const activeOf = (v: ActiveVersion): ActiveState => ({ format: 1, current: v, previous: null, healthyStarts: 1 })
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const slash = (u: string): string => (u === '' || u.endsWith('/') ? u : `${u}/`)

export class DataService {
  private readonly d: DataServiceDeps
  readonly updater: Updater
  private _places: PlacesStoreWithMeta | null = null
  private _user: UserStore | null = null
  private _active: ActiveState | null = null
  private _userInMemory = false
  private _needsNewerApp = false
  private _changes = 0
  private readonly reconcileUser: ReconcileUser
  private reconciling: Promise<void> = Promise.resolve()
  private gate!: { resolve(u: UserStore): void; reject(e: unknown): void; promise: Promise<UserStore> }
  /** The installer as the update machine sees it: its network answer joined with the metered hint. */
  private readonly installer: DataInstaller
  /** True while the first install or a repair runs: neither is news to the person. */
  private quiet = false
  /** The layers of the places that were open before the last swap, for "New on the map". */
  private layersBefore: readonly LayerRow[] | null = null
  /** Unzipped bytes of each version whose manifest the app has seen (the bundled one, installed ones). */
  private readonly sizes = new Map<string, number>()
  /** Run after each swap of the places, before the stores are told (addSwapHook). */
  private swapHooks: ((places: PlacesStore) => Promise<void>)[] = []

  constructor(d: DataServiceDeps) {
    this.d = d
    let resolve!: (u: UserStore) => void
    let reject!: (e: unknown) => void
    const promise = new Promise<UserStore>((res, rej) => {
      resolve = res
      reject = rej
    })
    promise.catch(() => undefined)
    this.gate = { resolve, reject, promise }
    const wait = () => this.gate.promise
    const user: ReconcileUser = this.reconcileUser = {
      listTracked: async (l, o) => (await wait()).listTracked(l, o),
      listOrphans: async (o) => (await wait()).listOrphans(o),
      refreshSnapshot: async (id, s) => (await wait()).refreshSnapshot(id, s),
      relink: async (...a) => (await wait()).relink(...a),
      upsertOrphan: async (o) => (await wait()).upsertOrphan(o),
      deleteOrphan: async (id) => (await wait()).deleteOrphan(id),
      setSetting: async (k, v) => (await wait()).setSetting(k, v),
    }
    const hint = d.meteredHint
    this.installer =
      hint === undefined
        ? d.installer
        : (Object.create(d.installer, {
            network: {
              value: async () => {
                const n = await d.installer.network()
                return { connected: n.connected, metered: n.metered || (await hint().catch(() => false)) }
              },
            },
          }) as DataInstaller)
    this.updater = createUpdater({
      installer: this.installer,
      clock: d.clock,
      settings: {
        // The choice is the settings store's (kept with the other settings); the machine asks for it by this key.
        get: async (k) => (k === 'data.autoDownload' && d.autoDownload !== undefined ? d.autoDownload() : (await wait()).getSetting(k)),
        set: async (k, v) => (await wait()).setSetting(k, v),
      },
      baseUrl: () => slash(d.dataUrl()),
      appVersion: d.appVersion,
      user,
      openPlaces: async (v) => {
        await this.freeName(v)
        // The reconcile that follows writes in many small transactions. Should the app be closed half way, the saved
        // places match neither version; with the setting cleared the next start reconciles them with whatever is active.
        await (await wait()).setSetting('data.reconciled', '')
        return d.storage.openPlaces(activeOf(v))
      },
      reopen: (a) => this.reopen(a),
      selfCheck: (v) => this.selfCheck(v),
      onDataChanged: (v) => {
        this._changes++
        d.log.info('data', 'the places changed', { dataVersion: v.dataVersion })
        d.onChange()
        // A switch to the version being installed (not a rollback to the one before it): remember its size and, unless
        // it is the first install or a repair, tell the person once.
        const s = this.updater.state
        if (s.kind === 'Switching' && s.manifest.dataVersion === v.dataVersion) {
          this.rememberSize(s.manifest, true)
          if (!this.quiet) void this.notify(v, this.layersBefore)
        }
      },
    })
    this.updater.subscribe(() => d.onChange())
  }

  get places(): PlacesStore | null {
    return this._places
  }
  get user(): UserStore | null {
    return this._user
  }
  get active(): ActiveState | null {
    return this._active
  }
  get userInMemory(): boolean {
    return this._userInMemory
  }
  get needsNewerApp(): boolean {
    return this._needsNewerApp
  }
  /** How many times the places were replaced since start (stores that cache by row number reload when it changes). */
  get changes(): number {
    return this._changes
  }
  get update(): UpdaterState {
    return this.updater.state
  }
  get lastResult(): UpdateResult | null {
    return this.updater.lastResult
  }

  /**
   * A step run after every swap of the places (an update, a repair, a rollback) with the new places open and before the
   * stores read them: the account side works out which added places the new data holds (new-places.md 3.4), so a square pin
   * is never drawn beside its public pin. A failure is logged; the swap goes on. Returns the function that removes it.
   */
  addSwapHook(hook: (places: PlacesStore) => Promise<void>): () => void {
    this.swapHooks.push(hook)
    return () => {
      this.swapHooks = this.swapHooks.filter((h) => h !== hook)
    }
  }

  // ---- the user database ------------------------------------------------------------------------------------

  async openUser(): Promise<UserStore> {
    const u = await this.d.storage.openUser()
    // The browser opens an empty session database itself when the stored copy is unreadable or from a newer app, and says
    // why; here that is the same failure as on the phone, so boot takes its fallback and shows its banner.
    const problem = (this.d.storage as { userDbProblem?: Error | null }).userDbProblem ?? null
    if (problem !== null) {
      await u.close().catch(() => undefined)
      throw problem
    }
    this._user = u
    this._userInMemory = false
    this.gate.resolve(u)
    this.d.onChange()
    void this.loadSizes(u)
    return u
  }

  async openUserInMemory(): Promise<UserStore> {
    try {
      const u = await this.d.memoryUser()
      this._user = u
      this._userInMemory = true
      this.gate.resolve(u)
      this.d.onChange()
      return u
    } catch (e) {
      this.gate.reject(e)
      throw e
    }
  }

  async resetUser(): Promise<void> {
    const u = (await this.gate.promise) as Partial<UserStoreWithWipe>
    if (typeof u.wipeAll !== 'function') throw new Error('this user database cannot be emptied')
    await u.wipeAll()
    // the photos' own copies are files, not rows: they go with the database (photos.md section 2 step 10)
    const files = this.d.photoFiles
    if (files) for (const name of await files.list()) await files.remove(name)
    this.d.onChange()
  }

  // ---- the places -------------------------------------------------------------------------------------------

  private async readBundled(): Promise<Manifest | null> {
    let text: string | null = null
    try {
      text = await this.d.readBundledManifest()
    } catch (e) {
      this.d.log.warn('data', 'the bundled manifest could not be read', { error: errText(e) })
    }
    if (text === null) return null
    const r = parseManifest(text)
    if (!r.ok) {
      this.d.log.warn('data', 'the bundled manifest is not valid', { detail: r.detail })
      return null
    }
    this.rememberSize(r.manifest, false)
    return r.manifest
  }

  /** Opens the places of `a` and checks them against the pointer (and the points file); keeps them on success. */
  private async openChecked(a: ActiveState): Promise<void> {
    const cur = this._active
    if (this._places !== null && cur !== null && cur.current.dataVersion === a.current.dataVersion && cur.current.contentHash === a.current.contentHash) {
      this._active = a
      return
    }
    const store = await this.d.storage.openPlaces(a)
    try {
      const problem = await this.pointsProblem(a)
      if (problem !== null) throw new Error(problem)
    } catch (e) {
      await store.close().catch(() => undefined)
      throw e
    }
    await this.swap(store as PlacesStoreWithMeta, a)
  }

  private async pointsProblem(a: ActiveState): Promise<string | null> {
    return checkPointsAgainst(await this.d.installer.readPoints(a), a.current)
  }

  private async swap(next: PlacesStoreWithMeta, a: ActiveState): Promise<void> {
    const old = this._places
    if (old !== null && old !== next) this.layersBefore = old.info.layers
    this._places = next
    this._active = a
    this._needsNewerApp = compareAppVersion(next.meta.min_app_version ?? '0', this.d.appVersion) > 0
    // before the stores read the new places (and the map is rebuilt from them): new-places.md 3.4's on_map
    for (const hook of [...this.swapHooks]) {
      try {
        await hook(next)
      } catch (e) {
        this.d.log.warn('data', 'a step after the places changed failed', { error: errText(e) })
      }
    }
    this.d.onChange()
    if (old !== null && old !== next) await old.close().catch((e) => this.d.log.warn('data', 'the old places database did not close', { error: errText(e) }))
  }

  /**
   * The phone's plugin keeps one connection per database name and refuses a second ("Connection <name> already exists").
   * Putting the version that is open back over itself (a repair) promotes a new file under the name that is open, so the
   * open connection is closed before the name is opened again; it would read the replaced file otherwise. A version with
   * another name leaves the open one alone, so it keeps serving until the switch.
   */
  private async freeName(v: ActiveVersion): Promise<void> {
    const old = this._places
    if (old === null || this._active?.current.dbName !== v.dbName) return
    this._places = null
    await old.close().catch((e) => this.d.log.warn('data', 'the places database did not close before being put back', { error: errText(e) }))
  }

  private async reopen(a: ActiveState): Promise<void> {
    await this.freeName(a.current)
    const store = await this.d.storage.openPlaces(a)
    await this.swap(store as PlacesStoreWithMeta, a)
  }

  private async selfCheck(v: ActiveVersion): Promise<string | null> {
    try {
      const a = activeOf(v)
      const open = this._places !== null && this._active?.current.dataVersion === v.dataVersion
      if (!open) await (await this.d.storage.openPlaces(a)).close()
      return await this.pointsProblem(a)
    } catch (e) {
      return errText(e)
    }
  }

  private async installBundled(m: Manifest, onProgress: (p: number) => void, force: boolean): Promise<void> {
    const off = this.updater.subscribe((s) => {
      if (s.kind === 'Staging' && s.progress !== null) onProgress(progressFraction(s.progress))
    })
    try {
      onProgress(0)
      await this.updater.installFromAsset(m, { force })
    } finally {
      off()
    }
    const r = this.updater.lastResult
    if (r !== null && r.kind === 'Failed') throw new BootFailure('open_failed', `the bundled places could not be installed (${r.code}): ${r.detail}`)
    onProgress(1)
  }

  private opened(): DataOpened {
    const a = this._active!
    return { count: a.current.places, version: a.current.dataVersion, needsNewerApp: this._needsNewerApp }
  }

  /** Start-up step 3: the active places, installing the bundled snapshot first when there are none or it is newer. */
  async bootOpen(onProgress: (p: number) => void): Promise<DataOpened> {
    const bundled = await this.readBundled()
    let active = await this.d.installer.readActive()
    const plan = planStartup(active, bundled, this.d.appVersion)
    if (plan.kind === 'install') {
      if (bundled === null) throw new BootFailure('bundle_missing', 'there are no places on the phone and the bundled snapshot cannot be read')
      if (plan.blocking) {
        this.d.log.info('data', 'installing the bundled places', { why: plan.why })
        await this.installQuietly(() => this.installBundled(bundled, onProgress, false))
      } else {
        // a newer bundle than what is installed: the person keeps using what they have while it installs as an update
        this.bundledWaiting = bundled
        void this.takeBundled()
      }
      if (plan.blocking) active = await this.d.installer.readActive()
    }
    if (active === null) active = await this.d.installer.readActive()
    if (active === null) throw new BootFailure('open_failed', 'no places are installed')
    try {
      await this.openChecked(active)
    } catch (e) {
      throw new BootFailure('open_failed', errText(e))
    }
    await this.settle()
    if (plan.kind !== 'install' || plan.blocking) await this.removeStrays()
    this.startReconcile()
    return this.opened()
  }

  /** The places that came with this version of the app, while they are newer than those in use. */
  private bundledWaiting: Manifest | null = null
  private bundledRun: Promise<void> | null = null
  private readonly bundledTold = new Set<string>()

  /**
   * Puts in the newer places that came with the app, in the background: at start, and again whenever the app comes back to the
   * screen while they are still not in use. With exploring on the app's process lives for days, so "the next start" could be
   * a long time after a try that failed: a phone was still on the old places an hour after its update (28 December 2026).
   */
  takeBundled(): Promise<void> {
    const m = this.bundledWaiting
    if (m === null) return Promise.resolve()
    this.bundledRun ??= this.tryBundled(m).finally(() => (this.bundledRun = null))
    return this.bundledRun
  }

  private async tryBundled(m: Manifest): Promise<void> {
    const to = m.dataVersion
    const inUse = (): boolean => this._active?.current.dataVersion === to
    this.d.log.info('data', 'putting in the newer places that came with the app', { from: this._active?.current.dataVersion ?? '', to })
    let error = 'the updater was busy with something else'
    try {
      if (!inUse()) await this.installBundled(m, () => undefined, false)
    } catch (e) {
      error = errText(e)
      const r = this.updater.lastResult
      const code = r?.kind === 'Failed' ? r.code : 'unknown'
      if (!this.bundledTold.has(code)) {
        this.bundledTold.add(code)
        this.d.onBundledFailed?.(code)
      }
    }
    if (inUse()) {
      this.bundledWaiting = null
      this.d.log.info('data', 'the newer places are in use', { to })
    } else {
      this.d.log.warn('data', 'the bundled update did not install', { error, to })
    }
  }

  private async installQuietly(run: () => Promise<void>): Promise<void> {
    this.quiet = true
    try {
      await run()
    } finally {
      this.quiet = false
    }
  }

  /**
   * Files an install left when the app was closed before its switch (data.md D-DATA-27, "stray files are removed by
   * cleanup"). Only in the browser build: the phone keeps its partial downloads to resume them, and its next install
   * cleans up after itself. Never while an install runs.
   */
  private async removeStrays(): Promise<void> {
    const a = this._active
    if (a === null || this.d.installer.kind !== 'web' || this.updater.state.kind !== 'Idle') return
    const versions = [a.current, a.previous].filter((v): v is ActiveVersion => v !== null)
    try {
      const r = await this.d.installer.cleanup({ dbNames: versions.map((v) => v.dbName), pointsFiles: versions.map((v) => v.pointsFile) })
      if (r.removed.length > 0) this.d.log.info('data', 'files of an unfinished install were removed', { removed: r.removed.length })
    } catch (e) {
      this.d.log.warn('data', 'the files of an unfinished install could not be removed', { error: errText(e) })
    }
  }

  /**
   * What the person saved is brought up to the active places at any start where `data.reconciled` differs from the active
   * data version (data.md 7, D-DATA-18): a version installed while the real user database could not be opened was
   * reconciled into a throw-away one, and a version put back by a rollback was never reconciled at all. The user database
   * is waited for as the updater waits for it, so start-up does not wait for this; one that is only in memory is left
   * alone, since nothing of it is kept.
   */
  private startReconcile(): void {
    this.reconciling = this.reconcileIfNeeded()
  }

  /** Resolves when the check at start (and the reconcile it may have made) is over; for the stores that read after it, and tests. */
  whenReconciled(): Promise<void> {
    return this.reconciling
  }

  private async reconcileIfNeeded(): Promise<void> {
    const places = this._places
    const a = this._active
    if (places === null || a === null) return
    try {
      const user = await this.gate.promise
      if (this._userInMemory) return
      if (!needsReconcile(await user.getSetting('data.reconciled'), a.current.dataVersion)) return
      this.d.log.info('data', 'reconciling the saved places with the active places', { dataVersion: a.current.dataVersion })
      const r = await reconcile(places, this.reconcileUser, { dataVersion: a.current.dataVersion, now: this.d.clock.now() })
      // Saved places that were relinked, orphaned or refreshed: what the stores hold of them is stale.
      if (r.relinked + r.orphaned + r.refreshed + r.resolved > 0) this._changes++
      this.d.onChange()
    } catch (e) {
      this.d.log.warn('data', 'the saved places could not be reconciled at start', { error: errText(e) })
    }
  }

  /** The first healthy start after a switch: the old version is dropped (11.4 invariant 4). */
  private async settle(): Promise<void> {
    const a = this._active
    if (a === null) return
    const s = settledAfterHealthyStart(a)
    if (s === null) return
    try {
      await this.d.installer.writeActive(s.next)
      this._active = s.next
      await this.d.installer.cleanup(s.keep)
    } catch (e) {
      this.d.log.warn('data', 'the previous places could not be cleaned up', { error: errText(e) })
    }
  }

  /** The version kept from before the last update, when it is there and passes the checks. */
  async bootOpenPrevious(): Promise<DataOpened> {
    if ((await this.updater.rollback()) === 'none') throw new BootFailure('open_failed', 'there is no earlier version to go back to')
    const active = await this.d.installer.readActive()
    if (active === null) throw new BootFailure('open_failed', 'no places are installed')
    try {
      await this.openChecked(active)
    } catch (e) {
      throw new BootFailure('open_failed', errText(e))
    }
    this.startReconcile()
    return this.opened()
  }

  /** Puts the bundled snapshot back (over a damaged active version if need be) and opens it. */
  async bootInstallBundled(onProgress: (p: number) => void): Promise<DataOpened> {
    const bundled = await this.readBundled()
    if (bundled === null) throw new BootFailure('bundle_missing', 'the bundled snapshot cannot be read')
    await this.installQuietly(() => this.installBundled(bundled, onProgress, true))
    const active = await this.d.installer.readActive()
    if (active === null) throw new BootFailure('open_failed', 'no places are installed')
    try {
      await this.openChecked(active)
    } catch (e) {
      throw new BootFailure('open_failed', errText(e))
    }
    return this.opened()
  }

  async resetPlaces(): Promise<void> {
    await this.bootInstallBundled(() => undefined)
  }

  async placeLatLon(id: string): Promise<{ lat: number; lon: number } | null> {
    const row = await this._places?.byId(id)
    return row ? { lat: row.lat5 / 1e5, lon: row.lon5 / 1e5 } : null
  }

  // ---- updates over the network -----------------------------------------------------------------------------

  check(o: { manual?: boolean } = {}): Promise<void> {
    return this.updater.check(o)
  }
  download(): Promise<void> {
    return this.updater.download()
  }
  cancel(): Promise<void> {
    return this.updater.cancel()
  }

  /** The network port changed: a metered connection stops an automatic download (the offer stays). */
  async networkChanged(s: { online: boolean; type: string }): Promise<void> {
    let metered = s.type === 'cellular'
    if (!metered && s.online) metered = (await this.d.installer.network().catch(() => ({ metered: false }))).metered
    await this.updater.networkChanged({ connected: s.online, metered })
  }

  /** When the last check for new places began (`data.lastCheckAt`), or null: for the once-a-day job. */
  async lastCheckAt(): Promise<number | null> {
    const u = await this.gate.promise
    const v = Number((await u.getSetting('data.lastCheckAt')) ?? '')
    return Number.isFinite(v) && v > 0 ? v : null
  }

  // ---- what is on the phone -----------------------------------------------------------------------------------

  /** The unzipped size of the active places (database and points file), or null when it is not known. */
  get sizeBytes(): number | null {
    const v = this._active?.current.dataVersion
    return v === undefined ? null : (this.sizes.get(v) ?? null)
  }

  private rememberSize(m: Manifest, persist: boolean): void {
    this.sizes.set(m.dataVersion, m.db.bytes + m.points.bytes)
    if (!persist || this._userInMemory) return
    void (async () => {
      const u = await this.gate.promise
      // only the versions that can be active are kept, so the setting stays small
      const keep = new Set([m.dataVersion, this._active?.current.dataVersion, this._active?.previous?.dataVersion])
      const out: Record<string, number> = {}
      for (const [v, n] of this.sizes) if (keep.has(v)) out[v] = n
      await u.setSetting(BYTES_KEY, JSON.stringify(out))
    })().catch((e) => this.d.log.warn('data', 'the size of the places could not be saved', { error: errText(e) }))
  }

  private async loadSizes(u: UserStore): Promise<void> {
    try {
      const v: unknown = JSON.parse((await u.getSetting(BYTES_KEY)) ?? '{}')
      if (typeof v !== 'object' || v === null) return
      for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
        if (typeof n === 'number' && n > 0 && !this.sizes.has(k)) this.sizes.set(k, n)
      }
      this.d.onChange()
    } catch {
      // a damaged setting: the size is simply not shown
    }
  }

  private async notify(v: ActiveVersion, before: readonly LayerRow[] | null): Promise<void> {
    try {
      const user = await this.gate.promise
      const gone = (await user.listOrphans({ includeDismissed: false })).filter((o) => o.sinceDataVersion === v.dataVersion).length
      const layers = this._places?.info.layers ?? []
      this.d.onUpdated?.({ dataVersion: v.dataVersion, dataDate: v.dataDate, places: v.places, gone, newLayers: before === null ? [] : newLayerKeys(before, layers) })
    } catch (e) {
      this.d.log.warn('data', 'the update notice could not be made', { error: errText(e) })
    }
  }

  // ---- places that left the map (data.md 7.3) -----------------------------------------------------------------

  private layerKey(idx: number): string {
    return this._places?.info.layers.find((l) => l.idx === idx)?.key ?? ''
  }

  /**
   * The saved places that left the map (not kept with "Keep"), then the relinks the app guessed and is not sure of
   * whose new place is still on the person's lists.
   */
  async gonePlaces(): Promise<GonePlace[]> {
    const user = await this.gate.promise
    const out: GonePlace[] = (await user.listOrphans({ includeDismissed: false })).map((o) => ({
      kind: 'gone',
      id: o.placeId,
      name: o.snapName,
      layer: o.snapLayer,
      lat5: o.snapLat5,
      lon5: o.snapLon5,
      reason: o.reason,
    }))
    const places = this._places
    const unsure = (await user.listLinks(500)).filter((l) => l.needsConfirm === 1)
    if (places === null || unsure.length === 0) return out
    const [visited, wanted] = await Promise.all([user.visitedIds(), user.wishlistIds()])
    const rows = new Map((await places.byIds(unsure.map((l) => l.newId))).map((r) => [r.id, r]))
    for (const l of unsure) {
      const r = rows.get(l.newId)
      if (r === undefined || !(visited.has(l.newId) || wanted.has(l.newId))) continue
      // A guess is made only between places of the same name (data.md 7.2), so the old name is the new one.
      out.push({ kind: 'unsure', id: l.oldId, newId: l.newId, name: r.name, newName: r.name, layer: this.layerKey(r.layer), lat5: r.lat5, lon5: r.lon5 })
    }
    return out
  }

  /** "Keep": hidden from the notice and from this list, never from the person's lists. */
  async keepGone(id: string): Promise<void> {
    await (await this.gate.promise).dismissOrphan(id)
    this.d.onChange()
  }

  /** "Yes, it is": the guess stands. */
  async confirmLink(oldId: string): Promise<void> {
    await (await this.gate.promise).confirmLink(oldId)
    this.d.onChange()
  }

  /** Places round a position for "Relink", nearest first. */
  async nearby(at: { lat5: number; lon5: number }): Promise<NearRow[]> {
    const places = this._places
    if (places === null) return []
    return (await places.within(at, RELINK_RADIUS_M, RELINK_LIMIT)).sort((a, b) => a.distM - b.distM || a.n - b.n)
  }

  /**
   * "Relink" (and "No, choose another", which names the place the app guessed as `from`): the person's lists move to
   * `newId`, recorded as a manual link from `oldId`. Refused when `newId` is not in the places.
   */
  async relinkGone(oldId: string, newId: string, from?: string): Promise<void> {
    const places = this._places
    const a = this._active
    if (places === null || a === null) throw new Error('the places are not open')
    const row = await places.byId(newId)
    if (row === null) throw new Error(`there is no place ${newId} to relink to`)
    const user = await this.gate.promise
    const snap = { placeId: newId, name: row.name, layer: this.layerKey(row.layer), lat5: row.lat5, lon5: row.lon5 }
    const now = this.d.clock.now()
    if (from !== undefined && from !== newId) await user.relink(from, newId, snap, 'manual', false, a.current.dataVersion, now)
    await user.relink(oldId, newId, snap, 'manual', false, a.current.dataVersion, now)
    this._changes++
    this.d.onChange()
  }
}
