// A "Mark visited" tapped on a notification becomes a visited mark (decisions I-09, alerts.md D-ALERT-11): the plugin
// wrote an outbox row (place id, time, a snapshot of the place); the page applies the rows to the user database, with
// the source `notification`, and then acknowledges them. It is not a report and carries no position. Applying is
// idempotent twice over: a place that is already visited is left exactly as it is (the day of an earlier visit is
// never moved by a replayed row), and a row id once applied is never applied again (the ledger below), so a crash
// between the apply and the acknowledgement costs nothing, even when the person un-marks the place before the replay.
// alerts.md 7.3 keeps the ids in a user-database table in the visit's own transaction; the ledger is the same rule held
// in the app's preferences, written after the visit (a crash in between replays a row whose place is visited, which
// changes nothing), so the user database needs no new table.
import { isValidVisitDay, localDay, todayLocal } from '@rocks/core/places'
import type { AlertOutboxRow, AppLog, Clock, PlaceRow, PlaceSnap, Prefs, UserStore } from '@rocks/core/ports'
import { OWNER_KEY } from '../sync/marks'

export interface OutboxDeps {
  user: Pick<UserStore, 'visitedIds' | 'setVisited'> & Partial<Pick<UserStore, 'getSync'>>
  /** The place of a row that came without a snapshot; null when the places are not open or do not know it. */
  place(id: string): Promise<{ row: PlaceRow; layerKey: string } | null>
  clock: { now(): number; offsetMinutes(atMs: number): number }
  log: Pick<AppLog, 'info' | 'warn'>
  /** The ids of rows already applied; without it only the place-already-visited rule protects a replay. */
  applied?: AppliedLedger
  /** Called once after a batch that wrote something, so the marks store and the map read the user database again. */
  written?(): Promise<void> | void
  /**
   * Decision I-25: whether the person may write their own marks (signed in). When false nothing is written and nothing
   * acknowledged: the rows wait in the plugin's outbox. Since the plugin offers Mark visited only while marking is
   * allowed, such a row comes from a time the person was signed in (or from a build before the rule), and is applied
   * at the next sign-in. Without it every row is applied.
   */
  canWrite?(): boolean
  /**
   * Decision I-36: the sync id of the account signed in now that may write its marks, or null (nobody: every row waits).
   * A row recorded for an account is written for that account only while it is the one signed in, and waits in the
   * outbox otherwise; a row with no account (from the plugin of 0.2.1, which offered Mark visited only while signed in)
   * is written for the account signed in now. Without it every row is written for the account whose marks the phone holds.
   */
  account?(): string | null
}

/** The row ids applied so far, kept for 30 days (alerts.md 7.3 step 6). */
export interface AppliedLedger {
  /** Never throws: an unreadable ledger is empty. */
  seen(): Promise<Set<string>>
  /** Adds ids; never throws. */
  record(ids: readonly string[]): Promise<void>
}

export const APPLIED_KEY = 'ir.alerts.applied.v1'
const KEEP_MS = 30 * 86_400_000

export function createAppliedLedger(prefs: Prefs, clock: Pick<Clock, 'now'>, log: Pick<AppLog, 'warn'>): AppliedLedger {
  const read = async (): Promise<Array<[string, number]>> => {
    const raw = await prefs.get<unknown>(APPLIED_KEY, [])
    if (!Array.isArray(raw)) return []
    const now = clock.now()
    return raw.filter((e): e is [string, number] => Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'number' && now - e[1] < KEEP_MS)
  }
  return {
    async seen() {
      try {
        return new Set((await read()).map((e) => e[0]))
      } catch (e) {
        log.warn('alerts', 'the applied notification visits could not be read', { error: errText(e) })
        return new Set()
      }
    },
    async record(ids) {
      if (ids.length === 0) return
      try {
        const kept = (await read()).filter((e) => !ids.includes(e[0]))
        await prefs.set(APPLIED_KEY, [...kept, ...ids.map((id): [string, number] => [id, clock.now()])])
      } catch (e) {
        log.warn('alerts', 'the applied notification visits could not be saved', { error: errText(e) })
      }
    },
  }
}

/** The source written to the visited row (data.md: local | notification | remote | report). */
export const NOTIFICATION_SOURCE = 'notification'

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

async function snapOf(d: OutboxDeps, row: AlertOutboxRow): Promise<PlaceSnap> {
  if (row.snapshot !== null) {
    return { placeId: row.placeId, name: row.snapshot.name, layer: row.snapshot.layerKey, lat5: row.snapshot.lat5, lon5: row.snapshot.lon5 }
  }
  try {
    const p = await d.place(row.placeId)
    if (p !== null) return { placeId: row.placeId, name: p.row.name, layer: p.layerKey, lat5: p.row.lat5, lon5: p.row.lon5 }
  } catch (e) {
    d.log.warn('alerts', 'a place of a notification visit could not be read', { error: errText(e) })
  }
  // A visit is recorded by id; the snapshot is refreshed by reconciliation when the place is known again.
  return { placeId: row.placeId, name: row.placeId, layer: '', lat5: 0, lon5: 0 }
}

/** Returns the applier `HandoverDeps.applyVisited` wants: the ids of the rows that are safely written. */
export function createVisitedApplier(d: OutboxDeps): (rows: readonly AlertOutboxRow[]) => Promise<string[]> {
  return async (rows) => {
    const safe: string[] = []
    const who = d.account === undefined ? undefined : d.account()
    if ((d.canWrite !== undefined && !d.canWrite()) || who === null) {
      if (rows.length > 0) d.log.info('alerts', 'notification visits wait: not signed in', { n: rows.length })
      return safe
    }
    let waiting = 0
    let existing: Set<string>
    try {
      // Just after a change of account, until the phone has put the last account's marks aside (lib/sync/marks.ts
      // adoptAccountRows), the marks here are still that account's: nothing is written among them, and every row waits.
      if (who !== undefined && d.user.getSync !== undefined) {
        const holder = await d.user.getSync(OWNER_KEY)
        if (holder !== null && holder !== '' && holder !== who) {
          if (rows.length > 0) d.log.info('alerts', 'notification visits wait: the marks here are still the last account\'s', { n: rows.length })
          return safe
        }
      }
      existing = new Set(await d.user.visitedIds())
    } catch (e) {
      d.log.warn('alerts', 'the visited marks could not be read, the notification visits wait', { error: errText(e) })
      return safe
    }
    const today = todayLocal(d.clock)
    const done = (await d.applied?.seen()) ?? new Set<string>()
    const fresh: string[] = []
    let wrote = 0
    for (const row of [...rows].sort((a, b) => a.seq - b.seq)) {
      // Another account's visit is neither written nor acknowledged: it waits for that account (I-36).
      const owner: string | undefined = typeof row.account === 'string' && row.account !== '' ? row.account : (who ?? undefined)
      if (who !== undefined && owner !== who) {
        waiting++
        continue
      }
      if (done.has(row.id)) {
        safe.push(row.id) // applied before: acknowledged again, written never
        continue
      }
      if (existing.has(row.placeId)) {
        safe.push(row.id)
        fresh.push(row.id)
        continue
      }
      try {
        const day = localDay(row.atMs, d.clock.offsetMinutes(row.atMs))
        const on = isValidVisitDay(day, today) ? day : today
        if (owner === undefined) await d.user.setVisited(await snapOf(d, row), on, NOTIFICATION_SOURCE, d.clock.now())
        else await d.user.setVisited(await snapOf(d, row), on, NOTIFICATION_SOURCE, d.clock.now(), owner)
        existing.add(row.placeId)
        safe.push(row.id)
        fresh.push(row.id)
        wrote++
      } catch (e) {
        d.log.warn('alerts', 'a visit from a notification could not be written', { error: errText(e) })
      }
    }
    if (waiting > 0) d.log.info('alerts', 'notification visits wait for the account that marked them', { n: waiting })
    await d.applied?.record(fresh)
    if (wrote > 0) {
      try {
        await d.written?.()
      } catch (e) {
        d.log.warn('alerts', 'the marks could not be read again after notification visits', { error: errText(e) })
      }
    }
    return safe
  }
}
