import { describe, expect, it } from 'vitest'
import type { SqlDb } from '@rocks/core/ports'
import { ROW_LIMIT, RowLimit, SqlRuleViolation, openWasmDb } from './sqlWasm'
import { loadSqliteForTests } from './testing/loadSqlite'

async function open(o: Parameters<typeof openWasmDb>[1] = {}): Promise<SqlDb & { exportBytes(): Uint8Array }> {
  return openWasmDb(await loadSqliteForTests(), o)
}

describe('SqlDb over sqlite-wasm', () => {
  it('AU-SQL-01 all, run and exec work with bound parameters, NULL binds NULL and run reports the changes (rule 12) [REQ-05]', async () => {
    const db = await open({ strict: true })
    await db.exec('CREATE TABLE t(a INTEGER, b TEXT)')
    expect(await db.run('INSERT INTO t(a, b) VALUES (?, ?)', [1, 'x'])).toEqual({ changes: 1 })
    await db.run('INSERT INTO t(a, b) VALUES (?, ?)', [2, null])
    expect(await db.all('SELECT a, b FROM t ORDER BY a LIMIT 10')).toEqual([{ a: 1, b: 'x' }, { a: 2, b: null }])
    expect(await db.all('SELECT a FROM t WHERE b IS ? LIMIT 10', [null])).toEqual([{ a: 2 }])
    expect(await db.all('SELECT a FROM t WHERE b = ? LIMIT 10', [null])).toEqual([])
    expect(await db.run('UPDATE t SET b = ? WHERE a > ?', ['y', 0])).toEqual({ changes: 2 })
    expect(await db.run('UPDATE t SET b = ? WHERE a > ?', ['y', 99])).toEqual({ changes: 0 })
    expect(await db.all('SELECT 9007199254740991 AS big LIMIT 1')).toEqual([{ big: 9007199254740991 }])
    await db.run('INSERT INTO t(a) VALUES (?)', [1785000000000])
    expect(await db.all('SELECT a FROM t WHERE a > ? LIMIT 1', [10])).toEqual([{ a: 1785000000000 }])
  })

  it('AU-SQL-02 strict mode refuses every call that breaks a rule of section 9 and runs nothing [REQ-05]', async () => {
    const db = await open({ strict: true })
    await db.exec('CREATE TABLE t(a INTEGER PRIMARY KEY, b TEXT)')
    const bad: Array<[string, () => Promise<unknown>]> = [
      ['two statements', () => db.run('INSERT INTO t(a) VALUES (1); INSERT INTO t(a) VALUES (2)')],
      ['returning', () => db.run('INSERT INTO t(a) VALUES (?) RETURNING a', [1])],
      ['on conflict', () => db.run('INSERT INTO t(a) VALUES (?) ON CONFLICT(a) DO NOTHING', [1])],
      ['cte', () => db.all('WITH x AS (SELECT 1 AS y) SELECT y FROM x')],
      ['comment', () => db.all('SELECT 1 -- hi')],
      ['written text', () => db.run("INSERT INTO t(a, b) VALUES (?, 'x')", [1])],
      ['501 parameters', () => db.all('SELECT 1 LIMIT 1', new Array(501).fill(1))],
      ['a boolean', () => db.run('INSERT INTO t(a) VALUES (?)', [true as unknown as number])],
    ]
    for (const [name, call] of bad) await expect(call(), name).rejects.toBeInstanceOf(SqlRuleViolation)
    expect(await db.all('SELECT COUNT(*) AS c FROM t LIMIT 1')).toEqual([{ c: 0 }])
  })

  it('AU-SQL-03 more than 5,000 rows from one read is a RowLimit, with one extra row allowed for the "limit + 1" probe [REQ-05]', async () => {
    const db = await open()
    await db.exec('CREATE TABLE t(a INTEGER)')
    await db.transaction(async (tx) => {
      for (let i = 0; i < ROW_LIMIT + 1; i++) await tx.run('INSERT INTO t(a) VALUES (?)', [i])
    })
    expect(ROW_LIMIT).toBe(5001)
    expect((await db.all('SELECT a FROM t LIMIT 5001')).length).toBe(5001)
    await expect(db.all('SELECT a FROM t')).rejects.toBeInstanceOf(RowLimit)
  })

  it('AU-SQL-04 a transaction commits what it did, rolls back everything when the function throws, and rethrows that error [REQ-05]', async () => {
    const db = await open()
    await db.exec('CREATE TABLE t(a INTEGER PRIMARY KEY)')
    await db.transaction(async (tx) => {
      await tx.run('INSERT INTO t(a) VALUES (?)', [1])
    })
    await expect(
      db.transaction(async (tx) => {
        await tx.run('INSERT INTO t(a) VALUES (?)', [2])
        throw new Error('stop')
      }),
    ).rejects.toThrow('stop')
    await expect(
      db.transaction(async (tx) => {
        await tx.run('INSERT INTO t(a) VALUES (?)', [3])
        await tx.run('INSERT INTO t(a) VALUES (?)', [3]) // primary key clash
      }),
    ).rejects.toThrow()
    expect(await db.all('SELECT a FROM t LIMIT 10')).toEqual([{ a: 1 }])
  })

  it('AU-SQL-04b a COMMIT that fails is rolled back, so the next transaction works and nothing stays half done (data-integrity F4) [REQ-05][REQ-09]', async () => {
    const db = await open({ strict: true })
    await db.exec('CREATE TABLE p(id INTEGER PRIMARY KEY)')
    await db.exec('CREATE TABLE c(a INTEGER, p INTEGER REFERENCES p(id) DEFERRABLE INITIALLY DEFERRED)')
    await db.exec('PRAGMA foreign_keys = ON')
    // A deferred foreign key is checked at COMMIT: the commit fails, as it would for a full disk.
    await expect(db.transaction(async (tx) => void (await tx.run('INSERT INTO c(a, p) VALUES (?, ?)', [1, 99])))).rejects.toThrow(/FOREIGN KEY/)
    await db.transaction(async (tx) => void (await tx.run('INSERT INTO c(a, p) VALUES (?, ?)', [2, null])))
    await db.run('INSERT INTO c(a, p) VALUES (?, ?)', [3, null])
    expect(await db.all('SELECT a FROM c ORDER BY a LIMIT 9')).toEqual([{ a: 2 }, { a: 3 }])
  })

  it('AU-SQL-05 calls on the outer object while a transaction is open wait for it, in order; the tx object is dead after it ends [REQ-05]', async () => {
    const db = await open()
    await db.exec('CREATE TABLE t(a INTEGER)')
    const order: string[] = []
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let leaked!: Parameters<Parameters<SqlDb['transaction']>[0]>[0]
    const tx = db.transaction(async (t) => {
      leaked = t
      await t.run('INSERT INTO t(a) VALUES (?)', [1])
      order.push('tx-inserted')
      await gate
      order.push('tx-done')
    })
    const outer = db.all('SELECT a FROM t LIMIT 10').then((r) => {
      order.push(`outer-saw-${r.length}`)
    })
    await new Promise<void>((r) => queueMicrotask(r))
    await new Promise<void>((r) => queueMicrotask(r))
    expect(order).toEqual(['tx-inserted'])
    release()
    await Promise.all([tx, outer])
    expect(order).toEqual(['tx-inserted', 'tx-done', 'outer-saw-1'])
    await expect(leaked.run('INSERT INTO t(a) VALUES (?)', [2])).rejects.toThrow(/ended/)
  })

  it('AU-SQL-06 onCommit fires after a committed transaction and an autocommit write, not after a read or a rollback [REQ-09]', async () => {
    let n = 0
    const db = await open({ onCommit: () => n++ })
    await db.exec('CREATE TABLE t(a INTEGER)')
    expect(n).toBe(1)
    await db.run('INSERT INTO t(a) VALUES (?)', [1])
    expect(n).toBe(2)
    await db.all('SELECT a FROM t LIMIT 1')
    expect(n).toBe(2)
    await db.transaction(async (tx) => {
      await tx.run('INSERT INTO t(a) VALUES (?)', [2])
      await tx.run('INSERT INTO t(a) VALUES (?)', [3])
    })
    expect(n).toBe(3)
    await db.transaction(async () => {
      throw new Error('x')
    }).catch(() => undefined)
    expect(n).toBe(3)
  })

  it('AU-SQL-07 exportBytes gives a database that opens again with the same rows [REQ-09]', async () => {
    const db = await open()
    await db.exec('CREATE TABLE t(a INTEGER)')
    await db.run('INSERT INTO t(a) VALUES (?)', [42])
    const bytes = db.exportBytes()
    const copy = await open({ bytes })
    expect(await copy.all('SELECT a FROM t LIMIT 5')).toEqual([{ a: 42 }])
    await copy.run('INSERT INTO t(a) VALUES (?)', [43])
    expect((await copy.all('SELECT a FROM t LIMIT 5')).length).toBe(2)
  })

  it('AU-SQL-08 a read-only open refuses writes; a Node Buffer is accepted by copying; garbage bytes are refused [REQ-05]', async () => {
    const db = await open()
    await db.exec('CREATE TABLE t(a INTEGER)')
    const bytes = db.exportBytes()
    const ro = await open({ bytes: Buffer.from(bytes) as unknown as Uint8Array, readOnly: true })
    expect(await ro.all('SELECT COUNT(*) AS c FROM t LIMIT 1')).toEqual([{ c: 0 }])
    await expect(ro.run('INSERT INTO t(a) VALUES (?)', [1])).rejects.toThrow()
    await expect(open({ bytes: new Uint8Array(8192).fill(1), readOnly: true })).rejects.toThrow()
  })

  it('AU-SQL-09 a closed database refuses calls [REQ-05]', async () => {
    const db = await open()
    await db.close()
    await expect(db.all('SELECT 1 LIMIT 1')).rejects.toThrow(/closed/)
    await db.close()
  })
})
