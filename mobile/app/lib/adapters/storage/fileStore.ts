// The browser's file store (data.md section 10): IndexedDB database `ir-data`, version 1, object store `files`, keys
// `places:<v>`, `points:<v>`, `manifest:<v>`, `active` and `me-db`. A small interface so the installer and the user
// database persister run against IndexedDB in the browser and a Map in tests (and in a private window with no
// IndexedDB, where nothing persists).

export interface FileStore {
  get(key: string): Promise<Uint8Array | null>
  put(key: string, value: Uint8Array): Promise<void>
  delete(key: string): Promise<void>
  keys(): Promise<string[]>
}

export const IDB_NAME = 'ir-data'
export const IDB_STORE = 'files'

/** The part of IDBFactory used, so a test can supply a small stand-in. */
export interface IdbFactoryLike {
  open(name: string, version: number): IdbOpenRequestLike
}
interface IdbRequestLike<T> {
  result: T
  error: unknown
  onsuccess: ((ev: unknown) => void) | null
  onerror: ((ev: unknown) => void) | null
}
interface IdbOpenRequestLike extends IdbRequestLike<IdbDatabaseLike> {
  onupgradeneeded: ((ev: unknown) => void) | null
  onblocked: ((ev: unknown) => void) | null
}
interface IdbObjectStoreLike {
  get(key: string): IdbRequestLike<unknown>
  put(value: unknown, key: string): IdbRequestLike<unknown>
  delete(key: string): IdbRequestLike<unknown>
  getAllKeys(): IdbRequestLike<unknown[]>
}
interface IdbTransactionLike {
  objectStore(name: string): IdbObjectStoreLike
  oncomplete: ((ev: unknown) => void) | null
  onerror: ((ev: unknown) => void) | null
  onabort: ((ev: unknown) => void) | null
  error: unknown
}
interface IdbDatabaseLike {
  transaction(store: string, mode: 'readonly' | 'readwrite'): IdbTransactionLike
  createObjectStore(name: string): unknown
  close(): void
}

const errorOf = (e: unknown, fallback: string): Error => (e instanceof Error ? e : new Error(typeof e === 'string' ? e : fallback))

/** Opens `ir-data`. Rejects when IndexedDB is missing or refuses (a private window): the caller then keeps nothing. */
export function openIdbFileStore(idb: IdbFactoryLike | undefined | null): Promise<FileStore> {
  if (!idb) return Promise.reject(new Error('IndexedDB is not available'))
  return new Promise<FileStore>((resolve, reject) => {
    let req: IdbOpenRequestLike
    try {
      req = idb.open(IDB_NAME, 1)
    } catch (e) {
      reject(errorOf(e, 'IndexedDB refused to open'))
      return
    }
    req.onupgradeneeded = () => {
      req.result.createObjectStore(IDB_STORE)
    }
    req.onblocked = () => reject(new Error('IndexedDB is blocked by another tab'))
    req.onerror = () => reject(errorOf(req.error, 'IndexedDB failed to open'))
    req.onsuccess = () => {
      const db = req.result
      /** One transaction: resolves with the request's result once the transaction has completed. */
      const run = <T>(mode: 'readonly' | 'readwrite', use: (s: IdbObjectStoreLike) => IdbRequestLike<T>): Promise<T> =>
        new Promise<T>((res, rej) => {
          let tx: IdbTransactionLike
          let r: IdbRequestLike<T>
          try {
            tx = db.transaction(IDB_STORE, mode)
            r = use(tx.objectStore(IDB_STORE))
          } catch (e) {
            rej(errorOf(e, 'IndexedDB transaction failed'))
            return
          }
          tx.oncomplete = () => res(r.result)
          tx.onerror = () => rej(errorOf(tx.error ?? r.error, 'IndexedDB transaction failed'))
          tx.onabort = () => rej(errorOf(tx.error, 'IndexedDB transaction aborted (the store may be full)'))
        })
      resolve({
        async get(key) {
          const v = await run('readonly', (s) => s.get(key))
          if (v === undefined || v === null) return null
          return v instanceof Uint8Array ? v : new Uint8Array(v as ArrayBuffer)
        },
        async put(key, value) {
          await run('readwrite', (s) => s.put(value, key))
        },
        async delete(key) {
          await run('readwrite', (s) => s.delete(key))
        },
        async keys() {
          return (await run('readonly', (s) => s.getAllKeys())).map(String)
        },
      })
    }
  })
}

const enc = new TextEncoder()
const dec = new TextDecoder()
export const textToBytes = (s: string): Uint8Array => enc.encode(s)
export const bytesToText = (b: Uint8Array): string => dec.decode(b)

/** A FileStore in memory: the private window's store for the life of the page, and the fake in tests. `failing` makes every write reject like a full disk. */
export class MemoryFileStore implements FileStore {
  readonly map = new Map<string, Uint8Array>()
  failing: Error | null = null
  /** The keys written, in order. */
  readonly writes: string[] = []

  async get(key: string): Promise<Uint8Array | null> {
    const v = this.map.get(key)
    return v === undefined ? null : new Uint8Array(v)
  }
  async put(key: string, value: Uint8Array): Promise<void> {
    if (this.failing) throw this.failing
    this.writes.push(key)
    this.map.set(key, new Uint8Array(value))
  }
  async delete(key: string): Promise<void> {
    if (this.failing) throw this.failing
    this.map.delete(key)
  }
  async keys(): Promise<string[]> {
    return [...this.map.keys()].sort()
  }
}
