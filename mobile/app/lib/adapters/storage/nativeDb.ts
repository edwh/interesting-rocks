// SqlDb over the SQLite plugin's connection (data.md 8.1 and section 9). Written against a small structural
// interface so it runs against the real @capacitor-community/sqlite connection on the phone and against the fake
// plugin in the unit tests, which enforces the same rules. Nothing here imports a Capacitor package (R3).
import { sqlViolations } from '@rocks/core/data'
import type { SqlCallKind } from '@rocks/core/data'
import type { Row, SqlDb, SqlTx, SqlValue } from '@rocks/core/ports'
import { ROW_LIMIT, RowLimit, SqlRuleViolation } from './sqlWasm'

/** What the adapter uses of a plugin connection (SQLiteDBConnection). */
export interface NativeConnection {
  open(): Promise<unknown>
  close(): Promise<unknown>
  query(statement: string, values?: unknown[]): Promise<{ values?: Array<Record<string, unknown>> }>
  run(statement: string, values?: unknown[], transaction?: boolean): Promise<{ changes?: { changes?: number } }>
  execute(statements: string, transaction?: boolean): Promise<unknown>
  beginTransaction(): Promise<unknown>
  commitTransaction(): Promise<unknown>
  rollbackTransaction(): Promise<unknown>
}

/** What the adapter uses of the plugin itself (SQLiteConnection). */
export interface NativeFacade {
  checkConnectionsConsistency(): Promise<unknown>
  createConnection(database: string, encrypted: boolean, mode: string, version: number, readonly: boolean): Promise<NativeConnection>
  closeConnection(database: string, readonly: boolean): Promise<unknown>
}

/** The connection could not be opened (the plugin's own message is the detail). */
export class NativeOpenError extends Error {
  constructor(name: string, cause: unknown) {
    super(`could not open ${name}: ${cause instanceof Error ? cause.message : String(cause)}`)
    this.name = 'NativeOpenError'
    this.cause = cause
  }
}

/** The plugin returns one extra row of column names on some platforms; it is not data. */
function isColumnsRow(v: Record<string, unknown>): boolean {
  const keys = Object.keys(v)
  return keys.length === 1 && keys[0] === 'ios_columns'
}

/**
 * Opens connection `name`. Rule 8: `checkConnectionsConsistency` first and its error ignored (after a WebView reload
 * the native side still holds the connection and createConnection would fail with "already exists"). Rule 9: always
 * `no-encryption`, version 1 (the plugin's own versioning is not used), `readOnly` for the places database.
 *
 * Rule 8a: opens never overlap. The plugin lists a connection as the page's own only after its createConnection has
 * answered, and checkConnectionsConsistency closes every native connection that is not listed: a second open that
 * checked while the first was between createConnection and open closed it ("No available connection for database me",
 * seen on the emulator on the second start, when boot opened the user database beside the places database).
 */
const opening = new WeakMap<object, Promise<unknown>>()

export function openNativeDb(plugin: NativeFacade, name: string, readOnly: boolean): Promise<SqlDb> {
  const before = opening.get(plugin) ?? Promise.resolve()
  const mine = before.then(() => openOne(plugin, name, readOnly))
  opening.set(plugin, mine.then(() => undefined, () => undefined))
  return mine
}

async function openOne(plugin: NativeFacade, name: string, readOnly: boolean): Promise<SqlDb> {
  try {
    await plugin.checkConnectionsConsistency()
  } catch {
    // ignored on purpose (rule 8)
  }
  let conn: NativeConnection
  try {
    conn = await plugin.createConnection(name, false, 'no-encryption', 1, readOnly)
    await conn.open()
  } catch (e) {
    throw new NativeOpenError(name, e)
  }

  let closed = false
  let tail: Promise<unknown> = Promise.resolve()
  const check = (kind: SqlCallKind, sql: string, params: readonly SqlValue[]) => {
    const v = sqlViolations(kind, sql, params)
    if (v.length) throw new SqlRuleViolation(kind, sql, v)
  }
  const ensureOpen = () => {
    if (closed) throw new Error(`${name} is closed`)
  }

  const direct: SqlTx = {
    async all<T extends Row = Row>(sql: string, params: readonly SqlValue[] = []): Promise<T[]> {
      ensureOpen()
      check('all', sql, params)
      const res = await conn.query(sql, [...params])
      // a result with `values` undefined is an empty result (rule 7)
      const rows = (res.values ?? []).filter((v) => !isColumnsRow(v))
      if (rows.length > ROW_LIMIT) throw new RowLimit(sql, rows.length)
      return rows as T[]
    },
    async run(sql: string, params: readonly SqlValue[] = []): Promise<{ changes: number }> {
      ensureOpen()
      check('run', sql, params)
      // the transaction flag is always false (rule 5): transactions are begun and ended by us
      const res = await conn.run(sql, [...params], false)
      return { changes: res.changes?.changes ?? 0 }
    },
    async exec(sql: string): Promise<void> {
      ensureOpen()
      check('exec', sql, [])
      await conn.execute(sql, false)
    },
  }

  function enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = tail.then(fn, fn)
    tail = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  return {
    all: (sql, params) => enqueue(() => direct.all(sql, params)),
    run: (sql, params) => enqueue(() => direct.run(sql, params)),
    exec: (sql) => enqueue(() => direct.exec(sql)),
    transaction<T>(fn: (tx: SqlTx) => Promise<T>): Promise<T> {
      // never a transaction on the read-only places database (rule 9)
      if (readOnly) return Promise.reject(new Error(`${name} is read-only: no transaction`))
      return enqueue(async () => {
        ensureOpen()
        await conn.beginTransaction()
        let live = true
        const dead = () => Promise.reject(new Error('the transaction has ended'))
        const tx: SqlTx = {
          all: (sql, params) => (live ? direct.all(sql, params) : dead()),
          run: (sql, params) => (live ? direct.run(sql, params) : dead()),
          exec: (sql) => (live ? direct.exec(sql) : dead()),
        }
        let result: T
        try {
          result = await fn(tx)
        } catch (e) {
          live = false
          try {
            await conn.rollbackTransaction()
          } catch {
            // the original error is the one to report
          }
          throw e
        }
        live = false
        try {
          await conn.commitTransaction()
        } catch (e) {
          // A COMMIT that cannot be done leaves the connection inside the transaction: roll it back, or every later
          // transaction is refused and every later write is lost into this one.
          try {
            await conn.rollbackTransaction()
          } catch {
            // the error of the commit is the one to report
          }
          throw e
        }
        return result
      })
    },
    async close() {
      await enqueue(async () => {
        if (closed) return
        closed = true
        await conn.close()
        await plugin.closeConnection(name, readOnly)
      })
    },
  }
}
