// Test support: a fake SQLite plugin (the part of @capacitor-community/sqlite the app uses) over sqlite-wasm that
// ENFORCES the rules of data.md section 9 the way the real plugin punishes breaking them: it throws on a second
// statement, RETURNING, ON CONFLICT, a CTE, a written-in text value, more than 500 parameters, a run with the
// transaction flag on, a transaction on a read-only connection, and a createConnection for a name the native side
// still holds after a "WebView reload" unless checkConnectionsConsistency ran first. Every call is logged.
import { sqlViolations } from '@rocks/core/data'
import type { SqlCallKind } from '@rocks/core/data'
import type { SqlValue } from '@rocks/core/ports'
import type { NativeConnection, NativeFacade } from '../nativeDb'
import { openWasmDb } from '../sqlWasm'
import type { Sqlite3Like, WasmDb } from '../sqlWasm'

export interface PluginCall {
  op: string
  name?: string
  sql?: string
  params?: readonly unknown[]
  flag?: boolean
}

class FakeConnection implements NativeConnection {
  private db: WasmDb | null = null
  private inTx = false
  private opened = false
  private readonly owner: FakeSqlitePlugin
  readonly name: string
  readonly readonly: boolean

  constructor(owner: FakeSqlitePlugin, name: string, readonly_: boolean) {
    this.owner = owner
    this.name = name
    this.readonly = readonly_
  }

  async open(): Promise<void> {
    this.owner.log.push({ op: 'open', name: this.name })
    // The real plugin: a connection the native side no longer holds cannot be opened.
    if (!this.owner.holds(this.name, this.readonly)) throw new Error(`Open: No available connection for database ${this.name}`)
    this.db = this.owner.databaseFor(this.name, this.readonly)
    this.opened = true
  }
  async close(): Promise<void> {
    this.owner.log.push({ op: 'close', name: this.name })
    this.opened = false
  }
  private guard(kind: SqlCallKind, sql: string, params: readonly unknown[]): WasmDb {
    if (!this.opened || this.db === null) throw new Error(`fake plugin: ${this.name} is not open`)
    const v = sqlViolations(kind, sql, params as readonly SqlValue[])
    if (v.length) throw new Error(`fake plugin: rule broken (${v.join(', ')}): ${sql.slice(0, 80)}`)
    if (/^\s*(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER)/i.test(sql) && this.readonly) throw new Error(`fake plugin: ${this.name} is read-only`)
    return this.db
  }
  async query(statement: string, values: unknown[] = []): Promise<{ values?: Array<Record<string, unknown>> }> {
    this.owner.log.push({ op: 'query', name: this.name, sql: statement, params: values })
    const db = this.guard('all', statement, values)
    const rows = await db.all(statement, values as SqlValue[])
    // the real plugin gives `values` undefined for an empty result
    return rows.length === 0 ? {} : { values: rows }
  }
  async run(statement: string, values: unknown[] = [], transaction?: boolean): Promise<{ changes?: { changes?: number } }> {
    this.owner.log.push({ op: 'run', name: this.name, sql: statement, params: values, flag: transaction })
    if (transaction !== false) throw new Error('fake plugin: run must be called with the transaction flag false (rule 5)')
    const db = this.guard('run', statement, values)
    return { changes: { changes: (await db.run(statement, values as SqlValue[])).changes } }
  }
  async execute(statements: string, transaction?: boolean): Promise<unknown> {
    this.owner.log.push({ op: 'execute', name: this.name, sql: statements, flag: transaction })
    if (transaction !== false) throw new Error('fake plugin: execute must be called with the transaction flag false (rule 5)')
    const db = this.guard('exec', statements, [])
    await db.exec(statements)
    return { changes: { changes: 0 } }
  }
  async beginTransaction(): Promise<unknown> {
    this.owner.log.push({ op: 'begin', name: this.name })
    if (this.readonly) throw new Error('fake plugin: no transaction on a read-only connection (rule 9)')
    if (this.inTx) throw new Error('fake plugin: a transaction is already open')
    this.inTx = true
    await this.db!.exec('BEGIN')
    return {}
  }
  async commitTransaction(): Promise<unknown> {
    this.owner.log.push({ op: 'commit', name: this.name })
    if (!this.inTx) throw new Error('fake plugin: no transaction to commit')
    const failure = this.owner.failNextCommit
    if (failure !== null) {
      // As SQLite does when a COMMIT cannot be done (disk full, I/O error, busy): the transaction stays open.
      this.owner.failNextCommit = null
      throw failure
    }
    this.inTx = false
    await this.db!.exec('COMMIT')
    return {}
  }
  async rollbackTransaction(): Promise<unknown> {
    this.owner.log.push({ op: 'rollback', name: this.name })
    if (!this.inTx) throw new Error('fake plugin: no transaction to roll back')
    this.inTx = false
    await this.db!.exec('ROLLBACK')
    return {}
  }
}

export class FakeSqlitePlugin implements NativeFacade {
  readonly log: PluginCall[] = []
  /** Called with no arguments: what checkConnectionsConsistency does when set (to throw, for the "ignore its error" rule). */
  consistencyError: Error | null = null
  /** Makes the next commitTransaction throw and leave the transaction open (the failure switch for a COMMIT that cannot be done). */
  failNextCommit: Error | null = null
  private readonly sqlite3: Sqlite3Like
  private readonly files = new Map<string, Uint8Array>()
  private readonly dbs = new Map<string, WasmDb>()
  /** Native connections still held, by name+mode. */
  private readonly held = new Set<string>()
  /** Connections the JavaScript side knows of (cleared by a WebView reload). */
  private known = new Set<string>()

  constructor(sqlite3: Sqlite3Like) {
    this.sqlite3 = sqlite3
  }

  /** Puts a database file in place under a connection name (the places database the installer promoted). */
  install(name: string, bytes: Uint8Array): void {
    this.files.set(name, bytes)
  }

  databaseFor(name: string, readOnly: boolean): WasmDb {
    const key = `${name}:${readOnly ? 'ro' : 'rw'}`
    let db = this.dbs.get(key)
    if (db === undefined) {
      const bytes = this.files.get(name)
      db = openWasmDb(this.sqlite3, { bytes, readOnly: readOnly && bytes !== undefined })
      this.dbs.set(key, db)
    }
    return db
  }

  /** The WebView reloaded: the native side still holds its connections, the JavaScript side forgot them. */
  simulateWebViewReload(): void {
    this.known = new Set()
  }

  async checkConnectionsConsistency(): Promise<unknown> {
    this.log.push({ op: 'checkConnectionsConsistency' })
    if (this.consistencyError) throw this.consistencyError
    // native connections the JS side does not know are closed
    for (const key of [...this.held]) if (!this.known.has(key)) this.held.delete(key)
    return { result: true }
  }

  async createConnection(database: string, encrypted: boolean, mode: string, version: number, readonly: boolean): Promise<NativeConnection> {
    this.log.push({ op: 'createConnection', name: database, params: [encrypted, mode, version, readonly] })
    const key = `${database}:${readonly ? 'ro' : 'rw'}`
    if (this.held.has(key)) throw new Error(`Connection ${database} already exists`)
    this.held.add(key)
    // The JavaScript side lists a connection as its own only once the native call has answered, which takes a
    // trip over the bridge. A checkConnectionsConsistency that arrives in between closes the new connection
    // (seen on the emulator when the user database and the places database were opened at the same time).
    await new Promise<void>((r) => setTimeout(r, 0))
    this.known.add(key)
    return new FakeConnection(this, database, readonly)
  }

  holds(database: string, readonly: boolean): boolean {
    return this.held.has(`${database}:${readonly ? 'ro' : 'rw'}`)
  }

  async closeConnection(database: string, readonly: boolean): Promise<unknown> {
    this.log.push({ op: 'closeConnection', name: database })
    const key = `${database}:${readonly ? 'ro' : 'rw'}`
    this.held.delete(key)
    this.known.delete(key)
    return {}
  }

  /** The user database as bytes, for tests that look at what was persisted. */
  userBytes(): Uint8Array {
    return this.databaseFor('me', false).exportBytes()
  }
}
