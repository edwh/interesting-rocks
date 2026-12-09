// A "Mark visited" tapped on a notification becomes a visited mark (decisions I-09, alerts.md D-ALERT-11): the plugin
// wrote an outbox row (place id, time, a snapshot of the place); the page applies the rows to the user database, with
// the source `notification`, and then acknowledges them. It is not a report and carries no position. Applying is
// idempotent by place id: a place that is already visited is left exactly as it is (the day of an earlier visit is
// never moved by a replayed row), so a crash between the apply and the acknowledgement costs nothing.
import { isValidVisitDay, localDay, todayLocal } from '@rocks/core/places'
import type { AlertOutboxRow, AppLog, PlaceRow, PlaceSnap, UserStore } from '@rocks/core/ports'

export interface OutboxDeps {
  user: Pick<UserStore, 'visitedIds' | 'setVisited'>
  /** The place of a row that came without a snapshot; null when the places are not open or do not know it. */
  place(id: string): Promise<{ row: PlaceRow; layerKey: string } | null>
  clock: { now(): number; offsetMinutes(atMs: number): number }
  log: Pick<AppLog, 'info' | 'warn'>
  /** Called once after a batch that wrote something, so the marks store and the map read the user database again. */
  written?(): Promise<void> | void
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
    let existing: Set<string>
    try {
      existing = new Set(await d.user.visitedIds())
    } catch (e) {
      d.log.warn('alerts', 'the visited marks could not be read, the notification visits wait', { error: errText(e) })
      return safe
    }
    const today = todayLocal(d.clock)
    let wrote = 0
    for (const row of [...rows].sort((a, b) => a.seq - b.seq)) {
      if (existing.has(row.placeId)) {
        safe.push(row.id)
        continue
      }
      try {
        const day = localDay(row.atMs, d.clock.offsetMinutes(row.atMs))
        await d.user.setVisited(await snapOf(d, row), isValidVisitDay(day, today) ? day : today, NOTIFICATION_SOURCE, d.clock.now())
        existing.add(row.placeId)
        safe.push(row.id)
        wrote++
      } catch (e) {
        d.log.warn('alerts', 'a visit from a notification could not be written', { error: errText(e) })
      }
    }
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
