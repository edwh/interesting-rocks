// Test support: the subset of IndexedDB that fileStore.ts uses, with the asynchronous event timing of the real one
// (a request's result arrives in a later task, a transaction completes after its requests), a quota switch and
// persistence across "reopen" so a test can restart the page.
import type { IdbFactoryLike } from '../fileStore'

interface Req<T> {
  result: T
  error: unknown
  onsuccess: ((ev: unknown) => void) | null
  onerror: ((ev: unknown) => void) | null
}

export class FakeIdbFactory implements IdbFactoryLike {
  /** Names and versions opened, in order. */
  opens: Array<{ name: string; version: number }> = []
  /** The data, kept across opens like a real browser profile. */
  data = new Map<string, Map<string, unknown>>()
  /** Set to make every write transaction abort (quota). */
  failWrites: Error | null = null
  /** Set to make open fail (a private window in some browsers). */
  failOpen: Error | null = null
  private upgraded = new Set<string>()

  open(name: string, version: number): ReturnType<IdbFactoryLike['open']> {
    this.opens.push({ name, version })
    const req = { result: undefined as never, error: null as unknown, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null } as {
      result: unknown
      error: unknown
      onsuccess: ((ev: unknown) => void) | null
      onerror: ((ev: unknown) => void) | null
      onupgradeneeded: ((ev: unknown) => void) | null
      onblocked: ((ev: unknown) => void) | null
    }
    const self = this
    const db = {
      createObjectStore: (store: string) => {
        if (!self.data.has(`${name}/${store}`)) self.data.set(`${name}/${store}`, new Map())
      },
      close() {},
      transaction(store: string, mode: 'readonly' | 'readwrite') {
        const table = self.data.get(`${name}/${store}`)
        if (!table) throw new Error(`no object store ${store}`)
        const tx: {
          oncomplete: ((ev: unknown) => void) | null
          onerror: ((ev: unknown) => void) | null
          onabort: ((ev: unknown) => void) | null
          error: unknown
          objectStore(n: string): unknown
        } = {
          oncomplete: null,
          onerror: null,
          onabort: null,
          error: null,
          objectStore: () => {
            const request = <T>(work: () => T): Req<T> => {
              const r: Req<T> = { result: undefined as T, error: null, onsuccess: null, onerror: null }
              queueMicrotask(() => {
                if (mode === 'readwrite' && self.failWrites) return
                r.result = work()
                r.onsuccess?.({})
              })
              return r
            }
            return {
              get: (key: string) => request(() => structuredClone(table.get(key))),
              put: (value: unknown, key: string) => request(() => (table.set(key, structuredClone(value)), key)),
              delete: (key: string) => request(() => (table.delete(key), undefined)),
              getAllKeys: () => request(() => [...table.keys()].sort()),
            }
          },
        }
        // the transaction ends after the requests it holds have run
        queueMicrotask(() =>
          queueMicrotask(() =>
            queueMicrotask(() => {
              if (mode === 'readwrite' && self.failWrites) {
                tx.error = self.failWrites
                tx.onabort?.({})
              } else tx.oncomplete?.({})
            }),
          ),
        )
        return tx
      },
    }
    queueMicrotask(() => {
      if (self.failOpen) {
        req.error = self.failOpen
        req.onerror?.({})
        return
      }
      req.result = db
      if (!self.upgraded.has(name)) {
        self.upgraded.add(name)
        req.onupgradeneeded?.({})
      }
      req.onsuccess?.({})
    })
    return req as unknown as ReturnType<IdbFactoryLike['open']>
  }
}
