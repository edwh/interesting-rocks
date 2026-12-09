// Conversions between the user database rows (data.md 6.3) and sync rows on the wire (api.md section 7), and the rule
// for applying a pulled row to a local one.

import type { SyncPushItem, SyncRow } from '../api/types'
import type { VisitedRow, WishRow } from '../ports/storage'
import { mergeIncoming } from './merge'

const deg = (v5: number): number => Math.round(v5) / 1e5
const to5 = (deg5: number): number => Math.round(deg5 * 1e5)

export function visitedToPush(r: VisitedRow): SyncPushItem {
  if (r.removed === 1) return { kind: 'visited', placeId: r.placeId, present: false, at: r.updatedAt }
  return {
    kind: 'visited',
    placeId: r.placeId,
    present: true,
    day: r.visitedOn,
    at: r.updatedAt,
    name: r.snapName,
    layer: r.snapLayer,
    pos: [deg(r.snapLat5), deg(r.snapLon5)],
  }
}

export function wishToPush(r: WishRow): SyncPushItem {
  if (r.removed === 1) return { kind: 'wishlist', placeId: r.placeId, present: false, at: r.updatedAt }
  return {
    kind: 'wishlist',
    placeId: r.placeId,
    present: true,
    day: r.addedOn,
    at: r.updatedAt,
    name: r.snapName,
    layer: r.snapLayer,
    pos: [deg(r.snapLat5), deg(r.snapLon5)],
  }
}

export function syncRowToVisited(r: SyncRow): VisitedRow {
  return {
    placeId: r.placeId,
    visitedOn: r.day ?? '',
    snapName: r.name ?? '',
    snapLayer: r.layer ?? '',
    snapLat5: r.pos ? to5(r.pos[0]) : 0,
    snapLon5: r.pos ? to5(r.pos[1]) : 0,
    source: 'remote',
    updatedAt: r.at,
    removed: r.present ? 0 : 1,
    dirty: 0,
    writer: r.device,
  }
}

export function syncRowToWish(r: SyncRow): WishRow {
  return {
    placeId: r.placeId,
    addedOn: r.day ?? '',
    snapName: r.name ?? '',
    snapLayer: r.layer ?? '',
    snapLat5: r.pos ? to5(r.pos[0]) : 0,
    snapLon5: r.pos ? to5(r.pos[1]) : 0,
    updatedAt: r.at,
    removed: r.present ? 0 : 1,
    dirty: 0,
    writer: r.device,
  }
}

/**
 * Whether a pulled row replaces the local one. `device` is the local row's writer, or null when the database does not
 * hold it (an unknown writer sorts first, so an equal moment yields to the remote row; applying it twice is harmless).
 */
export function shouldApplyRemote(local: { at: number; device: string | null } | null, remote: SyncRow): boolean {
  return mergeIncoming(local === null ? null : { at: local.at, device: local.device ?? '' }, { at: remote.at, device: remote.device }) === 'accepted'
}
