// The browser build keeps photos in IndexedDB (database ir-photos, store files, key: the name), so a queued photo outlives a
// reload as it outlives a restart on the phone. A browser with no IndexedDB (a private window) keeps them in memory.
import type { PhotoData, PhotoFilesPort } from '@rocks/core/ports'
import { MemoryPhotoFiles } from './fake'

const DB = 'ir-photos'
const STORE = 'files'

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'))
  })
}

function open(idb: IDBFactory): Promise<IDBDatabase> {
  const r = idb.open(DB, 1)
  r.onupgradeneeded = () => {
    if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE)
  }
  return request(r)
}

export function createBrowserPhotoFiles(idb: IDBFactory | undefined = globalThis.indexedDB): PhotoFilesPort {
  if (idb === undefined) return new MemoryPhotoFiles()
  let db: Promise<IDBDatabase> | null = null
  const store = async (mode: IDBTransactionMode): Promise<IDBObjectStore> => {
    db ??= open(idb)
    return (await db).transaction(STORE, mode).objectStore(STORE)
  }
  return {
    async write(name: string, data: PhotoData): Promise<void> {
      const blob = data instanceof Blob ? data : new Blob([await data.arrayBuffer()], { type: 'image/jpeg' })
      // kept as bytes: every engine stores an ArrayBuffer, not every one a Blob
      const bytes = await blob.arrayBuffer()
      await request((await store('readwrite')).put(bytes, name))
    },
    async read(name: string): Promise<PhotoData | null> {
      const v = (await request((await store('readonly')).get(name))) as ArrayBuffer | undefined
      return v === undefined ? null : new Blob([v], { type: 'image/jpeg' })
    },
    async remove(name: string): Promise<void> {
      await request((await store('readwrite')).delete(name))
    },
    async list(): Promise<string[]> {
      return ((await request((await store('readonly')).getAllKeys())) as IDBValidKey[]).map(String)
    },
  }
}
