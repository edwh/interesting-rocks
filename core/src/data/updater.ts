// The update state machine (data.md 11.4, D-DATA-25 and D-DATA-26): a pure machine over a DataInstaller, a clock,
// the settings and the stores, so every transition runs in a unit test with fakes. It also serves the first start
// (11.3): "install from the APK asset" is the same machine with the source asset.
//
// States: Idle, NoSource, Checking, UpToDate, Available, Incompatible, Staging, Reconciling, Switching, Cleaning,
// Failed. One install at a time. The installer never writes the user database; reconcile does, in small
// transactions that are safe to repeat. active.json is written only after reconcile.
import type { Cancel, Clock } from '../ports/clock'
import { InstallError } from '../ports/installer'
import type { ActiveState, ActiveVersion, DataInstaller, InstallErrorCode, Manifest, StageProgress } from '../ports/installer'
import { activeVersionFor, evaluateManifest, parseManifest } from './manifest'
import type { IncompatibleReason } from './manifest'
import { reconcile } from './reconcile'
import type { ReconcilePlaces, ReconcileUser } from './reconcile'

export const CHECK_GAP_MS = 24 * 3600 * 1000
/** The last result of a check or an install stays readable this long as the state, then the state is Idle. */
export const RESULT_SHOWN_MS = 5000
/** Waits after an automatic download fails: the first failure, the second, the third and later (11.5). */
export const FAILURE_WAITS_MS: readonly number[] = [3600 * 1000, 6 * 3600 * 1000, 24 * 3600 * 1000]
const STALE_MANIFEST_WAIT_MS = 24 * 3600 * 1000
const SPARE_BYTES = 16 * 1024 * 1024
export const ASSET_DIR = 'public/data/snapshot'

export type FailureCode = InstallErrorCode | 'check-failed' | 'reconcile' | 'self-check'

export type UpdaterState =
  | { kind: 'Idle' }
  | { kind: 'NoSource' }
  | { kind: 'Checking' }
  | { kind: 'UpToDate' }
  | { kind: 'Available'; manifest: Manifest; downloadBytes: number }
  | { kind: 'Incompatible'; reason: IncompatibleReason }
  | { kind: 'Staging'; manifest: Manifest; auto: boolean; progress: StageProgress | null }
  | { kind: 'Reconciling'; manifest: Manifest }
  | { kind: 'Switching'; manifest: Manifest }
  | { kind: 'Cleaning'; manifest: Manifest }
  | { kind: 'Failed'; code: FailureCode; detail: string; manifest?: Manifest; rolledBack?: boolean }

/** What the last check or install ended in; stays after the state returns to Idle. */
export type UpdateResult =
  | { kind: 'offline' }
  | { kind: 'NoSource' }
  | { kind: 'UpToDate' }
  | { kind: 'Incompatible'; reason: IncompatibleReason }
  | { kind: 'Failed'; code: FailureCode; detail: string }
  | { kind: 'updated'; dataVersion: string }

export interface FailureRecord {
  dataVersion: string
  count: number
  nextAutoAt: number
}

/** Settings the machine reads and writes: `data.autoDownload`, `data.lastCheckAt`, `data.failure` (data.md 6.3). */
export interface UpdaterSettings {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
}

export interface UpdaterDeps {
  installer: DataInstaller
  clock: Clock
  settings: UpdaterSettings
  /** The data address with its trailing slash, or '' for none. Read at each check so a changed override applies. */
  baseUrl(): string
  appVersion: string
  user: ReconcileUser
  /** The staged database, read-only, for reconcile; closed afterwards. */
  openPlaces(v: ActiveVersion): Promise<ReconcilePlaces & { close(): Promise<void> }>
  /** Points the app's stores at the data `active` names (closing the old ones). */
  reopen(active: ActiveState): Promise<void>
  /** The self-check of 11.6 for one version: null when it passes, else what is wrong. */
  selfCheck(v: ActiveVersion): Promise<string | null>
  /** The data changed: stores reload, the cluster worker rebuilds. */
  onDataChanged(v: ActiveVersion): Promise<void> | void
}

export interface Updater {
  readonly state: UpdaterState
  readonly lastResult: UpdateResult | null
  subscribe(fn: (s: UpdaterState) => void): () => void
  /** A check: automatic at cold start and after 24 hours, or manual ("Check now"). Resolves when it and any automatic download are done. */
  check(o?: { manual?: boolean }): Promise<void>
  /** The person pressed Download on an Available update. Resolves when the install ends. */
  download(): Promise<void>
  /**
   * First start, or the bundled data is newer: the same machine from the APK's asset folder. `force` puts the
   * bundled version back over an installed file of the same name (repairing a corrupt active database).
   */
  installFromAsset(manifest: Manifest, o?: { force?: boolean }): Promise<void>
  /** Cancel while staging or reconciling. */
  cancel(): Promise<void>
  /** The network changed: a metered one stops an automatic download. */
  networkChanged(n: { connected: boolean; metered: boolean }): Promise<void>
  /** Back to the previous data (11.6). 'none' when there is nothing to go back to. */
  rollback(): Promise<'rolled-back' | 'none'>
}

/** Parses data.failure; anything that is not the record counts as none. */
export function parseFailure(text: string | null): FailureRecord | null {
  if (!text) return null
  try {
    const v: unknown = JSON.parse(text)
    if (typeof v === 'object' && v !== null) {
      const o = v as Record<string, unknown>
      if (typeof o.dataVersion === 'string' && typeof o.count === 'number' && typeof o.nextAutoAt === 'number') {
        return { dataVersion: o.dataVersion, count: o.count, nextAutoAt: o.nextAutoAt }
      }
    }
  } catch {
    // corrupt: counts as none
  }
  return null
}

/** An automatic download may start unless a failure for this very version is still inside its wait. */
export function autoDownloadAllowed(f: FailureRecord | null, dataVersion: string, now: number): boolean {
  return f === null || f.dataVersion !== dataVersion || now >= f.nextAutoAt
}

/** Failures that count as an attempt and start a wait; offline, no-space and cancelled do not. */
function counts(code: FailureCode): boolean {
  return code === 'timeout' || code === 'io' || code === 'http' || code === 'size' || code === 'hash-gzip' || code === 'hash-raw' || code === 'db-invalid' || code === 'points-invalid'
}

/** Bytes to fetch over the network for a manifest (the two gzip files). */
export function downloadBytes(m: Manifest): number {
  return m.db.gzipBytes + m.points.gzipBytes
}

/** Free space needed: the four sizes plus 16 MB from the network, the unzipped sizes plus 16 MB from the APK (11.5). */
export function spaceNeeded(m: Manifest, source: 'network' | 'asset'): number {
  const unzipped = m.db.bytes + m.points.bytes
  return (source === 'asset' ? unzipped : unzipped + downloadBytes(m)) + SPARE_BYTES
}

export function createUpdater(deps: UpdaterDeps): Updater {
  const { installer, clock, settings } = deps
  let state: UpdaterState = { kind: 'Idle' }
  let lastResult: UpdateResult | null = null
  let busy = false
  let requestSeq = 0
  let activeRequest: string | null = null
  let cancelRequested: 'user' | 'metered' | null = null
  let resetTimer: Cancel | null = null
  const listeners = new Set<(s: UpdaterState) => void>()

  function set(next: UpdaterState): void {
    resetTimer?.()
    resetTimer = null
    state = next
    if (next.kind === 'UpToDate' || next.kind === 'Incompatible' || next.kind === 'Failed') {
      resetTimer = clock.after(RESULT_SHOWN_MS, () => {
        if (state === next) set({ kind: 'Idle' })
      })
    }
    for (const fn of [...listeners]) fn(next)
  }

  async function failureNow(): Promise<FailureRecord | null> {
    return parseFailure(await settings.get('data.failure'))
  }

  async function recordFailure(m: Manifest, code: FailureCode, detail: string): Promise<void> {
    if (!counts(code)) return
    const old = await failureNow()
    const count = old !== null && old.dataVersion === m.dataVersion ? old.count + 1 : 1
    const stale = code === 'http' && /^404\b/.test(detail)
    const wait = stale ? STALE_MANIFEST_WAIT_MS : FAILURE_WAITS_MS[Math.min(count, FAILURE_WAITS_MS.length) - 1]!
    const rec: FailureRecord = { dataVersion: m.dataVersion, count, nextAutoAt: clock.now() + wait }
    await settings.set('data.failure', JSON.stringify(rec))
  }

  function fail(code: FailureCode, detail: string, extra: { manifest?: Manifest; rolledBack?: boolean } = {}): void {
    lastResult = { kind: 'Failed', code, detail }
    set({ kind: 'Failed', code, detail, ...extra })
  }

  async function keepOnly(a: ActiveState | null): Promise<void> {
    const versions = [a?.current, a?.previous].filter((v): v is ActiveVersion => v != null)
    await installer.cleanup({ dbNames: versions.map((v) => v.dbName), pointsFiles: versions.map((v) => v.pointsFile) })
  }

  async function rollback(): Promise<'rolled-back' | 'none'> {
    const a = await installer.readActive()
    const prev = a?.previous ?? null
    if (a === null || prev === null) return 'none'
    if ((await deps.selfCheck(prev)) !== null) return 'none'
    const next: ActiveState = { format: 1, current: prev, previous: null, healthyStarts: 1 }
    await installer.writeActive(next)
    await deps.reopen(next)
    await deps.onDataChanged(prev)
    return 'rolled-back'
  }

  /** Staging, reconciling, switching and cleaning for one manifest. The caller holds `busy`. */
  async function install(manifest: Manifest, source: 'network' | 'asset', auto: boolean, force = false): Promise<void> {
    const sourceReq = source === 'asset' ? ({ kind: 'asset', dir: ASSET_DIR } as const) : ({ kind: 'network', baseUrl: deps.baseUrl() } as const)
    cancelRequested = null
    set({ kind: 'Staging', manifest, auto, progress: null })

    const need = spaceNeeded(manifest, source)
    const free = await installer.freeSpace()
    if (free < need) {
      fail('no-space', `${need} bytes are needed, ${free} are free`, { manifest })
      return
    }

    const requestId = `req-${++requestSeq}`
    activeRequest = requestId
    try {
      await installer.stage({ requestId, manifest, source: sourceReq }, (p) => {
        if (state.kind === 'Staging') set({ ...state, progress: p })
      })
    } catch (e) {
      const err = e instanceof InstallError ? e : new InstallError('io', e instanceof Error ? e.message : String(e))
      if (err.code === 'cancelled') {
        // partial files stay for a resume
        if (cancelRequested === 'metered') set({ kind: 'Available', manifest, downloadBytes: downloadBytes(manifest) })
        else set({ kind: 'Idle' })
        return
      }
      await recordFailure(manifest, err.code, err.detail)
      fail(err.code, err.detail, { manifest })
      return
    } finally {
      activeRequest = null
    }

    // Reconciling: promote, open the staged database read-only, reconcile, close it.
    const before = await installer.readActive()
    const next = activeVersionFor(manifest, source, clock.now())
    set({ kind: 'Reconciling', manifest })
    try {
      if (cancelRequested !== null) throw new InstallError('cancelled', 'cancelled before promote')
      await installer.promote(force ? { manifest, force: true } : { manifest })
      const places = await deps.openPlaces(next)
      try {
        await reconcile(places, deps.user, { dataVersion: manifest.dataVersion, now: clock.now() })
      } finally {
        await places.close()
      }
      if (cancelRequested !== null) throw new InstallError('cancelled', 'cancelled after reconcile')
    } catch (e) {
      await keepOnly(before).catch(() => undefined)
      if (e instanceof InstallError && e.code === 'cancelled') {
        set({ kind: 'Idle' })
        return
      }
      fail('reconcile', e instanceof Error ? e.message : String(e), { manifest })
      return
    }

    // Switching: the pointer swap, the stores reopened, the self-check; any failure goes back.
    set({ kind: 'Switching', manifest })
    // the version being put back over itself (a repair) leaves nothing to go back to
    const previous = before !== null && before.current.dataVersion !== next.dataVersion ? before.current : null
    const switched: ActiveState = { format: 1, current: next, previous, healthyStarts: 0 }
    let problem: string | null
    try {
      await installer.writeActive(switched)
      await deps.reopen(switched)
      problem = await deps.selfCheck(next)
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e)
    }
    if (problem !== null) {
      let rolled: 'rolled-back' | 'none' = 'none'
      try {
        rolled = await rollback()
      } catch {
        rolled = 'none'
      }
      await recordFailure(manifest, 'db-invalid', problem)
      fail('self-check', problem, { manifest, rolledBack: rolled === 'rolled-back' })
      return
    }
    await deps.onDataChanged(next)

    set({ kind: 'Cleaning', manifest })
    await keepOnly(switched)
    await settings.set('data.failure', '')
    lastResult = { kind: 'updated', dataVersion: manifest.dataVersion }
    set({ kind: 'Idle' })
  }

  async function guarded(run: () => Promise<void>): Promise<void> {
    if (busy) return
    busy = true
    try {
      await run()
    } catch (e) {
      fail('io', e instanceof Error ? e.message : String(e))
    } finally {
      busy = false
    }
  }

  return {
    get state() {
      return state
    },
    get lastResult() {
      return lastResult
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },

    check(o = {}) {
      return guarded(async () => {
        const manual = o.manual === true
        if (deps.baseUrl() === '') {
          lastResult = { kind: 'NoSource' }
          set({ kind: 'NoSource' })
          return
        }
        const net = await installer.network()
        const now = clock.now()
        const last = Number((await settings.get('data.lastCheckAt')) ?? 0) || 0
        if (!net.connected || (!manual && now - last < CHECK_GAP_MS)) {
          if (manual && !net.connected) lastResult = { kind: 'offline' }
          set({ kind: 'Idle' })
          return
        }
        set({ kind: 'Checking' })
        await settings.set('data.lastCheckAt', String(now))
        let text: string
        try {
          const r = await installer.fetchManifest(deps.baseUrl() + 'manifest.json')
          if (r.status !== 200) {
            fail('check-failed', `the server answered ${r.status}`)
            return
          }
          text = r.text
        } catch (e) {
          fail('check-failed', e instanceof Error ? e.message : String(e))
          return
        }
        const parsed = parseManifest(text)
        if (!parsed.ok) {
          fail('check-failed', `${parsed.reason}: ${parsed.detail}`)
          return
        }
        const manifest = parsed.manifest
        const installed = (await installer.readActive())?.current ?? null
        const verdict = evaluateManifest(manifest, { appVersion: deps.appVersion, installed })
        if (verdict.kind === 'incompatible') {
          lastResult = { kind: 'Incompatible', reason: verdict.reason }
          set({ kind: 'Incompatible', reason: verdict.reason })
          return
        }
        if (verdict.kind === 'not-newer') {
          lastResult = { kind: 'UpToDate' }
          set({ kind: 'UpToDate' })
          return
        }
        set({ kind: 'Available', manifest, downloadBytes: downloadBytes(manifest) })
        const auto =
          (await settings.get('data.autoDownload')) !== 'ask' && !net.metered && autoDownloadAllowed(await failureNow(), manifest.dataVersion, now)
        if (auto) await install(manifest, 'network', true)
      })
    },

    download() {
      return guarded(async () => {
        if (state.kind !== 'Available') return
        await install(state.manifest, 'network', false)
      })
    },

    installFromAsset(manifest, o = {}) {
      return guarded(() => install(manifest, 'asset', false, o.force === true))
    },

    async cancel() {
      if (state.kind !== 'Staging' && state.kind !== 'Reconciling') return
      cancelRequested = 'user'
      if (activeRequest !== null) await installer.cancel(activeRequest)
    },

    async networkChanged(n) {
      if (state.kind === 'Staging' && state.auto && n.metered && activeRequest !== null) {
        cancelRequested = 'metered'
        await installer.cancel(activeRequest)
      }
    },

    rollback,
  }
}
