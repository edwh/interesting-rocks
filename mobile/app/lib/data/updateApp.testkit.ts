/// <reference types="node" />
// Test support (no app code imports this): an app whose bundled places are fixture v1 and whose data address serves
// fixture v2 (or nothing, or a damaged copy), on the real browser storage over a fake IndexedDB, with every URL asked for
// recorded. Shared by the data store's tests and the data page's component tests.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { FakeClock } from '@rocks/core/ports'
import { testConfig } from '~/lib/adapters/fakes'
import { createBrowserStorage } from '~/lib/adapters/storage/browser'
import { FakeIdbFactory } from '~/lib/adapters/storage/testing/fakeIdb'
import { buildFixture } from '~/lib/adapters/storage/testing/fixtures'
import { loadSqliteForTests } from '~/lib/adapters/storage/testing/loadSqlite'
import { makeTestApp } from '~/lib/storeTestkit'

export const DATA_URL = 'https://data.test/data/'
export const fx1 = buildFixture('v1')
export const fx2 = buildFixture('v2')

export type Role = { id: string; name: string; layer: string }
export const roles = (v: 'v1' | 'v2'): Record<string, Role> =>
  JSON.parse(readFileSync(path.resolve(process.cwd(), `../core/fixtures/places/${v}/roles.json`), 'utf8'))

/** What the data address serves: fixture v2, nothing, or v2 with its database file damaged. */
export type Remote = 'v2' | 'none' | 'damaged'

export function updateApp(o: { remote?: Remote } = {}) {
  const clock = new FakeClock({ nowMs: 50 * 24 * 3600 * 1000 })
  const net: string[] = []
  const files: Record<string, Uint8Array | string> = {
    'http://localhost:3000/data/snapshot/manifest.json': fx1.manifestText,
    [`http://localhost:3000/data/snapshot/${fx1.manifest.db.file}`]: fx1.dbGz,
    [`http://localhost:3000/data/snapshot/${fx1.manifest.points.file}`]: fx1.pointsGz,
  }
  const remote = o.remote ?? 'v2'
  if (remote !== 'none') {
    files[`${DATA_URL}manifest.json`] = fx2.manifestText
    const db = fx2.dbGz.slice()
    if (remote === 'damaged') db[db.length >> 1] = db[db.length >> 1]! ^ 0xff
    files[`${DATA_URL}${fx2.manifest.db.file}`] = db
    files[`${DATA_URL}${fx2.manifest.points.file}`] = fx2.pointsGz
  }
  const fetchFile = async (url: string) => {
    net.push(url)
    const f = files[url]
    if (f === undefined) return { status: 404, ok: false, arrayBuffer: async () => new ArrayBuffer(0), text: async () => '' }
    const bytes = typeof f === 'string' ? new TextEncoder().encode(f) : f.slice()
    return { status: 200, ok: true, arrayBuffer: async () => bytes.buffer as ArrayBuffer, text: async () => new TextDecoder().decode(bytes) }
  }
  // the page's own fetch is what the store reads the bundled manifest with
  ;(globalThis as { fetch: unknown }).fetch = fetchFile
  const storage = createBrowserStorage({ clock, sqlite3: loadSqliteForTests, idb: new FakeIdbFactory(), fetch: fetchFile, baseUri: () => 'http://localhost:3000/', online: () => true })
  const app = makeTestApp({ storage, installer: storage.installer, points: storage.points, clock, config: testConfig({ dataUrl: DATA_URL }) })
  return { ...app, clock, net }
}

/** Waits for a condition over a bounded number of turns of the event loop (nothing waits on time). */
export async function until(cond: () => boolean, turns = 4000): Promise<void> {
  for (let i = 0; i < turns; i++) {
    if (cond()) return
    await new Promise<void>((r) => setTimeout(r, 0))
  }
  throw new Error('until: not reached')
}
