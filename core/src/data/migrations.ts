// The user database migrations as data, and the runner (data.md section 6.2, D-DATA-17). The plugin's own versioning
// is not used; our own table records what has run. Forward only. Every statement is run alone, with no comments and
// no trailing semicolon (section 9), so the text here is what the plugin receives.
import type { SqlDb } from '../ports/storage'

export interface Migration {
  id: number
  name: string
  statements: string[]
}

export const MIGRATIONS: readonly Migration[] = [
  {
    id: 1,
    name: 'initial',
    statements: [
      // settings: key is namespaced by owner (data.*, ui.*, alerts.*, account.*); value is JSON text, at most 64 KB
      'CREATE TABLE settings(key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)',
      // epoch values are milliseconds as integers; dates are local calendar dates YYYY-MM-DD; removed 1 is a tombstone
      // kept until pushed; dirty 1 means not yet sent to the account; snap_layer is a layer key, not an idx
      `CREATE TABLE visited(
  place_id TEXT PRIMARY KEY NOT NULL,
  visited_on TEXT NOT NULL,
  snap_name TEXT NOT NULL,
  snap_layer TEXT NOT NULL,
  snap_lat5 INTEGER NOT NULL,
  snap_lon5 INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'local',
  updated_at INTEGER NOT NULL,
  removed INTEGER NOT NULL DEFAULT 0,
  dirty INTEGER NOT NULL DEFAULT 1
)`,
      `CREATE TABLE wishlist(
  place_id TEXT PRIMARY KEY NOT NULL,
  added_on TEXT NOT NULL,
  snap_name TEXT NOT NULL,
  snap_layer TEXT NOT NULL,
  snap_lat5 INTEGER NOT NULL,
  snap_lon5 INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  removed INTEGER NOT NULL DEFAULT 0,
  dirty INTEGER NOT NULL DEFAULT 1
)`,
      `CREATE TABLE reports(
  client_id TEXT PRIMARY KEY NOT NULL,
  place_id TEXT NOT NULL,
  state TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  body TEXT NOT NULL,
  snap_name TEXT NOT NULL,
  snap_layer TEXT NOT NULL,
  snap_lat5 INTEGER NOT NULL,
  snap_lon5 INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER,
  last_error TEXT,
  sent_at INTEGER,
  server_id TEXT
)`,
      'CREATE INDEX reports_state ON reports(state, created_at)',
      'CREATE INDEX reports_place ON reports(place_id, created_at)',
      `CREATE TABLE outbox(
  client_id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL,
  state TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  body TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER,
  last_error TEXT
)`,
      'CREATE INDEX outbox_state ON outbox(state, created_at)',
      'CREATE TABLE community_status(place_id TEXT PRIMARY KEY NOT NULL, body TEXT NOT NULL, fetched_at INTEGER NOT NULL)',
      'CREATE TABLE sync_state(key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)',
      `CREATE TABLE alert_history(
  event_id TEXT PRIMARY KEY NOT NULL,
  place_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  snap_name TEXT NOT NULL,
  snap_layer TEXT NOT NULL,
  data_version TEXT,
  body TEXT
)`,
      'CREATE INDEX alert_history_place ON alert_history(place_id, at)',
      'CREATE INDEX alert_history_at ON alert_history(at)',
      `CREATE TABLE place_links(
  old_id TEXT PRIMARY KEY NOT NULL,
  new_id TEXT NOT NULL,
  how TEXT NOT NULL,
  needs_confirm INTEGER NOT NULL DEFAULT 0,
  data_version TEXT NOT NULL,
  at INTEGER NOT NULL
)`,
      `CREATE TABLE orphans(
  place_id TEXT PRIMARY KEY NOT NULL,
  reason TEXT NOT NULL,
  since_data_version TEXT NOT NULL,
  candidate_id TEXT,
  dismissed INTEGER NOT NULL DEFAULT 0,
  snap_name TEXT NOT NULL,
  snap_layer TEXT NOT NULL,
  snap_lat5 INTEGER NOT NULL,
  snap_lon5 INTEGER NOT NULL,
  at INTEGER NOT NULL
)`,
    ],
  },
  {
    id: 2,
    name: 'accounts',
    statements: [
      // writer: the id of the device that made the mark (api.md D-API-22), so two marks made in the same millisecond are
      // ordered as the server orders them; null for a mark made before this phone knew its device id
      'ALTER TABLE visited ADD COLUMN writer TEXT',
      'ALTER TABLE wishlist ADD COLUMN writer TEXT',
      // the shelf of one account's synced rows put aside when a different account signs in (api.md 17); kind is visited or wishlist
      `CREATE TABLE marks_aside(
  sync_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  place_id TEXT NOT NULL,
  day TEXT NOT NULL,
  snap_name TEXT NOT NULL,
  snap_layer TEXT NOT NULL,
  snap_lat5 INTEGER NOT NULL,
  snap_lon5 INTEGER NOT NULL,
  source TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  writer TEXT,
  PRIMARY KEY(sync_id, kind, place_id)
)`,
    ],
  },
  {
    id: 3,
    name: 'owners',
    statements: [
      // account: the syncId of the account a report or mark was written under (decision I-36); it is sent only under that
      // account. NULL: no account is known (written before this rule); such a row joins the next account that signs in.
      'ALTER TABLE reports ADD COLUMN account TEXT',
      'ALTER TABLE visited ADD COLUMN account TEXT',
      'ALTER TABLE wishlist ADD COLUMN account TEXT',
      // the shelf now also keeps an account's marks and removals not yet sent, so it records both flags
      'ALTER TABLE marks_aside ADD COLUMN removed INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE marks_aside ADD COLUMN dirty INTEGER NOT NULL DEFAULT 0',
      // the accounts whose rows are put aside on this phone, and since when (epoch ms; NULL until the next housekeeping)
      'CREATE TABLE accounts_aside(sync_id TEXT PRIMARY KEY NOT NULL, since INTEGER)',
      // rows already synced, and removals (of a mark the account holds; one must never delete another account's mark), are the
      // account's whose marks the phone holds; a report goes with the same account (the last one signed in here, signed in or
      // not now); marks not yet sent stay with no account and join the next account signed in, as I-25 promised for them
      "UPDATE visited SET account = (SELECT value FROM sync_state WHERE key = 'marks.account' LIMIT 1) WHERE dirty = 0 OR removed = 1",
      "UPDATE wishlist SET account = (SELECT value FROM sync_state WHERE key = 'marks.account' LIMIT 1) WHERE dirty = 0 OR removed = 1",
      "UPDATE reports SET account = (SELECT value FROM sync_state WHERE key = 'marks.account' LIMIT 1)",
      'INSERT OR IGNORE INTO accounts_aside(sync_id, since) SELECT DISTINCT sync_id, NULL FROM marks_aside',
    ],
  },
  {
    id: 4,
    name: 'photos',
    statements: [
      // the person's own photos (photos.md section 3, REQ-22): queued on this phone, sent one at a time under the account they
      // were written under, or learnt of from the server (E30) for a photo sent from another phone. state: waiting, sending,
      // sent, failed, removing, removed. file and thumb name the phone's own copies (PhotoFilesPort); record is the JSON sent
      // as E29's part record, which may hold where the photo was taken, and is cleared when the photo is removed.
      // server_state and reason are the server's last word (pending, accepted, rejected, removed, taken_down, expired).
      `CREATE TABLE my_photos(
  client_id TEXT PRIMARY KEY NOT NULL,
  account TEXT,
  report_client_id TEXT,
  place_id TEXT NOT NULL,
  place_snapshot TEXT NOT NULL,
  file TEXT,
  thumb TEXT,
  record TEXT,
  sha256 TEXT,
  state TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  server_key TEXT,
  server_state TEXT,
  reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`,
      'CREATE INDEX my_photos_state ON my_photos(state, created_at)',
      'CREATE INDEX my_photos_place ON my_photos(place_id, created_at)',
      'CREATE INDEX my_photos_report ON my_photos(report_client_id)',
    ],
  },
  {
    id: 5,
    name: 'photo_credit',
    statements: [
      // the name the server holds a photo's credit under (E30's credit, frozen per photo, photos.md section 7): a photo sent from
      // another phone is credited with it, not with this phone's agreement name. NULL until the server has said.
      'ALTER TABLE my_photos ADD COLUMN credit TEXT',
    ],
  },
  {
    id: 6,
    name: 'my_places',
    statements: [
      // the places the person proposed (new-places.md section 3.1, REQ-23): queued on this phone, sent one at a time under the
      // account they were written under, or learnt of from the server (E40) for one proposed on another phone. state: queued,
      // sending, sent, failed, removing. body is the E39 record as sent (it holds the note and where the phone was). The
      // final columns are the owner's values on accepting; on_map is 1 while the active places database holds 'ir-' ||
      // client_id (the square pin is then not drawn); mark_visited is the day to mark it visited once it is on the map.
      `CREATE TABLE my_places(
  client_id TEXT PRIMARY KEY NOT NULL,
  account TEXT,
  state TEXT NOT NULL,
  body TEXT NOT NULL,
  name TEXT NOT NULL,
  layer TEXT,
  lat5 INTEGER NOT NULL,
  lon5 INTEGER NOT NULL,
  server_state TEXT,
  reason TEXT,
  decided_day TEXT,
  final_name TEXT,
  final_layer TEXT,
  final_lat5 INTEGER,
  final_lon5 INTEGER,
  on_map INTEGER NOT NULL DEFAULT 0,
  mark_visited TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`,
      'CREATE INDEX my_places_account ON my_places(account, created_at)',
    ],
  },
  {
    id: 7,
    name: 'my_comments',
    statements: [
      // the comments the person wrote on places (comments.md section 3.1, REQ-22): queued on this phone, sent one at a time under
      // the account they were written under, or learnt of from the server (E47) for one written on another phone. state: queued,
      // sending, sent, failed, removing; a row the server says is removed is deleted. body is the E45 record as sent (it holds the
      // person's words); place_snapshot is JSON {name, layer, pos}, so the row is listed even if the place leaves the data; text
      // is as sent, then as the server holds it, '' once removed there. server_key marks the own comment in E46's list.
      `CREATE TABLE my_comments(
  client_id TEXT PRIMARY KEY NOT NULL,
  account TEXT,
  state TEXT NOT NULL,
  body TEXT NOT NULL,
  place_id TEXT NOT NULL,
  place_snapshot TEXT NOT NULL,
  text TEXT NOT NULL,
  credit TEXT NOT NULL,
  day TEXT NOT NULL,
  server_key TEXT,
  server_state TEXT,
  reason TEXT,
  decided_day TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`,
      'CREATE INDEX my_comments_account ON my_comments(account, created_at)',
      'CREATE INDEX my_comments_place ON my_comments(place_id, created_at)',
    ],
  },
]

/** The database was written by a newer app: never write to it. */
export class UserDbTooNew extends Error {
  readonly found: number
  readonly known: number
  constructor(found: number, known: number) {
    super(`the user database is at migration ${found}; this app knows up to ${known}`)
    this.name = 'UserDbTooNew'
    this.found = found
    this.known = known
  }
}

/** A migration failed and was rolled back: the database is as it was before it. */
export class MigrationFailed extends Error {
  readonly migrationId: number
  constructor(id: number, cause: unknown) {
    super(`migration ${id} failed: ${cause instanceof Error ? cause.message : String(cause)}`)
    this.name = 'MigrationFailed'
    this.migrationId = id
    this.cause = cause
  }
}

const CREATE_RECORD =
  'CREATE TABLE IF NOT EXISTS schema_migrations(id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)'

/**
 * Brings the user database up to the highest known migration, each in one transaction with its record. Throws
 * UserDbTooNew (before any write) if a newer app wrote it, and MigrationFailed (after a rollback) if one fails.
 */
export async function migrateUserDb(
  db: SqlDb,
  now: number,
  migrations: readonly Migration[] = MIGRATIONS,
): Promise<{ applied: number[]; current: number }> {
  await db.exec(CREATE_RECORD)
  const rows = await db.all<{ m: number | null }>('SELECT COALESCE(MAX(id), 0) AS m FROM schema_migrations LIMIT 1')
  const current = Number(rows[0]?.m ?? 0)
  const highest = migrations.reduce((a, m) => Math.max(a, m.id), 0)
  if (current > highest) throw new UserDbTooNew(current, highest)
  const applied: number[] = []
  for (const m of [...migrations].sort((a, b) => a.id - b.id)) {
    if (m.id <= current) continue
    try {
      await db.transaction(async (tx) => {
        for (const s of m.statements) await tx.exec(s)
        await tx.run('INSERT INTO schema_migrations(id, name, applied_at) VALUES (?, ?, ?)', [m.id, m.name, now])
      })
    } catch (e) {
      throw new MigrationFailed(m.id, e)
    }
    applied.push(m.id)
  }
  return { applied, current: Math.max(current, ...applied) }
}
