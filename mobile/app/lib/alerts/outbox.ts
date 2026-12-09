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

export interface OutboxDeps {
  user: Pick<UserStore, 'visitedIds' | 'setVisited'>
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
    if (d.canWrite !== undefined && !d.canWrite()) {
      if (rows.length > 0) d.log.info('alerts', 'notification visits wait: not signed in', { n: rows.length })
      return safe
    }
    let existing: Set<string>
    try {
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
        await d.user.setVisited(await snapOf(d, row), isValidVisitDay(day, today) ? day : today, NOTIFICATION_SOURCE, d.clock.now())
        existing.add(row.placeId)
        safe.push(row.id)
        fresh.push(row.id)
        wrote++
      } catch (e) {
        d.log.warn('alerts', 'a visit from a notification could not be written', { error: errText(e) })
      }
    }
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
