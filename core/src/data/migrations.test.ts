import { describe, expect, it } from 'vitest'
import type { SqlDb, SqlTx, SqlValue } from '../ports/storage'
import { MIGRATIONS, UserDbTooNew, migrateUserDb } from './migrations'
import type { Migration } from './migrations'
import { sqlViolations } from './sqlRules'

/** Records every call and keeps a schema_migrations table in a Map; enough to prove order, grouping and rollback. */
class RecordingDb implements SqlDb {
  log: string[] = []
  applied = new Map<number, string>()
  failOn: string | null = null
  inTx = false
  private tx: SqlTx = {
    all: async (sql: string, params: readonly SqlValue[] = []) => {
      this.log.push(`all ${sql}`)
      void params
      const max = Math.max(0, ...this.applied.keys())
      return [{ m: max }] as never
    },
    run: async (sql: string, params: readonly SqlValue[] = []) => {
      this.log.push(`run ${sql}`)
      if (this.failOn && sql.includes(this.failOn)) throw new Error('boom')
      if (sql.startsWith('INSERT INTO schema_migrations')) this.applied.set(Number(params[0]), String(params[1]))
      return { changes: 1 }
    },
    exec: async (sql: string) => {
      this.log.push(`exec ${sql}`)
      if (this.failOn && sql.includes(this.failOn)) throw new Error('boom')
    },
  }
  all = this.tx.all
  run = this.tx.run
  exec = this.tx.exec
  async transaction<T>(fn: (tx: SqlTx) => Promise<T>): Promise<T> {
    this.log.push('BEGIN')
    const before = new Map(this.applied)
    try {
      const r = await fn(this.tx)
      this.log.push('COMMIT')
      return r
    } catch (e) {
      this.applied = before
      this.log.push('ROLLBACK')
      throw e
    }
  }
  async close(): Promise<void> {}
}

const M: Migration[] = [
  { id: 1, name: 'one', statements: ['CREATE TABLE a(x)', 'CREATE TABLE b(x)'] },
  { id: 2, name: 'two', statements: ['CREATE TABLE c(x)'] },
]

describe('user database migrations', () => {
  it('CU-MIG-01 ids run 1, 2, 3 in order without gaps and every statement obeys the plugin rules [REQ-05]', () => {
    expect(MIGRATIONS.map((m) => m.id)).toEqual(MIGRATIONS.map((_, i) => i + 1))
    for (const m of MIGRATIONS) {
      expect(m.statements.length).toBeGreaterThan(0)
      for (const s of m.statements) expect(sqlViolations('exec', s), s).toEqual([])
    }
  })

  it('CU-MIG-02 a fresh database gets the table of what ran, then each migration in its own transaction with its record [REQ-05]', async () => {
    const db = new RecordingDb()
    const r = await migrateUserDb(db, 1000, M)
    expect(r.applied).toEqual([1, 2])
    expect(db.log[0]).toMatch(/^exec CREATE TABLE IF NOT EXISTS schema_migrations/)
    const txs = db.log.join('\n')
    expect(txs).toMatch(/BEGIN\nexec CREATE TABLE a\(x\)\nexec CREATE TABLE b\(x\)\nrun INSERT INTO schema_migrations[^\n]*\nCOMMIT\nBEGIN\nexec CREATE TABLE c/)
    expect([...db.applied.keys()]).toEqual([1, 2])
  })

  it('CU-MIG-03 running again changes nothing [REQ-05]', async () => {
    const db = new RecordingDb()
    await migrateUserDb(db, 1000, M)
    const before = db.log.length
    const r = await migrateUserDb(db, 2000, M)
    expect(r.applied).toEqual([])
    expect(db.log.slice(before).some((l) => l.startsWith('BEGIN'))).toBe(false)
  })

  it('CU-MIG-04 a database written by a newer app throws UserDbTooNew and writes nothing [REQ-05]', async () => {
    const db = new RecordingDb()
    db.applied.set(5, 'future')
    await expect(migrateUserDb(db, 1, M)).rejects.toBeInstanceOf(UserDbTooNew)
    expect(db.log.some((l) => l.startsWith('BEGIN') || l.startsWith('run'))).toBe(false)
  })

  it('CU-MIG-05 a failing migration rolls back, names its id and leaves the earlier ones applied [REQ-05]', async () => {
    const db = new RecordingDb()
    db.failOn = 'TABLE c'
    await expect(migrateUserDb(db, 1, M)).rejects.toMatchObject({ name: 'MigrationFailed', migrationId: 2 })
    expect([...db.applied.keys()]).toEqual([1])
    expect(db.log).toContain('ROLLBACK')
  })
})
