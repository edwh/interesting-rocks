import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Pinia } from 'pinia'
import type { App } from 'vue'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
import { fmtDate, fmtNumber } from '@rocks/core/format'
import { t as t2 } from '@rocks/core/text'
import { FakeClock } from '@rocks/core/ports'
import { fmtMegabytes } from '~/components/data/updateWords'
import { createFakeAccountAccess } from '~/lib/account/fake'
import { testConfig } from '~/lib/adapters/fakes'
import { FakePrefs } from '~/lib/adapters/prefs/fake'
import { useMarksStore } from './marks'
import { useSettingsStore } from './settings'
import { useUiStore } from './ui'
import { createBrowserStorage } from '~/lib/adapters/storage/browser'
import { FakeIdbFactory } from '~/lib/adapters/storage/testing/fakeIdb'
import { buildFixture } from '~/lib/adapters/storage/testing/fixtures'
import { loadSqliteForTests } from '~/lib/adapters/storage/testing/loadSqlite'
import { makeTestApp } from '~/lib/storeTestkit'
import { NEW_LAYERS_PREF } from '~/lib/data/newLayers'
import { useDataStore } from './data'

const fx = buildFixture('v1')

function app(o: { prefs?: FakePrefs } = {}) {
  const clock = new FakeClock({ nowMs: 1000 })
  const files: Record<string, Uint8Array | string> = {
    'http://localhost:3000/data/snapshot/manifest.json': fx.manifestText,
    [`http://localhost:3000/data/snapshot/${fx.manifest.db.file}`]: fx.dbGz,
    [`http://localhost:3000/data/snapshot/${fx.manifest.points.file}`]: fx.pointsGz,
  }
  const fetchFile = async (url: string) => {
    const f = files[url]
    if (f === undefined) return { status: 404, ok: false, arrayBuffer: async () => new ArrayBuffer(0), text: async () => '' }
    const bytes = typeof f === 'string' ? new TextEncoder().encode(f) : f.slice()
    return { status: 200, ok: true, arrayBuffer: async () => bytes.buffer as ArrayBuffer, text: async () => new TextDecoder().decode(bytes) }
  }
  // the page's own fetch is what the store reads the bundled manifest with
  ;(globalThis as { fetch: unknown }).fetch = fetchFile
  const storage = createBrowserStorage({
    clock,
    sqlite3: loadSqliteForTests,
    idb: new FakeIdbFactory(),
    fetch: fetchFile,
    baseUri: () => 'http://localhost:3000/',
    online: () => true,
  })
  return makeTestApp({ storage, installer: storage.installer, points: storage.points, clock, ...o })
}

const DATA = 'https://data.test/data/'
const fx2 = buildFixture('v2')
const roles = (v: 'v1' | 'v2'): Record<string, { id: string; name: string }> =>
  JSON.parse(readFileSync(path.resolve(process.cwd(), `../core/fixtures/places/${v}/roles.json`), 'utf8'))
const R1 = roles('v1')
const R2 = roles('v2')

/** An app whose data address serves fixture v2 (or nothing), on a clock fifty days after the epoch. */
function updApp(o: { remote?: boolean; prefs?: FakePrefs } = {}) {
  const clock = new FakeClock({ nowMs: 50 * 24 * 3600 * 1000 })
  const net: string[] = []
  const files: Record<string, Uint8Array | string> = {
    'http://localhost:3000/data/snapshot/manifest.json': fx.manifestText,
    [`http://localhost:3000/data/snapshot/${fx.manifest.db.file}`]: fx.dbGz,
    [`http://localhost:3000/data/snapshot/${fx.manifest.points.file}`]: fx.pointsGz,
  }
  if (o.remote !== false) {
    files[`${DATA}manifest.json`] = fx2.manifestText
    files[`${DATA}${fx2.manifest.db.file}`] = fx2.dbGz
    files[`${DATA}${fx2.manifest.points.file}`] = fx2.pointsGz
  }
  const fetchFile = async (url: string) => {
    net.push(url)
    const f = files[url]
    if (f === undefined) return { status: 404, ok: false, arrayBuffer: async () => new ArrayBuffer(0), text: async () => '' }
    const bytes = typeof f === 'string' ? new TextEncoder().encode(f) : f.slice()
    return { status: 200, ok: true, arrayBuffer: async () => bytes.buffer as ArrayBuffer, text: async () => new TextDecoder().decode(bytes) }
  }
  ;(globalThis as { fetch: unknown }).fetch = fetchFile
  const storage = createBrowserStorage({ clock, sqlite3: loadSqliteForTests, idb: new FakeIdbFactory(), fetch: fetchFile, baseUri: () => 'http://localhost:3000/', online: () => true })
  const app = makeTestApp({ storage, installer: storage.installer, points: storage.points, clock, config: testConfig({ dataUrl: DATA }), ...(o.prefs ? { prefs: o.prefs } : {}) })
  return { ...app, clock, net }
}

async function bootBoth(data: ReturnType<typeof useDataStore>): Promise<void> {
  await Promise.all([data.bootOpen(() => undefined), data.openUser()])
}

/** Marks a place of the open (v1) places visited. */
async function markV1(data: ReturnType<typeof useDataStore>, id: string): Promise<void> {
  const row = (await data.places!.byIds([id]))[0]!
  await data.user!.setVisited({ placeId: id, name: row.name, layer: data.layers.find((l) => l.idx === row.layer)!.key, lat5: row.lat5, lon5: row.lon5 }, '2026-11-02', 'local', 1)
}

const ui = (t: { pinia: Pinia }) => useUiStore(t.pinia)

async function until(cond: () => boolean, turns = 4000): Promise<void> {
  for (let i = 0; i < turns; i++) {
    if (cond()) return
    await new Promise<void>((r) => setTimeout(r, 0))
  }
  throw new Error('until: not reached')
}
/** Lets every pending step run (a bounded number of turns; nothing waits on time). */
async function settle(turns = 200): Promise<void> {
  for (let i = 0; i < turns; i++) await new Promise<void>((r) => setTimeout(r, 0))
}

describe('the data store', () => {
  it('AU-DST-01 before boot nothing is open; after bootOpen and openUser it shows the version, count, layers and the user database [REQ-05][REQ-03]', async () => {
    const { pinia } = app()
    const data = useDataStore(pinia)
    expect(data.open).toBe(false)
    expect(data.places).toBeNull()
    expect(data.count).toBe(0)
    const progress: number[] = []
    const [opened] = await Promise.all([data.bootOpen((p) => progress.push(p)), data.openUser()])
    expect(opened.count).toBe(fx.manifest.counts.places)
    expect(data.open).toBe(true)
    expect(data.dataVersion).toBe(fx.manifest.dataVersion)
    expect(data.dataDate).toBe(fx.manifest.dataDate)
    expect(data.count).toBe(fx.manifest.counts.places)
    expect(data.layers.map((l) => l.key)).toHaveLength(fx.manifest.counts.layers)
    expect(data.user).not.toBeNull()
    expect(data.userInMemory).toBe(false)
    expect(data.busy).toBe(false)
    expect(data.lastResult).toEqual({ kind: 'updated', dataVersion: fx.manifest.dataVersion })
    expect(progress.at(-1)).toBe(1)
    expect(data.changes).toBeGreaterThan(0)
  })

  it('AU-DST-02 the points file loads for the map, placeLatLon answers for a link, and the in-memory user database sets the flag [REQ-03][REQ-05]', async () => {
    const { pinia } = app()
    const data = useDataStore(pinia)
    const boot = data.bootOpen(() => undefined)
    await data.openUserInMemory()
    await boot
    expect(data.userInMemory).toBe(true)
    expect(new Uint8Array(await data.loadPoints())).toEqual(fx.points)
    const row = (await data.places!.byNumber(2))!
    expect(await data.placeLatLon(row.id)).toEqual({ lat: row.lat5 / 1e5, lon: row.lon5 / 1e5 })
  })

  it('AU-DST-04 after start the store checks by itself, and on Wi-Fi with "Automatically" switches to the new places: the map\'s version, the marks moved with them, one snackbar [REQ-05][REQ-09]', async () => {
    const t = updApp()
    const data = useDataStore(t.pinia)
    const marks = useMarksStore(t.pinia)
    await bootBoth(data)
    const id = R1.layerMoved!.id
    await markV1(data, id)
    await marks.attach(data.user as never)
    expect(marks.visitedIds.has(id)).toBe(true)
    // the store's own cold-start check (the sync engine takes it over once it is registered)
    await until(() => data.dataVersion === fx2.manifest.dataVersion)
    await until(() => marks.visitedIds.has(R2.layerMovedTo!.id))
    expect(marks.visitedIds.has(id)).toBe(false)
    await until(() => ui(t).toasts.length > 0)
    expect(ui(t).toasts.map((x) => x.text)).toEqual([t2('data.done', { n: fmtNumber(fx2.manifest.counts.places), date: fmtDate(fx2.manifest.dataDate, 'long') })])
    expect(data.sizeBytes).toBe(fx2.manifest.db.bytes + fx2.manifest.points.bytes)
  })

  /** As the app starts: the settings first (the Welcome seen, or not), then the places and the user database. */
  async function start(t: { pinia: Pinia }, o: { inUse?: boolean } = {}) {
    if (o.inUse !== undefined) useSettingsStore(t.pinia).change({ key: 'welcomeSeen', value: o.inUse })
    await useSettingsStore(t.pinia).settled()
    await useSettingsStore(t.pinia).load()
    const data = useDataStore(t.pinia)
    await bootBoth(data)
    return data
  }

  it('AU-DST-11 the layers an update added are a note and no snackbar: kept on the phone until it is closed, so it is there after a restart, and gone for good once closed [REQ-05]', async () => {
    const prefs = new FakePrefs()
    const t = updApp({ prefs })
    const data = await start(t)
    expect(data.newLayers).toEqual([])
    // the places from before two of the layers existed
    const info = data.places!.info as { layers: readonly { key: string }[] }
    info.layers = info.layers.filter((l) => l.key !== 'wells' && l.key !== 'caves')
    await until(() => data.dataVersion === fx2.manifest.dataVersion)
    await until(() => data.newLayers.length > 0)
    expect(data.newLayers.map((l) => l.name)).toEqual(['Holy wells', 'Caves and show mines'])
    expect(ui(t).toasts.map((x) => x.text)).toEqual([t2('data.done', { n: fmtNumber(fx2.manifest.counts.places), date: fmtDate(fx2.manifest.dataDate, 'long') })])
    expect(await prefs.get(NEW_LAYERS_PREF, null)).toEqual(['wells', 'caves'])

    // the app is closed with the note unread, and started again
    const again = await start(app({ prefs }))
    expect(again.newLayers.map((l) => l.key)).toEqual(['wells', 'caves'])
    again.closeNewLayers()
    expect(again.newLayers).toEqual([])
    expect((await start(app({ prefs }))).newLayers).toEqual([])
  })

  it('AU-DST-12 what is kept of the note is read with care: a layer the places no longer have is left out, and damage shows nothing [REQ-05]', async () => {
    for (const [kept, shown] of [[['caves', 'gone-since', 7], ['caves']], ['nonsense', []], [{ caves: true }, []], [[], []]] as const) {
      const prefs = new FakePrefs()
      await prefs.set(NEW_LAYERS_PREF, kept)
      const data = await start(app({ prefs }), { inUse: true })
      expect(data.newLayers.map((l) => l.key), JSON.stringify(kept)).toEqual(shown)
    }
  })

  it('AU-DST-13 the layers of 0.10.0, whose message went by too fast, are told once more on a phone that was in use, once, and never on a new one [REQ-05]', async () => {
    const withMills = (d: Awaited<ReturnType<typeof start>>) => {
      const info = d.places!.info as { layers: readonly { key: string }[] }
      info.layers = info.layers.map((l) => (l.key === 'wells' ? { ...l, key: 'mills' } : l))
      return d.newLayers.map((l) => l.key)
    }
    const inUse = new FakePrefs()
    const first = await start(app({ prefs: inUse }), { inUse: true })
    expect(withMills(first)).toEqual(['mills'])
    first.closeNewLayers()
    expect(withMills(await start(app({ prefs: inUse })))).toEqual([])

    // a new phone: the Welcome has not been seen at its first start, and has at its second
    const fresh = new FakePrefs()
    expect(withMills(await start(app({ prefs: fresh }), { inUse: false }))).toEqual([])
    expect(withMills(await start(app({ prefs: fresh }), { inUse: true }))).toEqual([])
  })

  it('AU-DST-05 "Ask me first": the automatic check offers the update in a snackbar with Update now, which downloads it [REQ-05]', async () => {
    const t = updApp()
    useSettingsStore(t.pinia).values.dataMode = 'ask'
    const data = useDataStore(t.pinia)
    await bootBoth(data)
    await until(() => data.update.kind === 'Available')
    await until(() => ui(t).toasts.length > 0)
    const offer = ui(t).toasts[0]!
    expect(offer.text).toBe(t2('data.available', { size: fmtMegabytes(fx2.manifest.db.gzipBytes + fx2.manifest.points.gzipBytes) }))
    expect(offer.actionLabel).toBe(t2('data.update'))
    expect(data.dataVersion).toBe(fx.manifest.dataVersion)
    offer.onAction!()
    await until(() => data.dataVersion === fx2.manifest.dataVersion)
  })

  it('AU-DST-06 on mobile data nothing downloads by itself, whatever the choice; a manual check offers it without a snackbar [REQ-05]', async () => {
    const t = updApp()
    t.fakes.network.set({ online: true, type: 'cellular' })
    const data = useDataStore(t.pinia)
    await bootBoth(data)
    await until(() => data.update.kind === 'Available')
    await until(() => ui(t).toasts.length > 0)
    expect(data.dataVersion).toBe(fx.manifest.dataVersion)
    ui(t).dismissToast(ui(t).toasts[0]!.id)
    await data.check({ manual: true })
    expect(data.update.kind).toBe('Available')
    expect(ui(t).toasts).toEqual([])
    await data.download()
    expect(data.dataVersion).toBe(fx2.manifest.dataVersion)
  })

  it('AU-DST-07 back in the front within a day: no check; after a day: a check [REQ-05]', async () => {
    const t = updApp({ remote: false })
    const data = useDataStore(t.pinia)
    await bootBoth(data)
    await until(() => data.lastResult?.kind === 'Failed')
    const asked = () => t.net.filter((u) => u.endsWith('manifest.json') && u.startsWith(DATA)).length
    expect(asked()).toBe(1)
    t.clock.advance(3600 * 1000)
    t.fakes.appLife.emitForeground()
    await settle()
    expect(asked()).toBe(1)
    t.clock.advance(24 * 3600 * 1000)
    t.fakes.appLife.emitForeground()
    await until(() => asked() === 2)
  })

  it('AU-DST-08 registered with the sync engine through the account side, the store stops its own checks and the job runs on the engine\'s triggers [REQ-05]', async () => {
    const t = updApp({ remote: false })
    const data = useDataStore(t.pinia)
    const access = createFakeAccountAccess({ configured: false })
    data.registerSync(access.sync)
    expect(access.jobs.map((j) => j.name)).toEqual(['data-update'])
    expect(access.jobs[0]!.needsServer).toBe(false)
    await bootBoth(data)
    await settle()
    // no check of its own: the engine runs the job
    expect(t.net.filter((u) => u.startsWith(DATA))).toEqual([])
    expect(await access.jobs[0]!.hasWork!()).toBe(true)
    await access.jobs[0]!.run({ reason: 'start', online: true })
    expect(t.net.filter((u) => u.startsWith(DATA))).toEqual([`${DATA}manifest.json`])
    // registering again replaces the job rather than adding a second
    data.registerSync(access.sync)
    expect(access.jobs).toHaveLength(1)
  })

  it('AU-DST-10 once the app provides the account side, opening the places puts the data-update job on the sync engine through it, with no check of the store\'s own [REQ-05]', async () => {
    const t = updApp({ remote: false })
    const data = useDataStore(t.pinia)
    // the boot plugin provides the access after the store was made (lib/boot/wire.ts makes the stores first)
    const access = createFakeAccountAccess({ configured: false })
    ;(t.pinia as unknown as { _a: App })._a.provide(ACCOUNT_ACCESS_KEY, access)
    await bootBoth(data)
    await settle()
    expect(access.jobs.map((j) => j.name)).toEqual(['data-update'])
    expect(t.net.filter((u) => u.startsWith(DATA))).toEqual([])
    t.clock.advance(25 * 3600 * 1000)
    t.fakes.appLife.emitForeground()
    await settle()
    expect(t.net.filter((u) => u.startsWith(DATA))).toEqual([])
    await access.jobs[0]!.run({ reason: 'foreground', online: true })
    expect(t.net.filter((u) => u.startsWith(DATA))).toEqual([`${DATA}manifest.json`])
  })

  it('AU-DST-09 places that left the map: the list, Keep, Relink with its snackbar, and the marks follow [REQ-05][REQ-09]', async () => {
    const t = updApp()
    useSettingsStore(t.pinia).values.dataMode = 'ask'
    const data = useDataStore(t.pinia)
    const marks = useMarksStore(t.pinia)
    await bootBoth(data)
    await markV1(data, R1.removedAlone!.id)
    await markV1(data, R1.removedTwoCandidates!.id)
    await marks.attach(data.user as never)
    await until(() => data.update.kind === 'Available')
    await data.download()
    await until(() => ui(t).toasts.some((x) => x.text === t2('data.removed_one')))
    await data.refreshGone()
    expect(data.gone.map((g) => [g.kind, g.id])).toEqual([
      ['gone', R1.removedAlone!.id],
      ['unsure', R1.removedTwoCandidates!.id],
    ])
    await data.keepGone(R1.removedAlone!.id)
    expect(data.gone.map((g) => g.id)).toEqual([R1.removedTwoCandidates!.id])
    expect(marks.visitedIds.has(R1.removedAlone!.id)).toBe(true)
    await data.relinkGone(R1.removedTwoCandidates!.id, R2.candidateFar!.id, R2.candidateNear!.id)
    expect(data.gone).toEqual([])
    await until(() => marks.visitedIds.has(R2.candidateFar!.id))
    expect(ui(t).toasts.at(-1)!.text).toBe(t2('data.gone.relinked', { name: R2.candidateFar!.name }))
  })

  it('AU-DST-03 a check with no data address says so and leaves the places alone [REQ-05]', async () => {
    const { pinia } = app()
    const data = useDataStore(pinia)
    await Promise.all([data.bootOpen(() => undefined), data.openUser()])
    await data.check({ manual: true })
    expect(data.lastResult).toEqual({ kind: 'NoSource' })
    expect(data.update.kind).toBe('NoSource')
    expect(data.dataVersion).toBe(fx.manifest.dataVersion)
  })
})
