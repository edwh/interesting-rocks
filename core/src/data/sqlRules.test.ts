import { describe, expect, it } from 'vitest'
import { MAX_BOUND_PARAMS, MAX_ROWS, sqlViolations } from './sqlRules'

describe('the rules that keep the SQLite plugin safe (data.md section 9)', () => {
  it('CU-SQL-01 one statement per call: a semicolon anywhere is refused, a plain statement passes [REQ-05]', () => {
    expect(sqlViolations('run', 'INSERT INTO t VALUES (?)', [1])).toEqual([])
    expect(sqlViolations('run', 'INSERT INTO t VALUES (?); SELECT 1', [1])).toContain('one-statement')
    expect(sqlViolations('exec', 'CREATE TABLE t(a);', [])).toContain('one-statement')
  })

  it('CU-SQL-02 RETURNING, ON CONFLICT, UPSERT and WITH are refused, WITHOUT ROWID is not [REQ-05]', () => {
    expect(sqlViolations('run', 'INSERT INTO t VALUES (?) RETURNING a', [1])).toContain('no-returning')
    expect(sqlViolations('run', 'INSERT INTO t VALUES (?) ON CONFLICT(a) DO NOTHING', [1])).toContain('no-on-conflict')
    expect(sqlViolations('all', 'WITH x AS (SELECT 1) SELECT * FROM x LIMIT 1', [])).toContain('no-cte')
    expect(sqlViolations('exec', 'CREATE TABLE meta(key TEXT PRIMARY KEY NOT NULL) WITHOUT ROWID', [])).toEqual([])
  })

  it('CU-SQL-03 SQL comments are refused [REQ-05]', () => {
    expect(sqlViolations('all', 'SELECT 1 -- hi', [])).toContain('no-comments')
    expect(sqlViolations('all', 'SELECT /* x */ 1', [])).toContain('no-comments')
  })

  it('CU-SQL-04 a text value written into run or all is refused, bound parameters are the way; DDL may carry fixed defaults [REQ-05]', () => {
    expect(sqlViolations('all', "SELECT a FROM t WHERE b = 'x'", [])).toContain('bound-values')
    expect(sqlViolations('run', "UPDATE t SET b = 'x'", [])).toContain('bound-values')
    expect(sqlViolations('exec', "CREATE TABLE t(a TEXT NOT NULL DEFAULT 'local')", [])).toEqual([])
  })

  it('CU-SQL-05 more than 500 bound parameters are refused, 500 pass [REQ-05]', () => {
    expect(sqlViolations('all', 'SELECT 1 LIMIT 1', new Array(500).fill(1))).toEqual([])
    expect(sqlViolations('all', 'SELECT 1 LIMIT 1', new Array(501).fill(1))).toContain('max-params')
    expect(MAX_BOUND_PARAMS).toBe(500)
  })

  it('CU-SQL-06 exec takes no parameters; a parameter that is not null, text or a finite number is refused [REQ-05]', () => {
    expect(sqlViolations('exec', 'PRAGMA query_only = 1', [1])).toContain('exec-no-params')
    expect(sqlViolations('run', 'UPDATE t SET a = ?', [Number.NaN])).toContain('param-type')
    expect(sqlViolations('run', 'UPDATE t SET a = ?', [true as unknown as number])).toContain('param-type')
    expect(sqlViolations('run', 'UPDATE t SET a = ?', [null])).toEqual([])
  })

  it('CU-SQL-07 the row limit is 5,000 [REQ-05]', () => {
    expect(MAX_ROWS).toBe(5000)
  })
})
