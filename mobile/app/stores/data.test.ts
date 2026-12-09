import { describe, expect, it } from 'vitest'
import { FakeClock } from '@rocks/core/ports'
import { createBrowserStorage } from '~/lib/adapters/storage/browser'
import { FakeIdbFactory } from '~/lib/adapters/storage/testing/fakeIdb'
import { buildFixture } from '~/lib/adapters/storage/testing/fixtures'
import { loadSqliteForTests } from '~/lib/adapters/storage/testing/loadSqlite'
import { makeTestApp } from '~/lib/storeTestkit'
import { useDataStore } from './data'

const fx = buildFixture('v1')

function app() {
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
  return makeTestApp({ storage, installer: storage.installer, points: storage.points, clock })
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
