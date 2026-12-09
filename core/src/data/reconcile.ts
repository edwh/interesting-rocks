// Reconciliation after a places update (data.md section 7, D-DATA-18): what the person saved is never deleted by an
// update. It runs against the two store interfaces, before the new database becomes active, at first start and at any
// start where `data.reconciled` differs from the active data version. It is idempotent: a second run changes nothing.
// It never touches reports, outbox, alert history or the community status cache.
import { distanceMetres } from '../geo/distance'
import type { LayerRow, NearRow, OrphanRow, PlaceRow, PlacesStore, PlaceSnap, TrackedPlace, UserStore } from '../ports/storage'
import { fold } from '../text/fold'

/** A different name within this distance is a rename in place. */
export const SAME_PLACE_MAX_M = 30
/** The same name up to this far away is a corrected position. */
export const SAME_NAME_MAX_M = 2000
/** Search radius for a replacement. */
export const CANDIDATE_RADIUS_M = 150
const CHUNK = 500
const CANDIDATE_LIMIT = 200

/** What reconcile needs of the places database (the new one, opened read-only). */
export type ReconcilePlaces = Pick<PlacesStore, 'byIds' | 'aliases' | 'within'> & { readonly info: { readonly layers: readonly Pick<LayerRow, 'idx' | 'key'>[] } }
/** What reconcile needs of the user database. */
export type ReconcileUser = Pick<UserStore, 'listTracked' | 'listOrphans' | 'refreshSnapshot' | 'relink' | 'upsertOrphan' | 'deleteOrphan' | 'setSetting'>

export interface ReconcileSummary {
  /** Saved places still on the map (refreshed ones included). */
  same: number
  /** Saved places whose snapshot (name, layer, position) was brought up to date. */
  refreshed: number
  relinked: number
  /** Relinks the person is asked to confirm. */
  needsConfirm: number
  orphaned: number
  /** Orphans whose id came back. */
  resolved: number
}

export type Verdict = 'SAME' | 'REUSED' | 'REMOVED'

interface Positioned {
  name: string
  lat5: number
  lon5: number
}

export function distanceBetween(a: { lat5: number; lon5: number }, b: { lat5: number; lon5: number }): number {
  return distanceMetres([a.lat5 / 1e5, a.lon5 / 1e5], [b.lat5 / 1e5, b.lon5 / 1e5])
}

/** The row that now carries a saved id: the same place, another place that reuses the id, or nothing. */
export function judge(snap: Positioned, row: Positioned | null): Verdict {
  if (row === null) return 'REMOVED'
  const d = distanceBetween(snap, row)
  if ((fold(snap.name) === fold(row.name) && d <= SAME_NAME_MAX_M) || d <= SAME_PLACE_MAX_M) return 'SAME'
  return 'REUSED'
}

function snapOfTracked(t: TrackedPlace): Positioned & { layer: string } {
  return { name: t.snapName, layer: t.snapLayer, lat5: t.snapLat5, lon5: t.snapLon5 }
}

function chunks<T>(xs: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size))
  return out
}

/** True when the settings say the active data has not been reconciled yet. */
export function needsReconcile(reconciled: string | null, activeDataVersion: string): boolean {
  return reconciled !== activeDataVersion
}

export async function reconcile(
  places: ReconcilePlaces,
  user: ReconcileUser,
  ctx: { dataVersion: string; now: number },
): Promise<ReconcileSummary> {
  const summary: ReconcileSummary = { same: 0, refreshed: 0, relinked: 0, needsConfirm: 0, orphaned: 0, resolved: 0 }
  const layerKey = new Map(places.info.layers.map((l) => [l.idx, l.key]))

  // Read everything that is tracked first: relinking changes what listTracked would return half way through.
  const tracked: TrackedPlace[] = []
  for (let offset = 0; ; offset += CHUNK) {
    const page = await user.listTracked(CHUNK, offset)
    tracked.push(...page)
    if (page.length < CHUNK) break
  }
  const orphans = new Map<string, OrphanRow>((await user.listOrphans({ includeDismissed: true })).map((o) => [o.placeId, o]))

  const found = new Map<string, PlaceRow>()
  const aliasOf = new Map<string, string>()
  for (const chunk of chunks(
    tracked.map((t) => t.placeId),
    CHUNK,
  )) {
    for (const r of await places.byIds(chunk)) found.set(r.id, r)
    const missing = chunk.filter((id) => !found.has(id))
    if (missing.length) for (const [old, now] of await places.aliases(missing)) aliasOf.set(old, now)
  }

  const snapFor = (r: PlaceRow): PlaceSnap => ({ placeId: r.id, name: r.name, layer: layerKey.get(r.layer) ?? '', lat5: r.lat5, lon5: r.lon5 })

  for (const t of tracked) {
    const snap = snapOfTracked(t)
    const row = found.get(t.placeId) ?? null
    const verdict = judge(snap, row)

    if (verdict === 'SAME' && row !== null) {
      summary.same++
      if (orphans.has(t.placeId)) {
        await user.deleteOrphan(t.placeId)
        summary.resolved++
      }
      const fresh = snapFor(row)
      if (fresh.name !== snap.name || fresh.layer !== snap.layer || fresh.lat5 !== snap.lat5 || fresh.lon5 !== snap.lon5) {
        await user.refreshSnapshot(t.placeId, fresh)
        summary.refreshed++
      }
      continue
    }

    // REMOVED or REUSED: never attach the person's data to the row that now carries this id.
    const aliasId = aliasOf.get(t.placeId)
    const aliasRow = aliasId !== undefined ? ((await places.byIds([aliasId])).find((r) => r.id === aliasId) ?? null) : null
    if (aliasRow !== null) {
      await user.relink(t.placeId, aliasRow.id, snapFor(aliasRow), 'alias', false, ctx.dataVersion, ctx.now)
      summary.relinked++
      continue
    }

    const wanted = fold(snap.name)
    const candidates: NearRow[] = (await places.within({ lat5: snap.lat5, lon5: snap.lon5 }, CANDIDATE_RADIUS_M, CANDIDATE_LIMIT))
      .filter((r) => r.id !== t.placeId && fold(r.name) === wanted)
      .sort((a, b) => a.distM - b.distM || a.n - b.n)
    const best = candidates[0]
    if (best !== undefined) {
      const confirm = candidates.length >= 2
      await user.relink(t.placeId, best.id, snapFor(best), 'auto', confirm, ctx.dataVersion, ctx.now)
      summary.relinked++
      if (confirm) summary.needsConfirm++
      continue
    }

    const reason = verdict === 'REUSED' ? 'reused' : 'removed'
    const existing = orphans.get(t.placeId)
    // An orphan that is already as it would be written is left alone (so a second run changes nothing, not even `at`).
    if (
      existing !== undefined &&
      existing.reason === reason &&
      existing.snapName === snap.name &&
      existing.snapLayer === snap.layer &&
      existing.snapLat5 === snap.lat5 &&
      existing.snapLon5 === snap.lon5
    ) {
      continue
    }
    await user.upsertOrphan({
      placeId: t.placeId,
      reason,
      sinceDataVersion: existing?.sinceDataVersion ?? ctx.dataVersion,
      candidateId: null,
      dismissed: existing?.dismissed ?? 0,
      snapName: snap.name,
      snapLayer: snap.layer,
      snapLat5: snap.lat5,
      snapLon5: snap.lon5,
      at: ctx.now,
    })
    summary.orphaned++
  }

  await user.setSetting('data.reconciled', ctx.dataVersion)
  return summary
}
