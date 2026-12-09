// SqlDb over sqlite-wasm (data.md section 10, D-DATA-21): in memory, on the main thread, with no cross-origin
// isolation headers. Used by the browser build and by every Vitest test that needs real SQLite (Node loads the same
// module from dist/node.mjs; see testing/loadSqlite.ts). This file knows nothing about IndexedDB: the browser
// persister listens to `onCommit`.
import { MAX_ROWS, sqlViolations } from '@rocks/core/data'
import type { SqlCallKind } from '@rocks/core/data'
import type { Row, SqlDb, SqlTx, SqlValue } from '@rocks/core/ports'

/** The part of the sqlite-wasm module this adapter uses. The real module satisfies it. */
export interface Sqlite3Like {
  oo1: { DB: new (filename: string, flags?: string) => WasmDatabase }
  capi: {
    sqlite3_deserialize(db: unknown, schema: string, data: unknown, size: number, bufferSize: number, flags: number): number
    sqlite3_js_db_export(db: unknown): Uint8Array
    SQLITE_DESERIALIZE_FREEONCLOSE: number
    SQLITE_DESERIALIZE_READONLY: number
    SQLITE_DESERIALIZE_RESIZEABLE: number
  }
  wasm: { allocFromTypedArray(bytes: Uint8Array): unknown }
}
export interface WasmDatabase {
  readonly pointer: unknown
  exec(sql: string): unknown
  exec(opts: { sql: string; bind?: readonly SqlValue[]; rowMode?: 'object'; returnValue?: 'resultRows' }): unknown
  changes(): number
  checkRc(rc: number): void
  close(): void
}

/** `all` found more rows than the row limit: a missing LIMIT, not a slow screen (D-DATA-19). */
export class RowLimit extends Error {
  constructor(sql: string, rows: number) {
    super(`RowLimit: ${rows} rows from "${sql.slice(0, 80)}"`)
    this.name = 'RowLimit'
  }
}
/** A call broke one of the plugin-safety rules of data.md section 9. */
export class SqlRuleViolation extends Error {
  readonly violations: string[]
  constructor(kind: SqlCallKind, sql: string, violations: string[]) {
    super(`SqlRuleViolation: ${violations.join(', ')} in ${kind} "${sql.slice(0, 80)}"`)
    this.name = 'SqlRuleViolation'
    this.violations = violations
  }
}

/** `all` may return 5,000 rows, plus the one extra row a `LIMIT limit + 1` query reads to learn it was cut (D-DATA-19, 8.2). */
export const ROW_LIMIT = MAX_ROWS + 1

export interface WasmDbOptions {
  /** The database bytes (a plain Uint8Array, never a Node Buffer). Omitted: an empty in-memory database. */
  bytes?: Uint8Array
  /** Open the bytes read-only: `PRAGMA query_only` and a check that they are a database. */
  readOnly?: boolean
  /** Throw SqlRuleViolation for any call that breaks section 9. On in every test, so the stores are plugin-safe. */
  strict?: boolean
  /** Called after a transaction commits and after an autocommit write: the browser persists the user database here. */
  onCommit?: () => void
}

export interface WasmDb extends SqlDb {
  /** The whole database as bytes (sqlite3_js_db_export), for persistence. */
  exportBytes(): Uint8Array
}

function toPlainBytes(b: Uint8Array): Uint8Array {
  // A Node Buffer is a Uint8Array subclass the wasm copy refuses; a fresh Uint8Array over a copy is accepted everywhere.
  const out = new Uint8Array(b.byteLength)
  out.set(b)
  return out
}

export function openWasmDb(sqlite3: Sqlite3Like, o: WasmDbOptions = {}): WasmDb {
  const db = new sqlite3.oo1.DB(':memory:', 'c')
  try {
    if (o.bytes !== undefined) {
      const bytes = toPlainBytes(o.bytes)
      const p = sqlite3.wasm.allocFromTypedArray(bytes)
      const flags = sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | (o.readOnly ? sqlite3.capi.SQLITE_DESERIALIZE_READONLY : sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE)
      db.checkRc(sqlite3.capi.sqlite3_deserialize(db.pointer, 'main', p, bytes.length, bytes.length, flags))
      // deserialize accepts garbage: ask for something that needs a real database
      db.exec('select count(*) from sqlite_master')
    }
    if (o.readOnly) db.exec('PRAGMA query_only = 1')
  } catch (e) {
    db.close()
    throw e
  }

  let closed = false
  let tail: Promise<unknown> = Promise.resolve()
  const strict = o.strict === true

  function check(kind: SqlCallKind, sql: string, params: readonly SqlValue[]): void {
    if (!strict) return
    const v = sqlViolations(kind, sql, params)
    if (v.length) throw new SqlRuleViolation(kind, sql, v)
  }
  function ensureOpen(): void {
    if (closed) throw new Error('the database is closed')
  }

  const direct = {
    async all<T extends Row = Row>(sql: string, params: readonly SqlValue[] = []): Promise<T[]> {
      ensureOpen()
      check('all', sql, params)
      const rows = db.exec({ sql, bind: params, rowMode: 'object', returnValue: 'resultRows' }) as T[]
      if (rows.length > ROW_LIMIT) throw new RowLimit(sql, rows.length)
      return rows
    },
    async run(sql: string, params: readonly SqlValue[] = []): Promise<{ changes: number }> {
      ensureOpen()
      check('run', sql, params)
      db.exec({ sql, bind: params })
      return { changes: db.changes() }
    },
    async exec(sql: string): Promise<void> {
      ensureOpen()
      check('exec', sql, [])
      db.exec(sql)
    },
  }

  /** Runs `fn` after everything queued before it, and makes whatever is queued after wait for it. */
  function enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = tail.then(fn, fn)
    tail = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }
  const isWrite = (sql: string) => !/^\s*(SELECT|PRAGMA\s+[a-z_]+\s*$)/i.test(sql)

  const out: WasmDb = {
    all: (sql, params) => enqueue(() => direct.all(sql, params)),
    async run(sql, params) {
      const r = await enqueue(() => direct.run(sql, params))
      if (isWrite(sql)) o.onCommit?.()
      return r
    },
    async exec(sql) {
      await enqueue(() => direct.exec(sql))
      if (isWrite(sql)) o.onCommit?.()
    },
    transaction<T>(fn: (tx: SqlTx) => Promise<T>): Promise<T> {
      return enqueue(async () => {
        await direct.exec('BEGIN')
        let live = true
        const tx: SqlTx = {
          all: (sql, params) => (live ? direct.all(sql, params) : Promise.reject(new Error('the transaction has ended'))),
          run: (sql, params) => (live ? direct.run(sql, params) : Promise.reject(new Error('the transaction has ended'))),
          exec: (sql) => (live ? direct.exec(sql) : Promise.reject(new Error('the transaction has ended'))),
        }
        let result: T
        try {
          result = await fn(tx)
        } catch (e) {
          live = false
          try {
            await direct.exec('ROLLBACK')
          } catch {
            // the original error is the one to report
          }
          throw e
        }
        live = false
        try {
          await direct.exec('COMMIT')
        } catch (e) {
          // A COMMIT that cannot be done (disk full, I/O error, busy) leaves SQLite inside the transaction: roll it back,
          // or every later transaction is refused and every later write is lost into this one.
          try {
            await direct.exec('ROLLBACK')
          } catch {
            // the error of the commit is the one to report
          }
          throw e
        }
        o.onCommit?.()
        return result
      })
    },
    async close() {
      await enqueue(async () => {
        if (!closed) {
          closed = true
          db.close()
        }
      })
    },
    exportBytes() {
      ensureOpen()
      return sqlite3.capi.sqlite3_js_db_export(db.pointer)
    },
  }
  return out
}

let loading: Promise<Sqlite3Like> | null = null
/** The sqlite-wasm module, started once. The browser build and the phone's WebView use this; Node tests use testing/loadSqlite. */
export function loadSqlite3(): Promise<Sqlite3Like> {
  loading ??= import('@sqlite.org/sqlite-wasm').then((m) => (m.default as unknown as () => Promise<Sqlite3Like>)())
  return loading
}
