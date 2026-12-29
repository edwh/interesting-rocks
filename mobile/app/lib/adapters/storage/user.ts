// UserStore over the SqlDb port (data.md 6 and 8.3): the writable database of what the person made. Visited and
// wishlist rows keep a snapshot of the place and are tombstoned, never deleted, until pushed; every write that
// touches more than one row runs in one transaction; nothing here holds the person's position (REQ-14).
import { migrateUserDb } from '@rocks/core/data'
import type {
  AlertEventRow,
  LinkRow,
  MyCommentPatch,
  MyCommentRow,
  MyPhotoPatch,
  MyPhotoRow,
  MyPlacePatch,
  MyPlaceRow,
  MyRowWhen,
  NewMyCommentRow,
  NewMyPhotoRow,
  NewMyPlaceRow,
  NewOutboxRow,
  NewReportRow,
  OrphanRow,
  OutboxRow,
  PlaceSnap,
  ReportRow,
  Row,
  SqlDb,
  SqlTx,
  SqlValue,
  TrackedPlace,
  UserStore,
  VisitedRow,
  WishRow,
} from '@rocks/core/ports'

const CHUNK = 500
const ID_PAGE = 2000
const MAX_PAGE = 500
const MAX_DIRTY = 200
const MAX_DUE_REPORTS = 20
const MAX_ALERT_ROWS = 200
const MAX_SETTING_CHARS = 64 * 1024
const DATE = /^\d{4}-\d{2}-\d{2}$/

/** sync_state key holding this phone's device id (the app writes it when the device is registered); marks made here carry it as their writer. */
export const DEVICE_ID_KEY = 'device.id'
/** sync_state keys the marks job keeps (core/src/sync/marksJob.ts SYNC_KEYS.cursor) and the account whose rows the clean ones are. */
const CURSOR_KEY = 'marks.cursor'
const OWNER_KEY = 'marks.account'
const THIS_DEVICE = '(SELECT value FROM sync_state WHERE key = ? LIMIT 1)'
/** The account whose marks this phone holds (decision I-36): every mark and removal written here is that account's. */
const OWNER = '(SELECT value FROM sync_state WHERE key = ? LIMIT 1)'
/** A mark row the owner may push or the screens show: the owner's own, or one of no account (made before the rule). */
const OWNERS_ROWS = `(account IS NULL OR account = ${OWNER})`
/**
 * The visit logs kept for later (lib/reports/drafts.ts): settings `reports.draft.<placeId>@<syncId>`, the empty text once
 * dropped. Place ids never hold the mark, so the account is everything after it. Drafts kept by 0.6.0 have no mark and no
 * account and are left alone here (they are claimed by an account first). Parameters, in order: the mark (DRAFT_ACCOUNT); the
 * range and the mark (DRAFT_OF_AN_ACCOUNT).
 */
const DRAFT_MARK = '@'
const DRAFT_FROM = 'reports.draft.'
const DRAFT_TO = 'reports.draft/'
const DRAFT_ACCOUNT = 'substr(key, instr(key, ?) + 1)'
const DRAFT_OF_AN_ACCOUNT = '(key >= ? AND key < ? AND instr(key, ?) > 0 AND length(value) > 0)'

/**
 * The rows of one place, and those written under an id it had before: when a data update gives a place another id the person's
 * mark moves (relink) but what they logged there never changes, so it is found through the link. Two parameters, the id twice.
 */
const AT_PLACE = ' AND (place_id = ? OR place_id IN (SELECT old_id FROM place_links WHERE new_id = ? AND needs_confirm = 0))'

const marks = (n: number): string => new Array(n).fill('?').join(', ')
function chunked<T>(xs: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size))
  return out
}
function limitOf(label: string, v: number, max: number): number {
  if (!Number.isInteger(v) || v < 1 || v > max) throw new RangeError(`${label}: ${v} is not 1 to ${max}`)
  return v
}
function snapOk(s: PlaceSnap): void {
  if (!Number.isInteger(s.lat5) || !Number.isInteger(s.lon5)) throw new RangeError(`snapshot position of ${s.placeId} is not integers of 1e-5 degree`)
  if (s.placeId === '') throw new RangeError('a saved place needs an id')
}
const num = (v: unknown): number => Number(v)
const optNum = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v))
const optStr = (v: unknown): string | null => (v === null || v === undefined ? null : String(v))

function toVisited(r: Row): VisitedRow {
  return {
    placeId: String(r.place_id),
    visitedOn: String(r.visited_on),
    snapName: String(r.snap_name),
    snapLayer: String(r.snap_layer),
    snapLat5: num(r.snap_lat5),
    snapLon5: num(r.snap_lon5),
    source: String(r.source),
    updatedAt: num(r.updated_at),
    removed: num(r.removed) === 1 ? 1 : 0,
    dirty: num(r.dirty) === 1 ? 1 : 0,
    ...writerOf(r),
  }
}
function toWish(r: Row): WishRow {
  return {
    placeId: String(r.place_id),
    addedOn: String(r.added_on),
    snapName: String(r.snap_name),
    snapLayer: String(r.snap_layer),
    snapLat5: num(r.snap_lat5),
    snapLon5: num(r.snap_lon5),
    updatedAt: num(r.updated_at),
    removed: num(r.removed) === 1 ? 1 : 0,
    dirty: num(r.dirty) === 1 ? 1 : 0,
    ...writerOf(r),
  }
}
/** The writer only when the row has one: a mark made before the device id was known has none. */
function writerOf(r: Row): { writer?: string } {
  return r.writer === null || r.writer === undefined ? {} : { writer: String(r.writer) }
}
function toReport(r: Row): ReportRow {
  return {
    clientId: String(r.client_id),
    placeId: String(r.place_id),
    state: String(r.state),
    createdAt: num(r.created_at),
    updatedAt: num(r.updated_at),
    body: String(r.body),
    snapName: String(r.snap_name),
    snapLayer: String(r.snap_layer),
    snapLat5: num(r.snap_lat5),
    snapLon5: num(r.snap_lon5),
    attempts: num(r.attempts),
    nextAttemptAt: optNum(r.next_attempt_at),
    lastError: optStr(r.last_error),
    sentAt: optNum(r.sent_at),
    serverId: optStr(r.server_id),
    account: optStr(r.account),
  }
}
function toMyPlace(r: Row): MyPlaceRow {
  return {
    clientId: String(r.client_id),
    account: optStr(r.account),
    state: String(r.state),
    body: String(r.body),
    name: String(r.name),
    layer: optStr(r.layer),
    lat5: num(r.lat5),
    lon5: num(r.lon5),
    serverState: optStr(r.server_state),
    reason: optStr(r.reason),
    decidedDay: optStr(r.decided_day),
    finalName: optStr(r.final_name),
    finalLayer: optStr(r.final_layer),
    finalLat5: optNum(r.final_lat5),
    finalLon5: optNum(r.final_lon5),
    onMap: num(r.on_map) === 1 ? 1 : 0,
    markVisited: optStr(r.mark_visited),
    attempts: num(r.attempts),
    nextAttemptAt: optNum(r.next_attempt_at),
    lastError: optStr(r.last_error),
    createdAt: num(r.created_at),
    updatedAt: num(r.updated_at),
  }
}
function toMyComment(r: Row): MyCommentRow {
  return {
    clientId: String(r.client_id),
    account: optStr(r.account),
    state: String(r.state),
    body: String(r.body),
    placeId: String(r.place_id),
    placeSnapshot: String(r.place_snapshot),
    text: String(r.text),
    credit: String(r.credit),
    day: String(r.day),
    serverKey: optStr(r.server_key),
    serverState: optStr(r.server_state),
    reason: optStr(r.reason),
    decidedDay: optStr(r.decided_day),
    attempts: num(r.attempts),
    nextAttemptAt: optNum(r.next_attempt_at),
    lastError: optStr(r.last_error),
    createdAt: num(r.created_at),
    updatedAt: num(r.updated_at),
  }
}
function toMyPhoto(r: Row): MyPhotoRow {
  return {
    clientId: String(r.client_id),
    account: optStr(r.account),
    reportClientId: optStr(r.report_client_id),
    placeId: String(r.place_id),
    placeSnapshot: String(r.place_snapshot),
    file: optStr(r.file),
    thumb: optStr(r.thumb),
    record: optStr(r.record),
    sha256: optStr(r.sha256),
    state: String(r.state),
    attempts: num(r.attempts),
    lastError: optStr(r.last_error),
    serverKey: optStr(r.server_key),
    serverState: optStr(r.server_state),
    reason: optStr(r.reason),
    credit: optStr(r.credit),
    createdAt: num(r.created_at),
    updatedAt: num(r.updated_at),
  }
}
function toOutbox(r: Row): OutboxRow {
  return {
    clientId: String(r.client_id),
    kind: String(r.kind),
    state: String(r.state),
    createdAt: num(r.created_at),
    updatedAt: num(r.updated_at),
    body: String(r.body),
    attempts: num(r.attempts),
    nextAttemptAt: optNum(r.next_attempt_at),
    lastError: optStr(r.last_error),
  }
}
function toEvent(r: Row): AlertEventRow {
  return {
    eventId: String(r.event_id),
    placeId: String(r.place_id),
    at: num(r.at),
    kind: String(r.kind),
    snapName: String(r.snap_name),
    snapLayer: String(r.snap_layer),
    dataVersion: optStr(r.data_version),
    body: optStr(r.body),
  }
}
function toOrphan(r: Row): OrphanRow {
  return {
    placeId: String(r.place_id),
    reason: String(r.reason),
    sinceDataVersion: String(r.since_data_version),
    candidateId: optStr(r.candidate_id),
    dismissed: num(r.dismissed) === 1 ? 1 : 0,
    snapName: String(r.snap_name),
    snapLayer: String(r.snap_layer),
    snapLat5: num(r.snap_lat5),
    snapLon5: num(r.snap_lon5),
    at: num(r.at),
  }
}
function toLink(r: Row): LinkRow {
  return { oldId: String(r.old_id), newId: String(r.new_id), how: String(r.how), needsConfirm: num(r.needs_confirm) === 1 ? 1 : 0, dataVersion: String(r.data_version), at: num(r.at) }
}

/** Updatable report columns: the key a caller uses, the column and nothing else (a fixed fragment, never caller text). */
const REPORT_COLUMNS = {
  state: 'state',
  body: 'body',
  attempts: 'attempts',
  nextAttemptAt: 'next_attempt_at',
  lastError: 'last_error',
  sentAt: 'sent_at',
  serverId: 'server_id',
} as const
const MY_PHOTO_COLUMNS = {
  state: 'state',
  attempts: 'attempts',
  lastError: 'last_error',
  serverKey: 'server_key',
  serverState: 'server_state',
  reason: 'reason',
  file: 'file',
  thumb: 'thumb',
  record: 'record',
  credit: 'credit',
} as const
const MY_PLACE_COLUMNS = {
  state: 'state',
  body: 'body',
  name: 'name',
  layer: 'layer',
  lat5: 'lat5',
  lon5: 'lon5',
  serverState: 'server_state',
  reason: 'reason',
  decidedDay: 'decided_day',
  finalName: 'final_name',
  finalLayer: 'final_layer',
  finalLat5: 'final_lat5',
  finalLon5: 'final_lon5',
  onMap: 'on_map',
  markVisited: 'mark_visited',
  attempts: 'attempts',
  nextAttemptAt: 'next_attempt_at',
  lastError: 'last_error',
} as const
const MY_COMMENT_COLUMNS = {
  state: 'state',
  body: 'body',
  text: 'text',
  serverKey: 'server_key',
  serverState: 'server_state',
  reason: 'reason',
  decidedDay: 'decided_day',
  attempts: 'attempts',
  nextAttemptAt: 'next_attempt_at',
  lastError: 'last_error',
} as const
const OUTBOX_COLUMNS = { state: 'state', body: 'body', attempts: 'attempts', nextAttemptAt: 'next_attempt_at', lastError: 'last_error' } as const

function setClause(patch: Record<string, unknown>, columns: Readonly<Record<string, string>>): { sql: string; params: SqlValue[] } {
  const parts: string[] = []
  const params: SqlValue[] = []
  for (const [k, v] of Object.entries(patch)) {
    const col = columns[k]
    if (col === undefined) throw new RangeError(`cannot update "${k}"`)
    if (v === undefined) continue
    parts.push(`${col} = ?`)
    params.push(v as SqlValue)
  }
  return { sql: parts.join(', '), params }
}

/** The WHERE addition of a conditional update or delete of an own row (MyRowWhen); empty without one. */
function whenClause(when: MyRowWhen | undefined): { sql: string; params: SqlValue[] } {
  if (when === undefined) return { sql: '', params: [] }
  if (when.attempts === undefined) return { sql: ' AND state = ?', params: [when.state] }
  return { sql: ' AND state = ? AND attempts = ?', params: [when.state, when.attempts] }
}

type Marks = 'visited' | 'wishlist'

/** Opens the user database that is already open on `db`: runs the migrations, then returns the store. */
export async function openUserStore(db: SqlDb, now: number): Promise<UserStoreWithWipe> {
  await migrateUserDb(db, now)
  return new SqlUserStore(db)
}

/** A UserStore that can also be emptied (the developer corner's reset; the migrations and their record stay). */
export type UserStoreWithWipe = UserStore & { wipeAll(): Promise<void> }

class SqlUserStore implements UserStoreWithWipe {
  private readonly db: SqlDb
  constructor(db: SqlDb) {
    this.db = db
  }

  // ---- visited and wishlist --------------------------------------------------------------------------------

  private async ids(table: Marks): Promise<Set<string>> {
    const out = new Set<string>()
    let after = ''
    for (;;) {
      const rows = await this.db.all<{ place_id: string }>(`SELECT place_id FROM ${table} WHERE removed = 0 AND place_id > ? ORDER BY place_id LIMIT ${ID_PAGE}`, [after])
      for (const r of rows) out.add(String(r.place_id))
      if (rows.length < ID_PAGE) return out
      after = String(rows[rows.length - 1]!.place_id)
    }
  }
  visitedIds(): Promise<Set<string>> {
    return this.ids('visited')
  }
  wishlistIds(): Promise<Set<string>> {
    return this.ids('wishlist')
  }

  async visitedPage(limit: number, offset: number): Promise<VisitedRow[]> {
    return (await this.db.all('SELECT * FROM visited WHERE removed = 0 ORDER BY visited_on DESC, place_id LIMIT ? OFFSET ?', [limitOf('visitedPage', limit, MAX_PAGE), offset])).map(toVisited)
  }
  async wishlistPage(limit: number, offset: number): Promise<WishRow[]> {
    return (await this.db.all('SELECT * FROM wishlist WHERE removed = 0 ORDER BY added_on DESC, place_id LIMIT ? OFFSET ?', [limitOf('wishlistPage', limit, MAX_PAGE), offset])).map(toWish)
  }

  async setVisited(snap: PlaceSnap, on: string, source: string, now: number, account?: string): Promise<void> {
    snapOk(snap)
    if (!DATE.test(on)) throw new RangeError(`the visited date "${on}" is not YYYY-MM-DD`)
    if (account !== undefined && account === '') throw new RangeError('the account of a visited mark is empty')
    await this.db.run(
      `INSERT OR REPLACE INTO visited(place_id, visited_on, snap_name, snap_layer, snap_lat5, snap_lon5, source, updated_at, removed, dirty, writer, account) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ${THIS_DEVICE}, ${account === undefined ? OWNER : '?'})`,
      [snap.placeId, on, snap.name, snap.layer, snap.lat5, snap.lon5, source, now, DEVICE_ID_KEY, account === undefined ? OWNER_KEY : account],
    )
  }
  async setWishlist(snap: PlaceSnap, on: string, now: number): Promise<void> {
    snapOk(snap)
    if (!DATE.test(on)) throw new RangeError(`the wishlist date "${on}" is not YYYY-MM-DD`)
    await this.db.run(
      `INSERT OR REPLACE INTO wishlist(place_id, added_on, snap_name, snap_layer, snap_lat5, snap_lon5, updated_at, removed, dirty, writer, account) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, ${THIS_DEVICE}, ${OWNER})`,
      [snap.placeId, on, snap.name, snap.layer, snap.lat5, snap.lon5, now, DEVICE_ID_KEY, OWNER_KEY],
    )
  }
  async clearVisited(placeId: string, now: number): Promise<void> {
    await this.db.run(`UPDATE visited SET removed = 1, dirty = 1, updated_at = MAX(?, updated_at + 1), writer = ${THIS_DEVICE}, account = ${OWNER} WHERE place_id = ? AND removed = 0`, [now, DEVICE_ID_KEY, OWNER_KEY, placeId])
  }
  async clearWishlist(placeId: string, now: number): Promise<void> {
    await this.db.run(`UPDATE wishlist SET removed = 1, dirty = 1, updated_at = MAX(?, updated_at + 1), writer = ${THIS_DEVICE}, account = ${OWNER} WHERE place_id = ? AND removed = 0`, [now, DEVICE_ID_KEY, OWNER_KEY, placeId])
  }
  /** Only the owner's rows and rows of no account are pushed: another account's never go out under this one. */
  async dirtyVisited(limit: number): Promise<VisitedRow[]> {
    return (await this.db.all(`SELECT * FROM visited WHERE dirty = 1 AND ${OWNERS_ROWS} ORDER BY updated_at, place_id LIMIT ?`, [OWNER_KEY, limitOf('dirtyVisited', limit, MAX_DIRTY)])).map(toVisited)
  }
  async dirtyWishlist(limit: number): Promise<WishRow[]> {
    return (await this.db.all(`SELECT * FROM wishlist WHERE dirty = 1 AND ${OWNERS_ROWS} ORDER BY updated_at, place_id LIMIT ?`, [OWNER_KEY, limitOf('dirtyWishlist', limit, MAX_DIRTY)])).map(toWish)
  }

  private async pushed(table: Marks, placeIds: readonly string[], upTo: number): Promise<void> {
    await this.db.transaction(async (tx) => {
      for (const part of chunked(placeIds, CHUNK - 1)) {
        await tx.run(`UPDATE ${table} SET dirty = 0 WHERE updated_at <= ? AND place_id IN (${marks(part.length)})`, [upTo, ...part])
      }
      await tx.run(`DELETE FROM ${table} WHERE removed = 1 AND dirty = 0`)
    })
  }
  markVisitedPushed(placeIds: readonly string[], upTo: number): Promise<void> {
    return this.pushed('visited', placeIds, upTo)
  }
  markWishlistPushed(placeIds: readonly string[], upTo: number): Promise<void> {
    return this.pushed('wishlist', placeIds, upTo)
  }
  private async restamp(table: Marks, placeId: string, from: number, to: number): Promise<void> {
    await this.db.run(`UPDATE ${table} SET updated_at = ? WHERE place_id = ? AND updated_at = ? AND dirty = 1`, [to, placeId, from])
  }
  restampVisited(placeId: string, from: number, to: number): Promise<void> {
    return this.restamp('visited', placeId, from, to)
  }
  restampWishlist(placeId: string, from: number, to: number): Promise<void> {
    return this.restamp('wishlist', placeId, from, to)
  }

  /** Remote rows win only where they are newer; a remote removal that wins leaves no tombstone (it is already clean). */
  private async applyRemote(table: Marks, rows: ReadonlyArray<VisitedRow | WishRow>): Promise<void> {
    await this.db.transaction(async (tx) => {
      for (const r of rows) {
        const local = await tx.all<{ updated_at: number; writer: string | null }>(`SELECT updated_at, writer FROM ${table} WHERE place_id = ? LIMIT 1`, [r.placeId])
        if (local[0] !== undefined) {
          // The server's order: the person's clock, then the writing device as bytes. A local mark whose writer was never
          // known (made before the device id was) counts as the smallest writer, so an equal moment yields to the remote row.
          const at = num(local[0].updated_at)
          const lw = local[0].writer === null ? '' : String(local[0].writer)
          if (at > r.updatedAt || (at === r.updatedAt && lw >= (r.writer ?? ''))) continue
        }
        if (r.removed === 1) {
          await tx.run(`DELETE FROM ${table} WHERE place_id = ?`, [r.placeId])
          continue
        }
        if (table === 'visited') {
          const v = r as VisitedRow
          await tx.run(
            `INSERT OR REPLACE INTO visited(place_id, visited_on, snap_name, snap_layer, snap_lat5, snap_lon5, source, updated_at, removed, dirty, writer, account) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ${OWNER})`,
            [v.placeId, v.visitedOn, v.snapName, v.snapLayer, v.snapLat5, v.snapLon5, v.source, v.updatedAt, v.writer ?? null, OWNER_KEY],
          )
        } else {
          const w = r as WishRow
          await tx.run(
            `INSERT OR REPLACE INTO wishlist(place_id, added_on, snap_name, snap_layer, snap_lat5, snap_lon5, updated_at, removed, dirty, writer, account) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ${OWNER})`,
            [w.placeId, w.addedOn, w.snapName, w.snapLayer, w.snapLat5, w.snapLon5, w.updatedAt, w.writer ?? null, OWNER_KEY],
          )
        }
      }
    })
  }
  applyRemoteVisited(rows: readonly VisitedRow[]): Promise<void> {
    return this.applyRemote('visited', rows)
  }
  applyRemoteWishlist(rows: readonly WishRow[]): Promise<void> {
    return this.applyRemote('wishlist', rows)
  }

  // ---- marks and accounts (api.md 17) -----------------------------------------------------------------------

  async setAsideMarks(syncId: string): Promise<number> {
    // The account's own rows, sent or not (a removal not yet sent too), and synced rows of no account (made before I-36).
    const its = '(account = ? OR (account IS NULL AND dirty = 0))'
    return this.db.transaction(async (tx) => {
      const v = await tx.run(
        `INSERT OR REPLACE INTO marks_aside(sync_id, kind, place_id, day, snap_name, snap_layer, snap_lat5, snap_lon5, source, updated_at, writer, removed, dirty) SELECT ?, ?, place_id, visited_on, snap_name, snap_layer, snap_lat5, snap_lon5, source, updated_at, writer, removed, dirty FROM visited WHERE ${its} AND (removed = 0 OR dirty = 1)`,
        [syncId, 'visited', syncId],
      )
      const w = await tx.run(
        `INSERT OR REPLACE INTO marks_aside(sync_id, kind, place_id, day, snap_name, snap_layer, snap_lat5, snap_lon5, source, updated_at, writer, removed, dirty) SELECT ?, ?, place_id, added_on, snap_name, snap_layer, snap_lat5, snap_lon5, ?, updated_at, writer, removed, dirty FROM wishlist WHERE ${its} AND (removed = 0 OR dirty = 1)`,
        [syncId, 'wishlist', 'local', syncId],
      )
      await tx.run(`DELETE FROM visited WHERE ${its}`, [syncId])
      await tx.run(`DELETE FROM wishlist WHERE ${its}`, [syncId])
      await tx.run('INSERT OR IGNORE INTO accounts_aside(sync_id, since) VALUES (?, NULL)', [syncId])
      await tx.run('DELETE FROM sync_state WHERE key IN (?, ?)', [CURSOR_KEY, OWNER_KEY])
      return v.changes + w.changes
    })
  }

  async restoreAsideMarks(syncId: string): Promise<number> {
    return this.db.transaction(async (tx) => {
      const v = await tx.run(
        'INSERT OR IGNORE INTO visited(place_id, visited_on, snap_name, snap_layer, snap_lat5, snap_lon5, source, updated_at, removed, dirty, writer, account) SELECT place_id, day, snap_name, snap_layer, snap_lat5, snap_lon5, source, updated_at, removed, 1, writer, sync_id FROM marks_aside WHERE sync_id = ? AND kind = ?',
        [syncId, 'visited'],
      )
      const w = await tx.run(
        'INSERT OR IGNORE INTO wishlist(place_id, added_on, snap_name, snap_layer, snap_lat5, snap_lon5, updated_at, removed, dirty, writer, account) SELECT place_id, day, snap_name, snap_layer, snap_lat5, snap_lon5, updated_at, removed, 1, writer, sync_id FROM marks_aside WHERE sync_id = ? AND kind = ?',
        [syncId, 'wishlist'],
      )
      await tx.run('DELETE FROM marks_aside WHERE sync_id = ?', [syncId])
      await tx.run('DELETE FROM accounts_aside WHERE sync_id = ?', [syncId])
      return v.changes + w.changes
    })
  }

  async claimMarks(syncId: string): Promise<number> {
    return this.db.transaction(async (tx) => {
      const v = await tx.run('UPDATE visited SET account = ? WHERE account IS NULL', [syncId])
      const w = await tx.run('UPDATE wishlist SET account = ? WHERE account IS NULL', [syncId])
      return v.changes + w.changes
    })
  }

  async detachMarks(o: { clear: boolean }): Promise<void> {
    await this.db.transaction(async (tx) => {
      if (o.clear) {
        await tx.run('DELETE FROM visited')
        await tx.run('DELETE FROM wishlist')
      } else {
        for (const table of ['visited', 'wishlist'] as const) {
          await tx.run(`DELETE FROM ${table} WHERE removed = 1`)
          await tx.run(`UPDATE ${table} SET dirty = 1, account = NULL`)
        }
      }
      // Other accounts' shelves are other people's marks: they stay for their own accounts (and go by pruneAside).
      await tx.run('DELETE FROM sync_state WHERE key IN (?, ?)', [CURSOR_KEY, OWNER_KEY])
    })
  }

  async pruneAside(now: number, maxAgeMs: number): Promise<number> {
    return this.db.transaction(async (tx) => {
      // Every account with rows here that is not the owner is put aside; note since when, the first time it is seen.
      await tx.run(`INSERT OR IGNORE INTO accounts_aside(sync_id, since) SELECT DISTINCT sync_id, ? FROM marks_aside WHERE sync_id IS NOT ${OWNER}`, [now, OWNER_KEY])
      await tx.run(`INSERT OR IGNORE INTO accounts_aside(sync_id, since) SELECT DISTINCT account, ? FROM reports WHERE account IS NOT NULL AND account IS NOT ${OWNER}`, [now, OWNER_KEY])
      await tx.run(`INSERT OR IGNORE INTO accounts_aside(sync_id, since) SELECT DISTINCT account, ? FROM my_photos WHERE account IS NOT ${OWNER}`, [now, OWNER_KEY])
      await tx.run(`INSERT OR IGNORE INTO accounts_aside(sync_id, since) SELECT DISTINCT account, ? FROM my_places WHERE account IS NOT NULL AND account IS NOT ${OWNER}`, [now, OWNER_KEY])
      await tx.run(`INSERT OR IGNORE INTO accounts_aside(sync_id, since) SELECT DISTINCT account, ? FROM my_comments WHERE account IS NOT NULL AND account IS NOT ${OWNER}`, [now, OWNER_KEY])
      // a visit log kept for later is its account's too (review 4, A3): the account is the part of its key after the mark
      await tx.run(
        `INSERT OR IGNORE INTO accounts_aside(sync_id, since) SELECT DISTINCT ${DRAFT_ACCOUNT}, ? FROM settings WHERE ${DRAFT_OF_AN_ACCOUNT} AND ${DRAFT_ACCOUNT} IS NOT ${OWNER}`,
        [DRAFT_MARK, now, DRAFT_FROM, DRAFT_TO, DRAFT_MARK, DRAFT_MARK, OWNER_KEY],
      )
      await tx.run('UPDATE accounts_aside SET since = ? WHERE since IS NULL', [now])
      await tx.run(`DELETE FROM accounts_aside WHERE sync_id IS ${OWNER}`, [OWNER_KEY])
      const old = await tx.all<{ sync_id: string }>('SELECT sync_id FROM accounts_aside WHERE since <= ? ORDER BY sync_id LIMIT 500', [now - maxAgeMs])
      for (const r of old) {
        const id = String(r.sync_id)
        // ...and nor is a visit removal still waiting to be sent: it may be what takes a shared visit page down (I-79)
        await tx.run('DELETE FROM marks_aside WHERE sync_id = ? AND NOT (kind = ? AND removed = 1 AND dirty = 1)', [id, 'visited'])
        await tx.run('DELETE FROM reports WHERE account = ?', [id])
        // the photos' files go after, by PhotoOutbox.sweepFiles (a file is not a row of this database)
        // A removal still waiting to be sent is never dropped (decision I-79): it stays for its account, and the next prune
        // finds the account again and starts its 90 days afresh.
        await tx.run('DELETE FROM my_photos WHERE account = ? AND state <> ?', [id, 'removing'])
        await tx.run('DELETE FROM my_places WHERE account = ? AND state <> ?', [id, 'removing'])
        await tx.run('DELETE FROM my_comments WHERE account = ? AND state <> ?', [id, 'removing'])
        // its kept drafts are emptied (the settings table has no delete); their photo files go by PhotoOutbox.sweepFiles
        await tx.run(`UPDATE settings SET value = ? WHERE ${DRAFT_OF_AN_ACCOUNT} AND ${DRAFT_ACCOUNT} = ?`, ['', DRAFT_FROM, DRAFT_TO, DRAFT_MARK, DRAFT_MARK, id])
        await tx.run('DELETE FROM accounts_aside WHERE sync_id = ?', [id])
      }
      return old.length
    })
  }

  // ---- reports and outbox -----------------------------------------------------------------------------------

  async insertReport(r: NewReportRow): Promise<void> {
    snapOk({ placeId: r.placeId, name: r.snapName, layer: r.snapLayer, lat5: r.snapLat5, lon5: r.snapLon5 })
    await this.db.run(
      'INSERT INTO reports(client_id, place_id, state, created_at, updated_at, body, snap_name, snap_layer, snap_lat5, snap_lon5, account) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [r.clientId, r.placeId, r.state, r.createdAt, r.createdAt, r.body, r.snapName, r.snapLayer, r.snapLat5, r.snapLon5, r.account ?? null],
    )
  }
  async getReport(clientId: string): Promise<ReportRow | null> {
    const rows = await this.db.all('SELECT * FROM reports WHERE client_id = ? LIMIT 1', [clientId])
    return rows[0] === undefined ? null : toReport(rows[0])
  }
  async listReports(o: { placeId?: string; states?: readonly string[]; limit: number; account?: string | null }): Promise<ReportRow[]> {
    const limit = limitOf('listReports', o.limit, MAX_PAGE)
    let sql = 'SELECT * FROM reports WHERE 1 = 1'
    const params: SqlValue[] = []
    if (o.placeId !== undefined) {
      sql += AT_PLACE
      params.push(o.placeId, o.placeId)
    }
    if (o.states !== undefined) {
      if (o.states.length === 0) return []
      sql += ` AND state IN (${marks(o.states.length)})`
      params.push(...o.states)
    }
    if (o.account !== undefined) {
      // One account's reports (and those of no account); null is the account whose marks the phone holds, the last signed in.
      sql += o.account === null ? ` AND ${OWNERS_ROWS}` : ' AND (account IS NULL OR account = ?)'
      params.push(o.account === null ? OWNER_KEY : o.account)
    }
    return (await this.db.all(`${sql} ORDER BY created_at DESC, client_id LIMIT ?`, [...params, limit])).map(toReport)
  }
  async dueReports(now: number, limit: number, account?: string): Promise<ReportRow[]> {
    const mine = account === undefined ? '' : ' AND (account IS NULL OR account = ?)'
    return (
      await this.db.all(`SELECT * FROM reports WHERE state = ? AND (next_attempt_at IS NULL OR next_attempt_at <= ?)${mine} ORDER BY created_at, client_id LIMIT ?`, [
        'queued',
        now,
        ...(account === undefined ? [] : [account]),
        limitOf('dueReports', limit, MAX_DUE_REPORTS),
      ])
    ).map(toReport)
  }
  async claimReports(account: string): Promise<number> {
    return (await this.db.run('UPDATE reports SET account = ? WHERE account IS NULL', [account])).changes
  }
  async updateReport(clientId: string, patch: Parameters<UserStore['updateReport']>[1], now: number): Promise<void> {
    const s = setClause(patch, REPORT_COLUMNS)
    await this.db.run(`UPDATE reports SET ${s.sql === '' ? '' : `${s.sql}, `}updated_at = ? WHERE client_id = ?`, [...s.params, now, clientId])
  }
  async deleteReport(clientId: string): Promise<void> {
    await this.db.run('DELETE FROM reports WHERE client_id = ? AND state IN (?, ?)', [clientId, 'draft', 'withdrawn'])
  }

  // ---- the person's own photos (migration 4, photos.md section 3) ------------------------------------------

  async insertMyPhoto(r: NewMyPhotoRow): Promise<void> {
    if (r.account === null || r.account === '') throw new RangeError('a photo is written only under a signed-in account')
    if (r.placeId === '') throw new RangeError('a photo needs a place')
    await this.db.run(
      'INSERT INTO my_photos(client_id, account, report_client_id, place_id, place_snapshot, file, record, sha256, state, server_key, server_state, reason, credit, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [r.clientId, r.account, r.reportClientId, r.placeId, r.placeSnapshot, r.file, r.record, r.sha256, r.state, r.serverKey ?? null, r.serverState ?? null, r.reason ?? null, r.credit ?? null, r.createdAt, r.createdAt],
    )
  }
  async getMyPhoto(clientId: string): Promise<MyPhotoRow | null> {
    const rows = await this.db.all('SELECT * FROM my_photos WHERE client_id = ? LIMIT 1', [clientId])
    return rows[0] === undefined ? null : toMyPhoto(rows[0])
  }
  async listMyPhotos(o: { account?: string; placeId?: string; reportClientId?: string; states?: readonly string[]; limit: number }): Promise<MyPhotoRow[]> {
    const limit = limitOf('listMyPhotos', o.limit, MAX_PAGE)
    let sql = 'SELECT * FROM my_photos WHERE 1 = 1'
    const params: SqlValue[] = []
    for (const [col, v] of [['account', o.account], ['report_client_id', o.reportClientId]] as const) {
      if (v === undefined) continue
      sql += ` AND ${col} = ?`
      params.push(v)
    }
    if (o.placeId !== undefined) {
      sql += AT_PLACE
      params.push(o.placeId, o.placeId)
    }
    if (o.states !== undefined) {
      if (o.states.length === 0) return []
      sql += ` AND state IN (${marks(o.states.length)})`
      params.push(...o.states)
    }
    return (await this.db.all(`${sql} ORDER BY created_at DESC, client_id LIMIT ?`, [...params, limit])).map(toMyPhoto)
  }
  async nextMyPhotoToSend(account: string): Promise<MyPhotoRow | null> {
    // Its visit log has left the phone (sent, failed or withdrawn) or is not here at all: a photo never goes ahead of its report.
    const rows = await this.db.all(
      `SELECT p.* FROM my_photos p LEFT JOIN reports r ON r.client_id = p.report_client_id
       WHERE p.state = ? AND p.account = ? AND (p.report_client_id IS NULL OR r.client_id IS NULL OR r.state IN (?, ?, ?))
       ORDER BY p.created_at, p.client_id LIMIT 1`,
      ['waiting', account, 'sent', 'failed', 'withdrawn'],
    )
    return rows[0] === undefined ? null : toMyPhoto(rows[0])
  }
  async updateMyPhoto(clientId: string, patch: MyPhotoPatch, now: number, when?: MyRowWhen): Promise<boolean> {
    const s = setClause(patch, MY_PHOTO_COLUMNS)
    const w = whenClause(when)
    return (await this.db.run(`UPDATE my_photos SET ${s.sql === '' ? '' : `${s.sql}, `}updated_at = ? WHERE client_id = ?${w.sql}`, [...s.params, now, clientId, ...w.params])).changes > 0
  }
  async deleteMyPhoto(clientId: string, when?: MyRowWhen): Promise<boolean> {
    const w = whenClause(when)
    return (await this.db.run(`DELETE FROM my_photos WHERE client_id = ?${w.sql}`, [clientId, ...w.params])).changes > 0
  }

  // ---- the places the person proposed (migration 6, new-places.md section 3.1) ------------------------------

  async insertMyPlace(r: NewMyPlaceRow): Promise<void> {
    if (r.account === null || r.account === '') throw new RangeError('a place is proposed only under a signed-in account')
    if (!Number.isInteger(r.lat5) || !Number.isInteger(r.lon5)) throw new RangeError('the position of a proposed place is not integers of 1e-5 degree')
    await this.db.run(
      `INSERT INTO my_places(client_id, account, state, body, name, layer, lat5, lon5, server_state, reason, decided_day, final_name, final_layer, final_lat5, final_lon5, on_map, mark_visited, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        r.clientId, r.account, r.state, r.body, r.name, r.layer, r.lat5, r.lon5,
        r.serverState ?? null, r.reason ?? null, r.decidedDay ?? null, r.finalName ?? null, r.finalLayer ?? null, r.finalLat5 ?? null, r.finalLon5 ?? null,
        r.onMap ?? 0, r.markVisited ?? null, r.createdAt, r.createdAt,
      ],
    )
  }
  async getMyPlace(clientId: string): Promise<MyPlaceRow | null> {
    const rows = await this.db.all('SELECT * FROM my_places WHERE client_id = ? LIMIT 1', [clientId])
    return rows[0] === undefined ? null : toMyPlace(rows[0])
  }
  async listMyPlaces(o: { account?: string | null; states?: readonly string[]; limit: number }): Promise<MyPlaceRow[]> {
    const limit = limitOf('listMyPlaces', o.limit, MAX_PAGE)
    let sql = 'SELECT * FROM my_places WHERE 1 = 1'
    const params: SqlValue[] = []
    if (o.account === null) {
      // signed out: the last account's (the one whose marks this phone holds), none when there is none
      sql += ` AND account = ${OWNER}`
      params.push(OWNER_KEY)
    } else if (o.account !== undefined) {
      sql += ' AND account = ?'
      params.push(o.account)
    }
    if (o.states !== undefined) {
      if (o.states.length === 0) return []
      sql += ` AND state IN (${marks(o.states.length)})`
      params.push(...o.states)
    }
    return (await this.db.all(`${sql} ORDER BY created_at DESC, client_id LIMIT ?`, [...params, limit])).map(toMyPlace)
  }
  async nextMyPlaceToSend(account: string, now: number): Promise<MyPlaceRow | null> {
    const rows = await this.db.all(
      'SELECT * FROM my_places WHERE state = ? AND account = ? AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY created_at, client_id LIMIT 1',
      ['queued', account, now],
    )
    return rows[0] === undefined ? null : toMyPlace(rows[0])
  }
  async updateMyPlace(clientId: string, patch: MyPlacePatch, now: number, when?: MyRowWhen): Promise<boolean> {
    const s = setClause(patch, MY_PLACE_COLUMNS)
    const w = whenClause(when)
    return (await this.db.run(`UPDATE my_places SET ${s.sql === '' ? '' : `${s.sql}, `}updated_at = ? WHERE client_id = ?${w.sql}`, [...s.params, now, clientId, ...w.params])).changes > 0
  }
  async deleteMyPlace(clientId: string, when?: MyRowWhen): Promise<boolean> {
    const w = whenClause(when)
    return (await this.db.run(`DELETE FROM my_places WHERE client_id = ?${w.sql}`, [clientId, ...w.params])).changes > 0
  }

  // ---- the person's own comments (migration 7, comments.md section 3.1) --------------------------------------

  async insertMyComment(r: NewMyCommentRow): Promise<void> {
    if (r.account === null || r.account === '') throw new RangeError('a comment is written only under a signed-in account')
    if (r.placeId === '') throw new RangeError('a comment needs a place')
    await this.db.run(
      `INSERT INTO my_comments(client_id, account, state, body, place_id, place_snapshot, text, credit, day, server_key, server_state, reason, decided_day, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        r.clientId, r.account, r.state, r.body, r.placeId, r.placeSnapshot, r.text, r.credit, r.day,
        r.serverKey ?? null, r.serverState ?? null, r.reason ?? null, r.decidedDay ?? null, r.createdAt, r.createdAt,
      ],
    )
  }
  async getMyComment(clientId: string): Promise<MyCommentRow | null> {
    const rows = await this.db.all('SELECT * FROM my_comments WHERE client_id = ? LIMIT 1', [clientId])
    return rows[0] === undefined ? null : toMyComment(rows[0])
  }
  async listMyComments(o: { account?: string | null; placeId?: string; states?: readonly string[]; limit: number }): Promise<MyCommentRow[]> {
    const limit = limitOf('listMyComments', o.limit, MAX_PAGE)
    let sql = 'SELECT * FROM my_comments WHERE 1 = 1'
    const params: SqlValue[] = []
    if (o.account === null) {
      // signed out: the last account's (the one whose marks this phone holds), none when there is none
      sql += ` AND account = ${OWNER}`
      params.push(OWNER_KEY)
    } else if (o.account !== undefined) {
      sql += ' AND account = ?'
      params.push(o.account)
    }
    if (o.placeId !== undefined) {
      sql += AT_PLACE
      params.push(o.placeId, o.placeId)
    }
    if (o.states !== undefined) {
      if (o.states.length === 0) return []
      sql += ` AND state IN (${marks(o.states.length)})`
      params.push(...o.states)
    }
    return (await this.db.all(`${sql} ORDER BY created_at DESC, client_id LIMIT ?`, [...params, limit])).map(toMyComment)
  }
  async nextMyCommentToSend(account: string, now: number): Promise<MyCommentRow | null> {
    const rows = await this.db.all(
      'SELECT * FROM my_comments WHERE state = ? AND account = ? AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY created_at, client_id LIMIT 1',
      ['queued', account, now],
    )
    return rows[0] === undefined ? null : toMyComment(rows[0])
  }
  async updateMyComment(clientId: string, patch: MyCommentPatch, now: number, when?: MyRowWhen): Promise<boolean> {
    const s = setClause(patch, MY_COMMENT_COLUMNS)
    const w = whenClause(when)
    return (await this.db.run(`UPDATE my_comments SET ${s.sql === '' ? '' : `${s.sql}, `}updated_at = ? WHERE client_id = ?${w.sql}`, [...s.params, now, clientId, ...w.params])).changes > 0
  }
  async deleteMyComment(clientId: string, when?: MyRowWhen): Promise<boolean> {
    const w = whenClause(when)
    return (await this.db.run(`DELETE FROM my_comments WHERE client_id = ?${w.sql}`, [clientId, ...w.params])).changes > 0
  }

  async insertOutbox(o: NewOutboxRow): Promise<void> {
    await this.db.run('INSERT INTO outbox(client_id, kind, state, created_at, updated_at, body) VALUES (?, ?, ?, ?, ?, ?)', [o.clientId, o.kind, o.state, o.createdAt, o.createdAt, o.body])
  }
  async dueOutbox(now: number, limit: number): Promise<OutboxRow[]> {
    return (
      await this.db.all('SELECT * FROM outbox WHERE state = ? AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY created_at, client_id LIMIT ?', [
        'queued',
        now,
        limitOf('dueOutbox', limit, MAX_DUE_REPORTS),
      ])
    ).map(toOutbox)
  }
  async updateOutbox(clientId: string, patch: Parameters<UserStore['updateOutbox']>[1], now: number): Promise<void> {
    const s = setClause(patch, OUTBOX_COLUMNS)
    await this.db.run(`UPDATE outbox SET ${s.sql === '' ? '' : `${s.sql}, `}updated_at = ? WHERE client_id = ?`, [...s.params, now, clientId])
  }

  // ---- community status cache -------------------------------------------------------------------------------

  async getStatus(placeIds: readonly string[]): Promise<Map<string, { body: string; fetchedAt: number }>> {
    const out = new Map<string, { body: string; fetchedAt: number }>()
    for (const part of chunked([...new Set(placeIds)], CHUNK)) {
      for (const r of await this.db.all(`SELECT place_id, body, fetched_at FROM community_status WHERE place_id IN (${marks(part.length)}) LIMIT 500`, part)) {
        out.set(String(r.place_id), { body: String(r.body), fetchedAt: num(r.fetched_at) })
      }
    }
    return out
  }
  async putStatus(rows: readonly { placeId: string; body: string; fetchedAt: number }[]): Promise<void> {
    if (rows.length === 0) return
    await this.db.transaction(async (tx) => {
      for (const r of rows) await tx.run('INSERT OR REPLACE INTO community_status(place_id, body, fetched_at) VALUES (?, ?, ?)', [r.placeId, r.body, r.fetchedAt])
    })
  }
  async pruneStatus(maxRows: number): Promise<void> {
    if (!Number.isInteger(maxRows) || maxRows < 0) throw new RangeError('pruneStatus: maxRows must be a count')
    await this.db.run('DELETE FROM community_status WHERE place_id IN (SELECT place_id FROM community_status ORDER BY fetched_at DESC, place_id LIMIT -1 OFFSET ?)', [maxRows])
  }

  // ---- sync cursors and settings ----------------------------------------------------------------------------

  async getSync(key: string): Promise<string | null> {
    const r = await this.db.all<{ value: string }>('SELECT value FROM sync_state WHERE key = ? LIMIT 1', [key])
    return r[0] === undefined ? null : String(r[0].value)
  }
  async setSync(key: string, value: string): Promise<void> {
    await this.db.run('INSERT OR REPLACE INTO sync_state(key, value) VALUES (?, ?)', [key, value])
  }
  async getSetting(key: string): Promise<string | null> {
    const r = await this.db.all<{ value: string }>('SELECT value FROM settings WHERE key = ? LIMIT 1', [key])
    return r[0] === undefined ? null : String(r[0].value)
  }
  async setSetting(key: string, value: string): Promise<void> {
    if (value.length > MAX_SETTING_CHARS) throw new RangeError(`setting ${key} is ${value.length} characters; the limit is ${MAX_SETTING_CHARS}`)
    await this.db.run('INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)', [key, value])
  }
  async settingsWithPrefix(prefix: string): Promise<Record<string, string>> {
    const rows = await this.db.all<{ key: string; value: string }>('SELECT key, value FROM settings WHERE key >= ? AND key < ? ORDER BY key LIMIT 5000', [prefix, `${prefix}￿`])
    return Object.fromEntries(rows.map((r) => [String(r.key), String(r.value)]))
  }

  // ---- alert history ----------------------------------------------------------------------------------------

  async appendAlertEvents(rows: readonly AlertEventRow[]): Promise<number> {
    if (rows.length > MAX_ALERT_ROWS) throw new RangeError(`appendAlertEvents: ${rows.length} rows; the limit is ${MAX_ALERT_ROWS}`)
    if (rows.length === 0) return 0
    return this.db.transaction(async (tx) => {
      let inserted = 0
      for (const r of rows) {
        inserted += (
          await tx.run('INSERT OR IGNORE INTO alert_history(event_id, place_id, at, kind, snap_name, snap_layer, data_version, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
            r.eventId,
            r.placeId,
            r.at,
            r.kind,
            r.snapName,
            r.snapLayer,
            r.dataVersion,
            r.body,
          ])
        ).changes
      }
      return inserted
    })
  }
  async alertEventsFor(placeId: string, limit: number): Promise<AlertEventRow[]> {
    return (await this.db.all('SELECT * FROM alert_history WHERE place_id = ? ORDER BY at DESC, event_id LIMIT ?', [placeId, limitOf('alertEventsFor', limit, MAX_PAGE)])).map(toEvent)
  }
  async recentAlertEvents(limit: number): Promise<AlertEventRow[]> {
    return (await this.db.all('SELECT * FROM alert_history ORDER BY at DESC, event_id LIMIT ?', [limitOf('recentAlertEvents', limit, MAX_PAGE)])).map(toEvent)
  }
  async pruneAlertEvents(olderThan: number): Promise<void> {
    await this.db.run('DELETE FROM alert_history WHERE at < ?', [olderThan])
  }

  // ---- reconciliation (section 7) ---------------------------------------------------------------------------

  async listTracked(limit: number, offset: number): Promise<TrackedPlace[]> {
    // One row per id, the snapshot from visited, else wishlist, else orphans (the bare columns of MIN(pri) come from that row).
    const rows = await this.db.all(
      'SELECT place_id, snap_name, snap_layer, snap_lat5, snap_lon5, MIN(pri) AS pri FROM (' +
        'SELECT place_id, snap_name, snap_layer, snap_lat5, snap_lon5, 1 AS pri FROM visited WHERE removed = 0 ' +
        'UNION ALL SELECT place_id, snap_name, snap_layer, snap_lat5, snap_lon5, 2 AS pri FROM wishlist WHERE removed = 0 ' +
        'UNION ALL SELECT place_id, snap_name, snap_layer, snap_lat5, snap_lon5, 3 AS pri FROM orphans' +
        ') GROUP BY place_id ORDER BY place_id LIMIT ? OFFSET ?',
      [limitOf('listTracked', limit, MAX_PAGE), offset],
    )
    return rows.map((r) => ({ placeId: String(r.place_id), snapName: String(r.snap_name), snapLayer: String(r.snap_layer), snapLat5: num(r.snap_lat5), snapLon5: num(r.snap_lon5) }))
  }

  async refreshSnapshot(placeId: string, snap: PlaceSnap): Promise<void> {
    snapOk({ ...snap, placeId })
    await this.db.transaction(async (tx) => {
      for (const table of ['visited', 'wishlist'] as const) {
        await tx.run(`UPDATE ${table} SET snap_name = ?, snap_layer = ?, snap_lat5 = ?, snap_lon5 = ? WHERE place_id = ?`, [snap.name, snap.layer, snap.lat5, snap.lon5, placeId])
      }
    })
  }

  async relink(oldId: string, newId: string, newSnap: PlaceSnap, how: string, needsConfirm: boolean, dataVersion: string, now: number): Promise<void> {
    snapOk({ ...newSnap, placeId: newId })
    await this.db.transaction(async (tx) => {
      await this.relinkTable(tx, 'visited', 'visited_on', oldId, newId, newSnap, now)
      await this.relinkTable(tx, 'wishlist', 'added_on', oldId, newId, newSnap, now)
      await tx.run('INSERT OR REPLACE INTO place_links(old_id, new_id, how, needs_confirm, data_version, at) VALUES (?, ?, ?, ?, ?, ?)', [oldId, newId, how, needsConfirm ? 1 : 0, dataVersion, now])
      await tx.run('DELETE FROM orphans WHERE place_id = ?', [oldId])
      await tx.run('DELETE FROM community_status WHERE place_id IN (?, ?)', [oldId, newId])
    })
  }

  private async relinkTable(tx: SqlTx, table: Marks, dateCol: 'visited_on' | 'added_on', oldId: string, newId: string, snap: PlaceSnap, now: number): Promise<void> {
    const old = (await tx.all(`SELECT * FROM ${table} WHERE place_id = ? AND removed = 0 LIMIT 1`, [oldId]))[0]
    if (old === undefined) return
    const existing = (await tx.all(`SELECT * FROM ${table} WHERE place_id = ? AND removed = 0 LIMIT 1`, [newId]))[0]
    if (existing !== undefined) {
      const earlier = String(old[dateCol]) < String(existing[dateCol]) ? String(old[dateCol]) : String(existing[dateCol])
      await tx.run(`UPDATE ${table} SET ${dateCol} = ?, dirty = 1, updated_at = ?, writer = ${THIS_DEVICE} WHERE place_id = ?`, [earlier, now, DEVICE_ID_KEY, newId])
    } else if (table === 'visited') {
      // The mark under its new id is still the account's that made it (I-36).
      await tx.run(
        `INSERT OR REPLACE INTO visited(place_id, visited_on, snap_name, snap_layer, snap_lat5, snap_lon5, source, updated_at, removed, dirty, writer, account) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ${THIS_DEVICE}, ?)`,
        [newId, String(old.visited_on), snap.name, snap.layer, snap.lat5, snap.lon5, String(old.source), now, DEVICE_ID_KEY, optStr(old.account)],
      )
    } else {
      await tx.run(
        `INSERT OR REPLACE INTO wishlist(place_id, added_on, snap_name, snap_layer, snap_lat5, snap_lon5, updated_at, removed, dirty, writer, account) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, ${THIS_DEVICE}, ?)`,
        [newId, String(old.added_on), snap.name, snap.layer, snap.lat5, snap.lon5, now, DEVICE_ID_KEY, optStr(old.account)],
      )
    }
    await tx.run(`UPDATE ${table} SET removed = 1, dirty = 1, updated_at = ?, writer = ${THIS_DEVICE} WHERE place_id = ?`, [now, DEVICE_ID_KEY, oldId])
  }

  async upsertOrphan(o: OrphanRow): Promise<void> {
    snapOk({ placeId: o.placeId, name: o.snapName, layer: o.snapLayer, lat5: o.snapLat5, lon5: o.snapLon5 })
    await this.db.run(
      'INSERT OR REPLACE INTO orphans(place_id, reason, since_data_version, candidate_id, dismissed, snap_name, snap_layer, snap_lat5, snap_lon5, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [o.placeId, o.reason, o.sinceDataVersion, o.candidateId, o.dismissed, o.snapName, o.snapLayer, o.snapLat5, o.snapLon5, o.at],
    )
  }
  async deleteOrphan(placeId: string): Promise<void> {
    await this.db.run('DELETE FROM orphans WHERE place_id = ?', [placeId])
  }
  async listOrphans(o: { includeDismissed: boolean }): Promise<OrphanRow[]> {
    const rows = o.includeDismissed
      ? await this.db.all('SELECT * FROM orphans ORDER BY at DESC, place_id LIMIT 2000')
      : await this.db.all('SELECT * FROM orphans WHERE dismissed = 0 ORDER BY at DESC, place_id LIMIT 2000')
    return rows.map(toOrphan)
  }
  async dismissOrphan(placeId: string): Promise<void> {
    await this.db.run('UPDATE orphans SET dismissed = 1 WHERE place_id = ?', [placeId])
  }
  async listLinks(limit: number): Promise<LinkRow[]> {
    return (await this.db.all('SELECT * FROM place_links ORDER BY at DESC, old_id LIMIT ?', [limitOf('listLinks', limit, MAX_PAGE)])).map(toLink)
  }
  async confirmLink(oldId: string): Promise<void> {
    await this.db.run('UPDATE place_links SET needs_confirm = 0, how = ? WHERE old_id = ?', ['confirmed', oldId])
  }

  // ---- export (REQ-14) --------------------------------------------------------------------------------------

  async exportAll(): Promise<{ visited: VisitedRow[]; wishlist: WishRow[]; reports: ReportRow[]; settings: Record<string, string> }> {
    const pages = async <T>(sql: string, map: (r: Row) => T): Promise<T[]> => {
      const out: T[] = []
      for (let offset = 0; ; offset += CHUNK) {
        const rows = await this.db.all(`${sql} LIMIT ? OFFSET ?`, [CHUNK, offset])
        out.push(...rows.map(map))
        if (rows.length < CHUNK) return out
      }
    }
    const settings: Record<string, string> = {}
    for (let offset = 0; ; offset += CHUNK) {
      const rows = await this.db.all<{ key: string; value: string }>('SELECT key, value FROM settings ORDER BY key LIMIT ? OFFSET ?', [CHUNK, offset])
      for (const r of rows) settings[String(r.key)] = String(r.value)
      if (rows.length < CHUNK) break
    }
    return {
      visited: await pages('SELECT * FROM visited WHERE removed = 0 ORDER BY place_id', toVisited),
      wishlist: await pages('SELECT * FROM wishlist WHERE removed = 0 ORDER BY place_id', toWish),
      reports: await pages('SELECT * FROM reports ORDER BY created_at, client_id', toReport),
      settings,
    }
  }

  async wipeAll(): Promise<void> {
    await this.db.transaction(async (tx) => {
      for (const table of ['visited', 'wishlist', 'marks_aside', 'accounts_aside', 'reports', 'my_photos', 'my_places', 'my_comments', 'outbox', 'community_status', 'sync_state', 'alert_history', 'place_links', 'orphans', 'settings']) {
        await tx.run(`DELETE FROM ${table}`)
      }
    })
  }

  async close(): Promise<void> {
    await this.db.close()
  }
}
