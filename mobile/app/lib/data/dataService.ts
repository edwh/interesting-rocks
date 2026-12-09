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
import type { ActiveState, ActiveVersion, AppLog, Clock, DataInstaller, Manifest, PlacesStore, StageProgress, StorageFactory, UserStore } from '@rocks/core/ports'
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
    this.updater = createUpdater({
      installer: d.installer,
      clock: d.clock,
      settings: { get: async (k) => (await wait()).getSetting(k), set: async (k, v) => (await wait()).setSetting(k, v) },
      baseUrl: () => slash(d.dataUrl()),
      appVersion: d.appVersion,
      user,
      openPlaces: async (v) => {
        await this.freeName(v)
        return d.storage.openPlaces(activeOf(v))
      },
      reopen: (a) => this.reopen(a),
      selfCheck: (v) => this.selfCheck(v),
      onDataChanged: (v) => {
        this._changes++
        d.log.info('data', 'the places changed', { dataVersion: v.dataVersion })
        d.onChange()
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
    this._places = next
    this._active = a
    this._needsNewerApp = compareAppVersion(next.meta.min_app_version ?? '0', this.d.appVersion) > 0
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
        await this.installBundled(bundled, onProgress, false)
      } else {
        // a newer bundle than what is installed: the person keeps using what they have while it installs as an update
        void this.installBundled(bundled, () => undefined, false).catch((e) => this.d.log.warn('data', 'the bundled update did not install', { error: errText(e) }))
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
    this.startReconcile()
    return this.opened()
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
    await this.installBundled(bundled, onProgress, true)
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
}
