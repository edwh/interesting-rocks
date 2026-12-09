// What the real server holds, read from its database file (read only; the server keeps writing it) with Node's own SQLite
// (node:sqlite, Node 22.13 and newer), so the browser tests need no sqlite3 program on the machine: CircleCI's image has
// none, and the tests that shelled out to it failed there with "sqlite3: undefined".
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** Each row as the sqlite3 program prints it by default: the columns joined by "|", NULL as nothing. */
export function serverRows(sql: string): string[] {
  const dir = process.env.IR_STATE_DIR ?? ''
  if (dir === '') throw new Error('IR_STATE_DIR is not set: the server the tests started is not known')
  const db = new DatabaseSync(join(dir, 'rocks.db'), { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout = 5000')
    return db
      .prepare(sql)
      .all()
      .map((row) => Object.values(row as Record<string, unknown>).map((v) => (v === null || v === undefined ? '' : String(v))).join('|'))
  } finally {
    db.close()
  }
}
