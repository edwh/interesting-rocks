import { describe, expect, it } from 'vitest'
import type { SyncRow } from '../api/types'
import type { VisitedRow, WishRow } from '../ports/storage'
import { shouldApplyRemote, syncRowToVisited, syncRowToWish, visitedToPush, wishToPush } from './rows'

const visited: VisitedRow = {
  placeId: 'plaques-1201',
  visitedOn: '2026-12-01',
  snapName: 'Blue plaque, Ada Lovelace',
  snapLayer: 'plaques',
  snapLat5: 5150730,
  snapLon5: -12760,
  source: 'local',
  updatedAt: 1764590400000,
  removed: 0,
  dirty: 1,
}
const wish: WishRow = {
  placeId: 'wd-q42',
  addedOn: '2026-12-02',
  snapName: 'Old Boundary Stone',
  snapLayer: 'wikidata',
  snapLat5: 5220530,
  snapLon5: 12180,
  updatedAt: 1764676800000,
  removed: 0,
  dirty: 1,
}

describe('rows between the user database and the wire', () => {
  it('CU-ROWS-01 a visited row becomes a push item with a 5-decimal position [REQ-09]', () => {
    expect(visitedToPush(visited)).toEqual({
      kind: 'visited',
      placeId: 'plaques-1201',
      present: true,
      day: '2026-12-01',
      at: 1764590400000,
      name: 'Blue plaque, Ada Lovelace',
      layer: 'plaques',
      pos: [51.5073, -0.1276],
    })
  })

  it('CU-ROWS-02 a tombstone is pushed bare: no day, name, layer or position [REQ-09]', () => {
    expect(visitedToPush({ ...visited, removed: 1 })).toEqual({ kind: 'visited', placeId: 'plaques-1201', present: false, at: 1764590400000 })
    expect(wishToPush({ ...wish, removed: 1 })).toEqual({ kind: 'wishlist', placeId: 'wd-q42', present: false, at: 1764676800000 })
  })

  it('CU-ROWS-03 a wishlist row is pushed with its day of adding [REQ-09]', () => {
    expect(wishToPush(wish)).toMatchObject({ kind: 'wishlist', present: true, day: '2026-12-02', pos: [52.2053, 0.1218] })
  })

  it('CU-ROWS-04 a pulled row becomes a clean local row marked remote [REQ-09]', () => {
    const r: SyncRow = { kind: 'visited', placeId: 'plaques-1201', present: true, day: '2026-12-01', at: 1764590400000, device: 'q3Jf', name: 'Blue plaque, Ada Lovelace', layer: 'plaques', pos: [51.5073, -0.1276] }
    expect(syncRowToVisited(r)).toEqual({ ...visited, source: 'remote', dirty: 0, writer: 'q3Jf' })
    const w: SyncRow = { kind: 'wishlist', placeId: 'wd-q42', present: true, day: '2026-12-02', at: 1764676800000, device: 'q3Jf', name: 'Old Boundary Stone', layer: 'wikidata', pos: [52.2053, 0.1218] }
    expect(syncRowToWish(w)).toEqual({ ...wish, dirty: 0, writer: 'q3Jf' })
  })

  it('CU-ROWS-05 a pulled tombstone is a clean removed row with empty snapshot text [REQ-09]', () => {
    const t: SyncRow = { kind: 'visited', placeId: 'plaques-1201', present: false, at: 5, device: 'q3Jf' }
    expect(syncRowToVisited(t)).toMatchObject({ removed: 1, dirty: 0, updatedAt: 5, snapName: '', snapLayer: '', snapLat5: 0, snapLon5: 0, source: 'remote' })
  })

  it('CU-ROWS-06 5-decimal positions survive the round trip without drift [REQ-09]', () => {
    for (const lat5 of [4980000, 5150730, 6100000, 5220531]) {
      const back = syncRowToVisited({ ...visitedToPushRow(lat5), device: 'd' })
      expect(back.snapLat5).toBe(lat5)
    }
  })
})

function visitedToPushRow(lat5: number): SyncRow & { device?: string } {
  const p = visitedToPush({ ...visited, snapLat5: lat5 })
  return { ...p, device: 'd' } as SyncRow
}

describe('applying a pulled row', () => {
  const remote = (at: number, device: string): SyncRow => ({ kind: 'visited', placeId: 'p', present: true, day: '2026-12-01', at, device })
  it('CU-ROWS-10 no local row: apply [REQ-09]', () => {
    expect(shouldApplyRemote(null, remote(1, 'a'))).toBe(true)
  })
  it('CU-ROWS-11 a newer remote row wins, an older one does not [REQ-09]', () => {
    expect(shouldApplyRemote({ at: 5, device: 'a' }, remote(6, 'a'))).toBe(true)
    expect(shouldApplyRemote({ at: 5, device: 'a' }, remote(4, 'z'))).toBe(false)
  })
  it('CU-ROWS-12 the same stamp is a no-op: our own echo is not applied again [REQ-09]', () => {
    expect(shouldApplyRemote({ at: 5, device: 'a' }, remote(5, 'a'))).toBe(false)
  })
  it('CU-ROWS-13 a tie on the moment goes to the larger device id [REQ-09]', () => {
    expect(shouldApplyRemote({ at: 5, device: 'a' }, remote(5, 'b'))).toBe(true)
    expect(shouldApplyRemote({ at: 5, device: 'b' }, remote(5, 'a'))).toBe(false)
  })
  it('CU-ROWS-14 a local row whose writer is unknown yields to an equal or newer remote row only [REQ-09]', () => {
    expect(shouldApplyRemote({ at: 5, device: null }, remote(5, 'a'))).toBe(true)
    expect(shouldApplyRemote({ at: 6, device: null }, remote(5, 'a'))).toBe(false)
  })
})
