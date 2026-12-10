import { describe, expect, it } from 'vitest'
import { FakeClock } from '@rocks/core/ports'
import { FakeLocks } from './fake'
import { MemoryFileStore, openIdbFileStore } from './fileStore'
import { createPersister, openWebUser, USER_DB_KEY, USER_LOCK } from './webUser'
import { FakeIdbFactory } from './testing/fakeIdb'
import { loadSqliteForTests } from './testing/loadSqlite'
import { openWasmDb } from './sqlWasm'

const snap = (id: string) => ({ placeId: id, name: id, layer: 'rocks', lat5: 5100000, lon5: -100000 })

describe('the IndexedDB file store', () => {
  it('AU-IDB-01 opens ir-data version 1 with a files store, and put, get, delete and keys work, across a reopen [REQ-05]', async () => {
    const idb = new FakeIdbFactory()
    const a = await openIdbFileStore(idb)
    expect(idb.opens).toEqual([{ name: 'ir-data', version: 1 }])
    expect(await a.get('x')).toBeNull()
    await a.put('x', new Uint8Array([1, 2, 3]))
    await a.put('a', new Uint8Array([9]))
    expect(await a.get('x')).toEqual(new Uint8Array([1, 2, 3]))
    expect(await a.keys()).toEqual(['a', 'x'])
    await a.delete('a')
    expect(await a.keys()).toEqual(['x'])
    const b = await openIdbFileStore(idb) // the page reloaded
    expect(await b.get('x')).toEqual(new Uint8Array([1, 2, 3]))
  })

  it('AU-IDB-02 a store that is full rejects the write, and no IndexedDB or a refused open rejects the open [REQ-05]', async () => {
    const idb = new FakeIdbFactory()
    const files = await openIdbFileStore(idb)
    idb.failWrites = new Error('QuotaExceededError')
    await expect(files.put('k', new Uint8Array([1]))).rejects.toThrow('QuotaExceeded')
    idb.failWrites = null
    await files.put('k', new Uint8Array([1]))
    expect(await files.get('k')).toEqual(new Uint8Array([1]))
    await expect(openIdbFileStore(undefined)).rejects.toThrow(/not available/)
    const refusing = new FakeIdbFactory()
    refusing.failOpen = new Error('SecurityError')
    await expect(openIdbFileStore(refusing)).rejects.toThrow('SecurityError')
    await expect(openIdbFileStore({ open: () => { throw new Error('boom') } })).rejects.toThrow('boom')
  })
})

describe('persisting the user database', () => {
  it('AU-PER-01 a persist writes the whole database under me-db, one write at a time, and a request during a write makes exactly one more [REQ-09]', async () => {
    const files = new MemoryFileStore()
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let writes = 0
    const slow = {
      ...files,
      get: files.get.bind(files),
      put: async (k: string, v: Uint8Array) => {
        writes++
        if (writes === 1) await gate
        await files.put(k, v)
      },
      delete: files.delete.bind(files),
      keys: files.keys.bind(files),
    }
    let version = 0
    const p = createPersister({ files: slow, exportBytes: () => new Uint8Array([++version]), enabled: () => true })
    p.schedule()
    p.schedule()
    p.schedule()
    p.schedule()
    expect(writes).toBe(1)
    const flushed = p.flush()
    release()
    await flushed
    expect(writes).toBe(2)
    expect(await files.get(USER_DB_KEY)).toEqual(new Uint8Array([2]))
    p.schedule()
    await p.flush()
    expect(writes).toBe(3)
  })

  it('AU-PER-02 a write that fails is remembered and the next one clears it; a disabled persister never writes [REQ-09]', async () => {
    const files = new MemoryFileStore()
    files.failing = new Error('full')
    const p = createPersister({ files, exportBytes: () => new Uint8Array([1]), enabled: () => true })
    p.schedule()
    await p.flush()
    expect(p.failure?.message).toBe('full')
    files.failing = null
    p.schedule()
    await p.flush()
    expect(p.failure).toBeNull()
    const off = createPersister({ files, exportBytes: () => new Uint8Array([1]), enabled: () => false })
    const before = files.writes.length
    off.schedule()
    await off.flush()
    expect(files.writes.length).toBe(before)
  })
})

describe('the browser user database', () => {
  const deps = async (files: MemoryFileStore | null, locks: FakeLocks | null = new FakeLocks()) => ({
    sqlite3: await loadSqliteForTests(),
    files,
    locks,
    clock: new FakeClock({ nowMs: 5000 }),
  })

  it('AU-WEBU-01 marks survive a reload: the database is persisted after each change and read back on the next start [REQ-09]', async () => {
    const files = new MemoryFileStore()
    const first = await openWebUser(await deps(files, null))
    expect(first.persistent).toBe(true)
    await first.user.setVisited(snap('a'), '2026-11-01', 'local', 1)
    await first.user.setWishlist(snap('b'), '2026-11-01', 2)
    await first.user.setSetting('ui.units', '"km"')
    await first.flush()
    const reloaded = await openWebUser(await deps(files, null))
    expect(await reloaded.user.visitedIds()).toEqual(new Set(['a']))
    expect(await reloaded.user.wishlistIds()).toEqual(new Set(['b']))
    expect(await reloaded.user.getSetting('ui.units')).toBe('"km"')
    await reloaded.user.clearVisited('a', 9)
    await reloaded.flush()
    const third = await openWebUser(await deps(files, null))
    expect(await third.user.visitedIds()).toEqual(new Set())
    expect(await third.user.dirtyVisited(5)).toMatchObject([{ placeId: 'a', removed: 1 }])
  })

  it('AU-WEBU-02 the first start writes the migrated empty database at once [REQ-09]', async () => {
    const files = new MemoryFileStore()
    await (await openWebUser(await deps(files, null))).flush()
    expect(files.writes).toContain(USER_DB_KEY)
    const stored = openWasmDb(await loadSqliteForTests(), { bytes: (await files.get(USER_DB_KEY))! })
    expect(await stored.all('SELECT id FROM schema_migrations LIMIT 9')).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }, { id: 6 }, { id: 7 }])
  })

  it('AU-WEBU-03 a transaction of many changes is one persist, not one per statement [REQ-09]', async () => {
    const files = new MemoryFileStore()
    const w = await openWebUser(await deps(files, null))
    await w.flush()
    const before = files.writes.length
    await w.user.putStatus(Array.from({ length: 50 }, (_, i) => ({ placeId: `p${i}`, body: '{}', fetchedAt: i })))
    await w.flush()
    expect(files.writes.length - before).toBe(1)
  })

  it('AU-WEBU-04 two tabs: the second holds no lock, works on a copy and never persists; the first still does [REQ-09]', async () => {
    const files = new MemoryFileStore()
    const locks = new FakeLocks()
    const first = await openWebUser(await deps(files, locks))
    await first.user.setVisited(snap('a'), '2026-11-01', 'local', 1)
    await first.flush()
    const second = await openWebUser(await deps(files, locks))
    expect(locks.requested).toEqual([USER_LOCK, USER_LOCK])
    expect(first.persistent).toBe(true)
    expect(second.persistent).toBe(false)
    expect(await second.user.visitedIds()).toEqual(new Set(['a']))
    const writes = files.writes.length
    await second.user.setVisited(snap('b'), '2026-11-02', 'local', 2)
    await second.flush()
    expect(files.writes.length).toBe(writes)
    await first.user.setVisited(snap('c'), '2026-11-03', 'local', 3)
    await first.flush()
    const fresh = await openWebUser(await deps(files, null))
    expect(await fresh.user.visitedIds()).toEqual(new Set(['a', 'c']))
  })

  it('AU-WEBU-05 with no IndexedDB (a private window) everything works for the session and nothing persists [REQ-09]', async () => {
    const w = await openWebUser(await deps(null))
    expect(w.persistent).toBe(false)
    await w.user.setVisited(snap('a'), '2026-11-01', 'local', 1)
    expect(await w.user.visitedIds()).toEqual(new Set(['a']))
    await w.flush()
  })

  it('AU-WEBU-06 stored bytes that are not a database, or a database from a newer app: an empty session database, the stored copy untouched [REQ-09]', async () => {
    const junk = new MemoryFileStore()
    await junk.put(USER_DB_KEY, new Uint8Array(8192).fill(3))
    const a = await openWebUser(await deps(junk, null))
    expect(a.persistent).toBe(false)
    expect(a.problem).not.toBeNull()
    await a.user.setVisited(snap('x'), '2026-11-01', 'local', 1)
    await a.flush()
    expect(await junk.get(USER_DB_KEY)).toEqual(new Uint8Array(8192).fill(3))

    const sqlite3 = await loadSqliteForTests()
    const future = openWasmDb(sqlite3, {})
    await future.exec('CREATE TABLE schema_migrations(id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)')
    await future.run('INSERT INTO schema_migrations(id, name, applied_at) VALUES (?, ?, ?)', [9, 'future', 1])
    const newer = new MemoryFileStore()
    const bytes = future.exportBytes()
    await newer.put(USER_DB_KEY, bytes)
    const b = await openWebUser(await deps(newer, null))
    expect(b.persistent).toBe(false)
    expect(b.problem?.name).toBe('UserDbTooNew')
    await b.user.setVisited(snap('x'), '2026-11-01', 'local', 1)
    await b.flush()
    expect(await newer.get(USER_DB_KEY)).toEqual(bytes)
  })

  it('AU-WEBU-07 a store that cannot be read is treated as no persistence; pagehide asks for one more persist [REQ-09]', async () => {
    const files = new MemoryFileStore()
    files.get = async () => {
      throw new Error('locked')
    }
    const w = await openWebUser(await deps(files, null))
    expect(w.persistent).toBe(false)
    const ok = new MemoryFileStore()
    let hide: () => void = () => {}
    const d = await deps(ok, null)
    const live = await openWebUser({ ...d, onPageHide: (fn) => (hide = fn) })
    await live.flush()
    const before = ok.writes.length
    hide()
    await live.flush()
    expect(ok.writes.length).toBe(before + 1)
  })

  it('AU-WEBU-08 on a full store the session carries on and the failure is readable [REQ-09]', async () => {
    const files = new MemoryFileStore()
    const w = await openWebUser(await deps(files, null))
    await w.flush()
    files.failing = new Error('QuotaExceededError')
    await w.user.setVisited(snap('a'), '2026-11-01', 'local', 1)
    await w.flush()
    expect(w.persister?.failure?.message).toBe('QuotaExceededError')
    expect(await w.user.visitedIds()).toEqual(new Set(['a']))
  })
})
