// The browser's user database (data.md section 10): in memory, persisted to IndexedDB after every committed
// transaction and autocommit write, with persists serialised and coalesced; a second tab opens a copy that never
// persists. Nothing here imports a Capacitor package.
import type { Clock, UserStore } from '@rocks/core/ports'
import type { FileStore } from './fileStore'
import type { Sqlite3Like } from './sqlWasm'
import { openWasmDb } from './sqlWasm'
import { openUserStore } from './user'

export const USER_DB_KEY = 'me-db'
export const USER_LOCK = 'ir-me-db'

export interface Persister {
  /** Ask for a persist: one runs now, or one more after the one running. */
  schedule(): void
  /** Resolves when nothing is pending. */
  flush(): Promise<void>
  /** The last write error (a full store), or null. */
  readonly failure: Error | null
}

export function createPersister(o: { files: FileStore; exportBytes: () => Uint8Array; enabled: () => boolean }): Persister {
  let running: Promise<void> | null = null
  let again = false
  let failure: Error | null = null
  const start = () => {
    running = (async () => {
      try {
        do {
          again = false
          await o.files.put(USER_DB_KEY, o.exportBytes())
          failure = null
        } while (again)
      } catch (e) {
        failure = e instanceof Error ? e : new Error(String(e))
        again = false
      } finally {
        running = null
      }
    })()
  }
  return {
    schedule() {
      if (!o.enabled()) return
      if (running) again = true
      else start()
    },
    async flush() {
      while (running) await running
    },
    get failure() {
      return failure
    },
  }
}

/** navigator.locks, the one call used. */
export interface LocksLike {
  request(name: string, options: { ifAvailable: boolean }, cb: (lock: object | null) => Promise<unknown> | unknown): Promise<unknown>
}

/** Holds the lock for the life of the page. True if this page got it (or the browser has no locks, so there is one tab). */
export async function holdUserLock(locks: LocksLike | undefined | null): Promise<boolean> {
  if (!locks) return true
  return new Promise<boolean>((resolve) => {
    void locks
      .request(USER_LOCK, { ifAvailable: true }, (lock) => {
        resolve(lock !== null)
        // held until the page goes away
        return lock === null ? undefined : new Promise<never>(() => {})
      })
      .catch(() => resolve(true))
  })
}

export interface WebUserDeps {
  sqlite3: Sqlite3Like
  /** null: no IndexedDB (a private window): everything works for the session, nothing persists. */
  files: FileStore | null
  locks?: LocksLike | null
  clock: Pick<Clock, 'now'>
  /** window.addEventListener, for `pagehide`. */
  onPageHide?: (fn: () => void) => void
}

export interface WebUser {
  user: UserStore
  /** False: private window, a second tab, or a stored copy that could not be read. */
  persistent: boolean
  /** Why the stored copy could not be used, if so (it is left untouched). */
  problem: Error | null
  flush(): Promise<void>
  readonly persister: Persister | null
}

export async function openWebUser(d: WebUserDeps): Promise<WebUser> {
  const primary = await holdUserLock(d.locks)
  let stored: Uint8Array | null = null
  let filesOk = d.files !== null
  if (d.files) {
    try {
      stored = await d.files.get(USER_DB_KEY)
    } catch {
      filesOk = false
    }
  }
  const persistent = filesOk && primary
  let persister: Persister | null = null
  const make = (bytes?: Uint8Array) => openWasmDb(d.sqlite3, { bytes, onCommit: () => persister?.schedule() })

  let problem: Error | null = null
  let db = (() => {
    try {
      return make(stored ?? undefined)
    } catch (e) {
      problem = e instanceof Error ? e : new Error(String(e))
      return null
    }
  })()
  let usePersistence = persistent && problem === null
  if (db === null) {
    // the stored bytes are not a database: run on an empty one and never write over them
    db = make()
    usePersistence = false
  }
  const wasm = db
  if (usePersistence && d.files) persister = createPersister({ files: d.files, exportBytes: () => wasm.exportBytes(), enabled: () => true })
  let user: UserStore
  try {
    user = await openUserStore(wasm, d.clock.now())
  } catch (e) {
    // too new, or a migration failed: the stored copy is untouched, the session runs on an empty one
    problem = e instanceof Error ? e : new Error(String(e))
    persister = null
    await wasm.close()
    const empty = make()
    user = await openUserStore(empty, d.clock.now())
    usePersistence = false
  }
  d.onPageHide?.(() => persister?.schedule())
  return {
    user,
    persistent: usePersistence,
    problem,
    flush: () => persister?.flush() ?? Promise.resolve(),
    get persister() {
      return persister
    },
  }
}
