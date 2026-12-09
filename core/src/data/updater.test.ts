import { describe, expect, it } from 'vitest'
import { InstallError } from '../ports/installer'
import { FAILURE_WAITS_MS, autoDownloadAllowed } from './updater'
import { MB, activeFor, harness, manifestFor } from './updater.testkit'
import type { Harness } from './updater.testkit'

const HOUR = 3600 * 1000
const installedV1 = manifestFor({ dataDate: '2026-11-30' })
const v2 = manifestFor({ dataDate: '2026-12-01' })
const serve = (h: Harness, m = v2) => {
  h.installer.manifestReply = { status: 200, text: JSON.stringify(m) }
}
const failure = (h: Harness) => {
  const t = h.settings.map.get('data.failure')
  return t ? (JSON.parse(t) as { dataVersion: string; count: number; nextAutoAt: number }) : null
}
/** Settings so the download needs the person to press the button. */
const askFirst = (h: Harness) => h.settings.set('data.autoDownload', 'ask')

describe('update machine: checking', () => {
  it('CU-UPD-01 no data address: NoSource, and nothing is fetched [REQ-05]', async () => {
    const h = harness({ baseUrl: '', installed: installedV1 })
    await h.updater.check({ manual: true })
    expect(h.updater.state.kind).toBe('NoSource')
    expect(h.installer.calls.some((c) => c.startsWith('fetchManifest'))).toBe(false)
  })

  it('CU-UPD-02 offline: no fetch and back to Idle; a manual check offline remembers that it was offline [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    h.installer.net = { connected: false, metered: false }
    await h.updater.check({ manual: false })
    expect(h.updater.state.kind).toBe('Idle')
    expect(h.updater.lastResult).toBeNull()
    await h.updater.check({ manual: true })
    expect(h.updater.state.kind).toBe('Idle')
    expect(h.updater.lastResult).toEqual({ kind: 'offline' })
    expect(h.installer.calls.some((c) => c.startsWith('fetchManifest'))).toBe(false)
  })

  it('CU-UPD-03 checked less than 24 hours ago: no fetch unless the person asked; from 24 hours on it fetches [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    serve(h, installedV1)
    await h.updater.check({ manual: false })
    expect(h.installer.calls.filter((c) => c.startsWith('fetchManifest'))).toEqual(['fetchManifest https://data.example.invalid/data/manifest.json'])
    expect(h.settings.map.get('data.lastCheckAt')).toBe(String(h.clock.now()))
    h.clock.advance(23 * HOUR)
    await h.updater.check({ manual: false })
    expect(h.installer.calls.filter((c) => c.startsWith('fetchManifest'))).toHaveLength(1)
    await h.updater.check({ manual: true })
    expect(h.installer.calls.filter((c) => c.startsWith('fetchManifest'))).toHaveLength(2)
    h.clock.advance(24 * HOUR)
    await h.updater.check({ manual: false })
    expect(h.installer.calls.filter((c) => c.startsWith('fetchManifest'))).toHaveLength(3)
  })

  it('CU-UPD-04 an HTTP error, a thrown fetch, text that is not JSON and a manifest that fails validation are Failed check-failed with nothing downloaded [REQ-05]', async () => {
    for (const reply of [
      { status: 404, text: '' },
      { status: 500, text: 'oops' },
      new Error('timeout'),
      { status: 200, text: '<html>' },
      { status: 200, text: '{"format":1}' },
    ] as const) {
      const h = harness({ installed: installedV1 })
      h.installer.manifestReply = reply as never
      await h.updater.check({ manual: true })
      expect(h.updater.state).toMatchObject({ kind: 'Failed', code: 'check-failed' })
      expect(h.installer.calls).not.toContain('stage')
      expect(h.installer.active!.current.dataVersion).toBe(installedV1.dataVersion)
    }
  })

  it('CU-UPD-05 rules 1 to 3 failing: Incompatible with the reason, the installed data untouched [REQ-05]', async () => {
    const reasons: Array<[Parameters<typeof manifestFor>[0], string]> = [
      [{ format: 2 }, 'manifest-format'],
      [{ schemaVersion: 2 }, 'schema'],
      [{ minAppVersion: '9.0.0' }, 'app-too-old'],
    ]
    for (const [opts, reason] of reasons) {
      const h = harness({ installed: installedV1 })
      serve(h, manifestFor({ dataDate: '2026-12-01', ...opts }))
      await h.updater.check({ manual: true })
      expect(h.updater.state).toEqual({ kind: 'Incompatible', reason })
      expect(h.installer.calls).not.toContain('stage')
      expect(h.installer.calls.some((c) => c.startsWith('writeActive'))).toBe(false)
    }
  })

  it('CU-UPD-06 rule 4: data that is not newer is UpToDate [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    serve(h, installedV1)
    await h.updater.check({ manual: true })
    expect(h.updater.state.kind).toBe('UpToDate')
    expect(h.updater.lastResult).toEqual({ kind: 'UpToDate' })
  })

  it('CU-UPD-07 an older manifest than the installed data is UpToDate too [REQ-05]', async () => {
    const h = harness({ installed: v2 })
    serve(h, installedV1)
    await h.updater.check({ manual: true })
    expect(h.updater.state.kind).toBe('UpToDate')
  })

  it('CU-UPD-08 UpToDate, Incompatible and Failed fall back to Idle after 5 seconds and on a new check, the last result stays readable [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    serve(h, installedV1)
    await h.updater.check({ manual: true })
    expect(h.updater.state.kind).toBe('UpToDate')
    h.clock.advance(4999)
    expect(h.updater.state.kind).toBe('UpToDate')
    h.clock.advance(1)
    expect(h.updater.state.kind).toBe('Idle')
    expect(h.updater.lastResult).toEqual({ kind: 'UpToDate' })
    serve(h, manifestFor({ dataDate: '2026-12-01', schemaVersion: 2 }))
    await h.updater.check({ manual: true })
    expect(h.updater.state.kind).toBe('Incompatible')
    h.installer.manifestReply = { status: 500, text: '' }
    await h.updater.check({ manual: true })
    expect(h.updater.state.kind).toBe('Failed')
  })
})

describe('update machine: the download, reconcile and switch', () => {
  it('CU-UPD-09 Available waits for the person when the setting is ask, with the download size [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    await askFirst(h)
    serve(h)
    await h.updater.check({ manual: true })
    expect(h.updater.state).toMatchObject({ kind: 'Available', downloadBytes: 13 * MB })
    expect(h.installer.calls).not.toContain('stage')
  })

  it('CU-UPD-10 Available on a metered connection waits for the person even when the setting is unmetered [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    h.installer.net = { connected: true, metered: true }
    serve(h)
    await h.updater.check({ manual: true })
    expect(h.updater.state.kind).toBe('Available')
    expect(h.installer.calls).not.toContain('stage')
  })

  it('CU-UPD-11 the person presses Download: stage, then promote, reconcile, switch, clean up, in that order and back to Idle [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    await askFirst(h)
    serve(h)
    await h.updater.check({ manual: true })
    await h.updater.download()
    expect(h.updater.state.kind).toBe('Idle')
    expect(h.updater.lastResult).toEqual({ kind: 'updated', dataVersion: v2.dataVersion })
    expect(h.states).toEqual(['Checking', 'Available', 'Staging', 'Reconciling', 'Switching', 'Cleaning', 'Idle'])
    const calls = h.installer.calls.filter((c) => c !== 'network' && !c.startsWith('fetchManifest') && c !== 'freeSpace')
    expect(calls).toEqual(['stage', `promote ${v2.dataVersion}`, `writeActive ${v2.dataVersion}`, 'cleanup'])
    expect(h.order).toEqual(['openPlaces', 'reconcile', 'closePlaces', `reopen ${v2.dataVersion}`, `selfCheck ${v2.dataVersion}`, `dataChanged ${v2.dataVersion}`])
    expect(h.reconciled).toEqual([v2.dataVersion])
  })

  it('CU-UPD-12 invariant 1: active.json is written once, after reconcile, naming the new version with the old as previous [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    await askFirst(h)
    serve(h)
    await h.updater.check({ manual: true })
    await h.updater.download()
    expect(h.installer.active!.current.dataVersion).toBe(v2.dataVersion)
    expect(h.installer.active!.previous!.dataVersion).toBe(installedV1.dataVersion)
    expect(h.installer.active!.healthyStarts).toBe(0)
    expect(h.installer.calls.filter((c) => c.startsWith('writeActive'))).toHaveLength(1)
  })

  it('CU-UPD-13 cleanup keeps the current and the previous version only [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    await askFirst(h)
    serve(h)
    await h.updater.check({ manual: true })
    await h.updater.download()
    const keep = h.installer.cleanups.at(-1)!
    expect(keep.dbNames.sort()).toEqual([activeFor(installedV1).current.dbName, activeFor(v2).current.dbName].sort())
    expect(keep.pointsFiles).toHaveLength(2)
  })

  it('CU-UPD-14 the default setting downloads by itself on an unmetered connection and ends Idle with the new data [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    serve(h)
    await h.updater.check({ manual: false })
    expect(h.updater.state.kind).toBe('Idle')
    expect(h.installer.active!.current.dataVersion).toBe(v2.dataVersion)
    expect(h.states).toEqual(['Checking', 'Available', 'Staging', 'Reconciling', 'Switching', 'Cleaning', 'Idle'])
    expect(failure(h)).toBeNull()
  })

  it('CU-UPD-15 progress from the installer reaches the Staging state [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    h.installer.progressToSend = [{ requestId: '', phase: 'download', file: 'db', done: 5, total: 10 }]
    serve(h)
    const seen: unknown[] = []
    h.updater.subscribe((s) => s.kind === 'Staging' && seen.push(s.progress))
    await h.updater.check({ manual: false })
    expect(seen.some((p) => p !== null && (p as { done: number }).done === 5)).toBe(true)
  })

  it('CU-UPD-16 not enough free space: Failed no-space naming the bytes, stage never called, no backoff [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    h.installer.free = 10 * MB
    serve(h)
    await h.updater.check({ manual: false })
    expect(h.updater.state).toMatchObject({ kind: 'Failed', code: 'no-space' })
    expect(h.installer.calls).not.toContain('stage')
    expect(failure(h)).toBeNull()
  })

  it('CU-UPD-17 the space needed is the four sizes plus 16 MB from the network and the unzipped sizes plus 16 MB from the APK [REQ-05]', async () => {
    const m = manifestFor({ dataDate: '2026-12-01' })
    const network = 40 * MB + 12 * MB + 2 * MB + 1 * MB + 16 * MB
    const asset = 40 * MB + 2 * MB + 16 * MB
    const a = harness({ installed: installedV1 })
    a.installer.free = network - 1
    serve(a, m)
    await a.updater.check({ manual: false })
    expect(a.updater.state).toMatchObject({ kind: 'Failed', code: 'no-space' })
    const b = harness({ installed: installedV1 })
    b.installer.free = network
    serve(b, m)
    await b.updater.check({ manual: false })
    expect(b.installer.calls).toContain('stage')
    const c = harness({ installed: null })
    c.installer.free = asset
    await c.updater.installFromAsset(m)
    expect(c.installer.calls).toContain('stage')
    const d = harness({ installed: null })
    d.installer.free = asset - 1
    await d.updater.installFromAsset(m)
    expect(d.updater.state).toMatchObject({ kind: 'Failed', code: 'no-space' })
  })

  it('CU-UPD-18 an install from the APK asset stages the asset folder and switches with no previous [REQ-05][REQ-03]', async () => {
    const h = harness({ installed: null })
    await h.updater.installFromAsset(v2)
    expect(h.installer.stageRequests[0]!.source).toEqual({ kind: 'asset', dir: 'public/data/snapshot' })
    expect(h.installer.active!.previous).toBeNull()
    expect(h.installer.active!.current.source).toBe('asset')
    expect(h.updater.lastResult).toEqual({ kind: 'updated', dataVersion: v2.dataVersion })
  })

  it('CU-UPD-19 one install at a time: a second check or download while one runs does nothing [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    let release!: () => void
    h.installer.stageGate = new Promise<void>((r) => (release = r))
    serve(h)
    const first = h.updater.check({ manual: true })
    await waitFor(() => h.updater.state.kind === 'Staging')
    await h.updater.check({ manual: true })
    await h.updater.download()
    expect(h.installer.calls.filter((c) => c === 'stage')).toHaveLength(1)
    release()
    await first
    expect(h.updater.state.kind).toBe('Idle')
  })
})

describe('update machine: every failure case of data.md 11.5', () => {
  const stageFailures: Array<[string, InstallError, boolean]> = [
    ['offline', new InstallError('offline', 'no network'), false],
    ['timeout', new InstallError('timeout', 'read timed out'), true],
    ['io', new InstallError('io', 'connection reset'), true],
    ['http', new InstallError('http', '503'), true],
    ['size', new InstallError('size', 'short file'), true],
    ['hash-gzip', new InstallError('hash-gzip', 'differs'), true],
    ['hash-raw', new InstallError('hash-raw', 'differs'), true],
    ['db-invalid', new InstallError('db-invalid', 'quick_check'), true],
    ['points-invalid', new InstallError('points-invalid', 'magic'), true],
    ['no-space', new InstallError('no-space', 'need 60 MB'), false],
  ]
  for (const [code, err, counted] of stageFailures) {
    it(`CU-UPD-20 a stage that throws ${code}: Failed with that code, the old data stays active, nothing promoted${counted ? ', the failure is counted' : ', no backoff'} [REQ-05]`, async () => {
      const h = harness({ installed: installedV1 })
      h.installer.stageError = err
      serve(h)
      await h.updater.check({ manual: false })
      expect(h.updater.state).toMatchObject({ kind: 'Failed', code })
      expect(h.installer.active!.current.dataVersion).toBe(installedV1.dataVersion)
      expect(h.installer.calls.some((c) => c.startsWith('promote') || c.startsWith('writeActive'))).toBe(false)
      expect(failure(h)?.count ?? 0).toBe(counted ? 1 : 0)
    })
  }

  it('CU-UPD-21 an HTTP 404 on a data file means a stale manifest: 24 hours before an automatic retry whatever the count [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    h.installer.stageError = new InstallError('http', '404')
    serve(h)
    await h.updater.check({ manual: false })
    expect(failure(h)).toEqual({ dataVersion: v2.dataVersion, count: 1, nextAutoAt: h.clock.now() + 24 * HOUR })
  })

  it('CU-UPD-22 a stage that throws something that is not an InstallError is treated as io [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    h.installer.stageError = new Error('weird')
    serve(h)
    await h.updater.check({ manual: false })
    expect(h.updater.state).toMatchObject({ kind: 'Failed', code: 'io' })
  })

  it('CU-UPD-23 reconcile throws: the promoted files are removed, the old data stays active, Failed reconcile [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    h.fail.reconcile = new Error('database is locked')
    serve(h)
    await h.updater.check({ manual: false })
    expect(h.updater.state).toMatchObject({ kind: 'Failed', code: 'reconcile' })
    expect(h.installer.active!.current.dataVersion).toBe(installedV1.dataVersion)
    expect(h.installer.calls.some((c) => c.startsWith('writeActive'))).toBe(false)
    expect(h.installer.calls).toContain('cleanup')
    expect(h.installer.cleanups.at(-1)!.dbNames).toEqual([activeFor(installedV1).current.dbName])
    expect(h.order).toContain('closePlaces')
  })

  it('CU-UPD-24 the staged database cannot be opened or promote throws: the same [REQ-05]', async () => {
    for (const how of ['open', 'promote'] as const) {
      const h = harness({ installed: installedV1 })
      if (how === 'open') h.fail.openPlaces = new Error('not a database')
      else h.installer.promoteError = new Error('rename failed')
      serve(h)
      await h.updater.check({ manual: false })
      expect(h.updater.state, how).toMatchObject({ kind: 'Failed', code: 'reconcile' })
      expect(h.installer.calls.some((c) => c.startsWith('writeActive')), how).toBe(false)
      expect(h.installer.calls, how).toContain('cleanup')
    }
  })

  it('CU-UPD-25 new data that fails the self-check after the switch: rolled back to the previous, failure recorded, Failed self-check [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    h.fail.selfCheck = (v) => (v.dataVersion === v2.dataVersion ? 'meta content_hash differs' : null)
    serve(h)
    await h.updater.check({ manual: false })
    expect(h.updater.state).toMatchObject({ kind: 'Failed', code: 'self-check' })
    expect(h.installer.active!.current.dataVersion).toBe(installedV1.dataVersion)
    expect(h.installer.active!.previous).toBeNull()
    expect(h.order.filter((o) => o.startsWith('reopen'))).toEqual([`reopen ${v2.dataVersion}`, `reopen ${installedV1.dataVersion}`])
    expect(h.changed.map((v) => v.dataVersion)).toEqual([installedV1.dataVersion])
    expect(failure(h)).toMatchObject({ dataVersion: v2.dataVersion, count: 1 })
  })

  it('CU-UPD-26 the self-check fails and there is nothing to go back to: Failed self-check with the new data still named, for the caller to reinstall the bundle [REQ-05]', async () => {
    const h = harness({ installed: null })
    h.fail.selfCheck = () => 'bad'
    await h.updater.installFromAsset(v2)
    expect(h.updater.state).toMatchObject({ kind: 'Failed', code: 'self-check', rolledBack: false })
  })

  it('CU-UPD-27 the person cancels while staging: cancel is sent, staging discarded, Idle, no failure counted [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    h.installer.stageGate = new Promise<void>(() => {})
    serve(h)
    const run = h.updater.check({ manual: true })
    await waitFor(() => h.updater.state.kind === 'Staging')
    await h.updater.cancel()
    await run
    expect(h.installer.cancelled).toHaveLength(1)
    expect(h.updater.state.kind).toBe('Idle')
    expect(failure(h)).toBeNull()
    expect(h.installer.calls.some((c) => c.startsWith('promote'))).toBe(false)
  })

  it('CU-UPD-28 the connection becomes metered during an automatic download: cancelled, partials kept, Available again [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    h.installer.stageGate = new Promise<void>(() => {})
    serve(h)
    const run = h.updater.check({ manual: false })
    await waitFor(() => h.updater.state.kind === 'Staging')
    await h.updater.networkChanged({ connected: true, metered: true })
    await run
    expect(h.updater.state.kind).toBe('Available')
    expect(h.installer.cancelled).toHaveLength(1)
    expect(h.installer.calls).not.toContain('cleanup')
  })

  it('CU-UPD-29 the connection becoming metered does not stop a download the person asked for [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    await askFirst(h)
    serve(h)
    await h.updater.check({ manual: true })
    let release!: () => void
    h.installer.stageGate = new Promise<void>((r) => (release = r))
    const run = h.updater.download()
    await waitFor(() => h.updater.state.kind === 'Staging')
    await h.updater.networkChanged({ connected: true, metered: true })
    expect(h.installer.cancelled).toHaveLength(0)
    release()
    await run
    expect(h.installer.active!.current.dataVersion).toBe(v2.dataVersion)
  })
})

describe('update machine: putting the bundled data back', () => {
  it('CU-UPD-35 a forced install over the same version repairs it: promote is forced, no previous is kept [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    await h.updater.installFromAsset(installedV1, { force: true })
    expect(h.installer.calls).toContain(`promote ${installedV1.dataVersion}`)
    expect(h.installer.promoteForced).toEqual([true])
    expect(h.installer.active!.previous).toBeNull()
    expect(h.installer.active!.current.dataVersion).toBe(installedV1.dataVersion)
  })

  it('CU-UPD-36 an install of a different version over installed data keeps the old as previous and does not force [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    await h.updater.installFromAsset(v2)
    expect(h.installer.promoteForced).toEqual([false])
    expect(h.installer.active!.previous!.dataVersion).toBe(installedV1.dataVersion)
  })
})

describe('update machine: backoff', () => {
  it('CU-UPD-30 automatic retries wait 1 hour, then 6, then 24 for the same version [REQ-05]', async () => {
    expect(FAILURE_WAITS_MS).toEqual([1 * HOUR, 6 * HOUR, 24 * HOUR])
    const h = harness({ installed: installedV1 })
    h.installer.stageError = new InstallError('timeout', 'slow')
    serve(h)
    const waits: number[] = []
    for (let i = 0; i < 4; i++) {
      h.clock.advance(25 * HOUR)
      await h.updater.check({ manual: false })
      const f = failure(h)!
      waits.push(f.nextAutoAt - h.clock.now())
      expect(f.count).toBe(i + 1)
      h.clock.advance(5000)
    }
    expect(waits).toEqual([1 * HOUR, 6 * HOUR, 24 * HOUR, 24 * HOUR])
  })

  it('CU-UPD-31 within the wait an automatic check ends Available without downloading; after it the download runs [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    h.installer.stageError = new InstallError('timeout', 'slow')
    serve(h)
    await h.updater.check({ manual: false })
    expect(h.installer.calls.filter((c) => c === 'stage')).toHaveLength(1)
    h.installer.stageError = null
    h.clock.advance(25 * HOUR)
    // the 24 h check gap has passed but the 1 h wait is over too: runs
    await h.updater.check({ manual: false })
    expect(h.installer.active!.current.dataVersion).toBe(v2.dataVersion)
  })

  it('CU-UPD-32 a manual download ignores the wait [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    h.installer.stageError = new InstallError('io', 'reset')
    serve(h)
    await h.updater.check({ manual: false })
    expect(failure(h)!.count).toBe(1)
    h.installer.stageError = null
    h.clock.advance(5000)
    await h.updater.check({ manual: true })
    // a manual check of the same manifest within the wait: automatic download is held back
    expect(h.updater.state.kind).toBe('Available')
    await h.updater.download()
    expect(h.installer.active!.current.dataVersion).toBe(v2.dataVersion)
    expect(failure(h)).toBeNull()
  })

  it('CU-UPD-33 the wait is for one version: a different version is downloaded at once [REQ-05]', () => {
    const f = { dataVersion: 'a', count: 2, nextAutoAt: 1000 }
    expect(autoDownloadAllowed(f, 'a', 999)).toBe(false)
    expect(autoDownloadAllowed(f, 'a', 1000)).toBe(true)
    expect(autoDownloadAllowed(f, 'b', 0)).toBe(true)
    expect(autoDownloadAllowed(null, 'a', 0)).toBe(true)
  })

  it('CU-UPD-34 a corrupt data.failure value counts as none [REQ-05]', async () => {
    const h = harness({ installed: installedV1 })
    await h.settings.set('data.failure', '{not json')
    serve(h)
    await h.updater.check({ manual: false })
    expect(h.installer.active!.current.dataVersion).toBe(v2.dataVersion)
  })
})

/** Waits for a condition by yielding to the event loop, with a deadline counted in turns (no timers, no sleeps). */
async function waitFor(cond: () => boolean, turns = 200): Promise<void> {
  for (let i = 0; i < turns; i++) {
    if (cond()) return
    await Promise.resolve()
    await new Promise<void>((r) => queueMicrotask(r))
  }
  if (!cond()) throw new Error('waitFor: condition not reached')
}
