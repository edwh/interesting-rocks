// The user database as version 0.2.1 (build 20100, commit d421d68) wrote it: migrations 1 and 2 only, and the writes of that
// version's SqlUserStore copied statement for statement (mobile/app/lib/adapters/storage/user.ts as it was then). Tests open
// such a database with today's store to prove migration 3 (decision I-36) on what phones in the field hold.
import { MIGRATIONS, migrateUserDb } from '@rocks/core/data'
import type { PlaceSnap, SqlDb } from '@rocks/core/ports'

const THIS_DEVICE = '(SELECT value FROM sync_state WHERE key = ? LIMIT 1)'
const DEVICE_ID_KEY = 'device.id'

export class UserDb021 {
  readonly db: SqlDb
  private constructor(db: SqlDb) {
    this.db = db
  }

  static async open(db: SqlDb, now: number): Promise<UserDb021> {
    await migrateUserDb(db, now, MIGRATIONS.filter((m) => m.id <= 2))
    return new UserDb021(db)
  }

  async setVisited(snap: PlaceSnap, on: string, source: string, now: number): Promise<void> {
    await this.db.run(
      `INSERT OR REPLACE INTO visited(place_id, visited_on, snap_name, snap_layer, snap_lat5, snap_lon5, source, updated_at, removed, dirty, writer) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ${THIS_DEVICE})`,
      [snap.placeId, on, snap.name, snap.layer, snap.lat5, snap.lon5, source, now, DEVICE_ID_KEY],
    )
  }
  async setWishlist(snap: PlaceSnap, on: string, now: number): Promise<void> {
    await this.db.run(
      `INSERT OR REPLACE INTO wishlist(place_id, added_on, snap_name, snap_layer, snap_lat5, snap_lon5, updated_at, removed, dirty, writer) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, ${THIS_DEVICE})`,
      [snap.placeId, on, snap.name, snap.layer, snap.lat5, snap.lon5, now, DEVICE_ID_KEY],
    )
  }
  async clearVisited(placeId: string, now: number): Promise<void> {
    await this.db.run(`UPDATE visited SET removed = 1, dirty = 1, updated_at = ?, writer = ${THIS_DEVICE} WHERE place_id = ? AND removed = 0`, [now, DEVICE_ID_KEY, placeId])
  }
  async markVisitedPushed(placeIds: readonly string[], upTo: number): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.run(`UPDATE visited SET dirty = 0 WHERE updated_at <= ? AND place_id IN (${placeIds.map(() => '?').join(', ')})`, [upTo, ...placeIds])
      await tx.run('DELETE FROM visited WHERE removed = 1 AND dirty = 0')
    })
  }
  async markWishlistPushed(placeIds: readonly string[], upTo: number): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.run(`UPDATE wishlist SET dirty = 0 WHERE updated_at <= ? AND place_id IN (${placeIds.map(() => '?').join(', ')})`, [upTo, ...placeIds])
      await tx.run('DELETE FROM wishlist WHERE removed = 1 AND dirty = 0')
    })
  }
  async setAsideMarks(syncId: string): Promise<number> {
    return this.db.transaction(async (tx) => {
      const v = await tx.run(
        'INSERT OR REPLACE INTO marks_aside(sync_id, kind, place_id, day, snap_name, snap_layer, snap_lat5, snap_lon5, source, updated_at, writer) SELECT ?, ?, place_id, visited_on, snap_name, snap_layer, snap_lat5, snap_lon5, source, updated_at, writer FROM visited WHERE dirty = 0 AND removed = 0',
        [syncId, 'visited'],
      )
      const w = await tx.run(
        'INSERT OR REPLACE INTO marks_aside(sync_id, kind, place_id, day, snap_name, snap_layer, snap_lat5, snap_lon5, source, updated_at, writer) SELECT ?, ?, place_id, added_on, snap_name, snap_layer, snap_lat5, snap_lon5, ?, updated_at, writer FROM wishlist WHERE dirty = 0 AND removed = 0',
        [syncId, 'wishlist', 'local'],
      )
      await tx.run('DELETE FROM visited WHERE dirty = 0')
      await tx.run('DELETE FROM wishlist WHERE dirty = 0')
      await tx.run('DELETE FROM sync_state WHERE key IN (?, ?)', ['marks.cursor', 'marks.account'])
      return v.changes + w.changes
    })
  }
  async insertReport(r: { clientId: string; placeId: string; state: string; createdAt: number; body: string; snapName: string; snapLayer: string; snapLat5: number; snapLon5: number }): Promise<void> {
    await this.db.run(
      'INSERT INTO reports(client_id, place_id, state, created_at, updated_at, body, snap_name, snap_layer, snap_lat5, snap_lon5) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [r.clientId, r.placeId, r.state, r.createdAt, r.createdAt, r.body, r.snapName, r.snapLayer, r.snapLat5, r.snapLon5],
    )
  }
  async setReportState(clientId: string, state: string, now: number): Promise<void> {
    await this.db.run('UPDATE reports SET state = ?, updated_at = ? WHERE client_id = ?', [state, now, clientId])
  }
  async setSync(key: string, value: string): Promise<void> {
    await this.db.run('INSERT OR REPLACE INTO sync_state(key, value) VALUES (?, ?)', [key, value])
  }
  /** The remembered sign-in as lib/account/record.ts kept it then (settings key account.session). */
  async setSession(account: { email: string; syncId: string } | null, lastSyncId: string | null): Promise<void> {
    const rec = { account: account === null ? null : { ...account, createdDay: '2026-12-01', reviewer: false }, pendingSignOut: false, lastSyncId }
    await this.db.run('INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)', ['account.session', JSON.stringify(rec)])
  }
}
