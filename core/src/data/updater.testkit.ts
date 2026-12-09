// Test support for the update machine: a scriptable installer that records every call, settings in memory, and a
// harness that wires them to createUpdater with a FakeClock. Only test files import this.
import { FakeClock } from '../ports/fakes'
import { InstallError } from '../ports/installer'
import type { ActiveState, ActiveVersion, DataInstaller, Manifest, PromoteRequest, StageProgress, StageRequest } from '../ports/installer'
import { activeVersionFor, dbNameFor, parseManifest, pointsFileFor } from './manifest'
import type { ReconcilePlaces, ReconcileUser } from './reconcile'
import { createUpdater } from './updater'
import type { Updater, UpdaterState } from './updater'

export const MB = 1024 * 1024

export function manifestFor(o: { dataDate?: string; revision?: number; minAppVersion?: string; schemaVersion?: number; format?: number; hash?: string; db?: number; pts?: number } = {}): Manifest {
  const dataDate = o.dataDate ?? '2026-12-01'
  const revision = o.revision ?? 0
  const hash = (o.hash ?? 'f'.repeat(64))
  const text = JSON.stringify({
    format: o.format ?? 1,
    schemaVersion: o.schemaVersion ?? 1,
    pointsFormat: 1,
    foldVersion: 1,
    minAppVersion: o.minAppVersion ?? '0.1.0',
    dataVersion: `${dataDate}.${revision}.${hash.slice(0, 8)}`,
    dataDate,
    revision,
    contentHash: hash,
    builtWith: { node: '22.21.1', script: 1, sqlite: '3.50.4' },
    photoBase: 'https://example.invalid/',
    db: { file: 'p.db.gz', bytes: o.db ?? 40 * MB, sha256: 'a'.repeat(64), gzipBytes: 12 * MB, gzipSha256: 'b'.repeat(64), pageSize: 4096 },
    points: { file: 'p.pts.gz', bytes: o.pts ?? 2 * MB, sha256: 'c'.repeat(64), gzipBytes: 1 * MB, gzipSha256: 'd'.repeat(64), records: 3 },
    counts: { layers: 1, places: 3, placesWithPhotos: 0, photoRows: 0, tier1: 1, aliases: 0 },
    layers: [],
    dataLicences: [],
    repairs: {},
    warnings: {},
  })
  const r = parseManifest(text)
  if (!r.ok) throw new Error(r.detail)
  return r.manifest
}

export function activeFor(m: Manifest, source: 'asset' | 'network' = 'network'): ActiveState {
  return { format: 1, current: activeVersionFor(m, source, 1), previous: null, healthyStarts: 1 }
}

export class FakeInstaller implements DataInstaller {
  readonly kind = 'native' as const
  calls: string[] = []
  net = { connected: true, metered: false }
  free = Number.POSITIVE_INFINITY
  manifestReply: { status: number; text: string } | Error = { status: 200, text: '{}' }
  active: ActiveState | null = null
  stageError: Error | null = null
  promoteError: Error | null = null
  promoteForced: boolean[] = []
  /** Held until a test calls release(); lets a test act while staging is under way. */
  stageGate: Promise<void> | null = null
  progressToSend: StageProgress[] = []
  stageRequests: StageRequest[] = []
  cancelled: string[] = []
  cleanups: { dbNames: string[]; pointsFiles: string[] }[] = []
  private onCancel: (() => void) | null = null

  async network() {
    this.calls.push('network')
    return this.net
  }
  async freeSpace() {
    this.calls.push('freeSpace')
    return this.free
  }
  async fetchManifest(url: string) {
    this.calls.push(`fetchManifest ${url}`)
    if (this.manifestReply instanceof Error) throw this.manifestReply
    return this.manifestReply
  }
  async readActive() {
    return this.active
  }
  async stage(req: StageRequest, onProgress: (p: StageProgress) => void) {
    this.calls.push('stage')
    this.stageRequests.push(req)
    for (const p of this.progressToSend) onProgress({ ...p, requestId: req.requestId })
    if (this.stageGate) {
      await new Promise<void>((resolve, reject) => {
        this.onCancel = () => reject(new InstallError('cancelled', 'cancelled'))
        void this.stageGate!.then(resolve)
      })
    }
    if (this.stageError) throw this.stageError
  }
  async promote(v: PromoteRequest) {
    this.calls.push(`promote ${v.manifest.dataVersion}`)
    this.promoteForced.push(v.force === true)
    if (this.promoteError) throw this.promoteError
  }
  async writeActive(next: ActiveState) {
    this.calls.push(`writeActive ${next.current.dataVersion}`)
    this.active = next
  }
  async cleanup(keep: { dbNames: string[]; pointsFiles: string[] }) {
    this.calls.push('cleanup')
    this.cleanups.push(keep)
    return { removed: [] }
  }
  async cancel(requestId: string) {
    this.calls.push('cancel')
    this.cancelled.push(requestId)
    this.onCancel?.()
  }
  async readPoints(): Promise<ArrayBuffer> {
    return new ArrayBuffer(0)
  }
}

export class MemSettings {
  map = new Map<string, string>()
  async get(k: string) {
    return this.map.get(k) ?? null
  }
  async set(k: string, v: string) {
    this.map.set(k, v)
  }
}

export interface Harness {
  installer: FakeInstaller
  settings: MemSettings
  clock: FakeClock
  updater: Updater
  states: UpdaterState['kind'][]
  order: string[]
  changed: ActiveVersion[]
  /** Set to make a step fail. */
  fail: { reconcile: Error | null; openPlaces: Error | null; selfCheck: ((v: ActiveVersion) => string | null) | null; reopen: Error | null }
  reconciled: string[]
}

export function harness(o: { baseUrl?: string; appVersion?: string; installed?: Manifest | null; startAt?: number } = {}): Harness {
  const installer = new FakeInstaller()
  const settings = new MemSettings()
  const clock = new FakeClock({ nowMs: o.startAt ?? 10 * 24 * 3600 * 1000 })
  const order: string[] = []
  const reconciled: string[] = []
  const changed: ActiveVersion[] = []
  const fail: Harness['fail'] = { reconcile: null, openPlaces: null, selfCheck: null, reopen: null }
  if (o.installed) installer.active = activeFor(o.installed)
  const user: ReconcileUser = {
    async listTracked() {
      order.push('reconcile')
      if (fail.reconcile) throw fail.reconcile
      return []
    },
    async listOrphans() {
      return []
    },
    async refreshSnapshot() {},
    async relink() {},
    async upsertOrphan() {},
    async deleteOrphan() {},
    async setSetting(k, v) {
      if (k === 'data.reconciled') reconciled.push(v)
    },
  }
  const updater = createUpdater({
    installer,
    clock,
    settings,
    baseUrl: () => o.baseUrl ?? 'https://data.example.invalid/data/',
    appVersion: o.appVersion ?? '1.0.0',
    user,
    async openPlaces(): Promise<ReconcilePlaces & { close(): Promise<void> }> {
      order.push('openPlaces')
      if (fail.openPlaces) throw fail.openPlaces
      return {
        info: { layers: [] },
        async byIds() {
          return []
        },
        async aliases() {
          return new Map()
        },
        async within() {
          return []
        },
        async close() {
          order.push('closePlaces')
        },
      }
    },
    async reopen(a) {
      order.push(`reopen ${a.current.dataVersion}`)
      if (fail.reopen) throw fail.reopen
    },
    async selfCheck(v) {
      order.push(`selfCheck ${v.dataVersion}`)
      return fail.selfCheck ? fail.selfCheck(v) : null
    },
    async onDataChanged(v) {
      order.push(`dataChanged ${v.dataVersion}`)
      changed.push(v)
    },
  })
  const states: UpdaterState['kind'][] = []
  updater.subscribe((s) => states.push(s.kind))
  return { installer, settings, clock, updater, states, order, changed, fail, reconciled }
}

export { dbNameFor, pointsFileFor }
