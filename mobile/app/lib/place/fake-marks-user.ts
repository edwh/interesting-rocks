// An in-memory stand-in for the part of the UserStore the marks use, with a failure switch (D-ARCH-04).
// Only tests import this file.
import type { PlaceSnap, UserStore, VisitedRow, WishRow } from '@rocks/core/ports'
import type { MarksUser } from './marks'

export class FakeMarksUser implements MarksUser {
  visited = new Map<string, VisitedRow>()
  wishlist = new Map<string, WishRow>()
  /** When set, every write rejects with this error. */
  failWith: Error | null = null
  /** Errors for the next writes, one each, in the order the writes reach the store. */
  private readonly failQueue: Error[] = []
  failNext(e: Error): void {
    this.failQueue.push(e)
  }
  /** Writes in the order they were made, for tests that look at order. */
  readonly log: string[] = []
  /** When set, writes wait for this promise, so a test can look at the state between the call and its commit. */
  hold: Promise<void> | null = null

  private async gate(what: string): Promise<void> {
    this.log.push(what)
    // Read when the write reaches the store, before it waits, so a test can change it while an earlier write is held.
    const fail = this.failQueue.shift() ?? this.failWith
    if (this.hold) await this.hold
    if (fail) throw fail
  }

  async visitedPage(limit: number, offset: number): Promise<VisitedRow[]> {
    const rows = [...this.visited.values()].filter((r) => r.removed === 0)
    rows.sort((a, b) => (a.visitedOn < b.visitedOn ? 1 : a.visitedOn > b.visitedOn ? -1 : a.placeId < b.placeId ? -1 : 1))
    return rows.slice(offset, offset + limit)
  }
  async wishlistPage(limit: number, offset: number): Promise<WishRow[]> {
    const rows = [...this.wishlist.values()].filter((r) => r.removed === 0)
    rows.sort((a, b) => (a.addedOn < b.addedOn ? 1 : a.addedOn > b.addedOn ? -1 : a.placeId < b.placeId ? -1 : 1))
    return rows.slice(offset, offset + limit)
  }
  async setVisited(snap: PlaceSnap, on: string, source: string, now: number): Promise<void> {
    await this.gate(`setVisited ${snap.placeId} ${on}`)
    this.visited.set(snap.placeId, {
      placeId: snap.placeId,
      visitedOn: on,
      snapName: snap.name,
      snapLayer: snap.layer,
      snapLat5: snap.lat5,
      snapLon5: snap.lon5,
      source,
      updatedAt: now,
      removed: 0,
      dirty: 1,
    })
  }
  async clearVisited(placeId: string, now: number): Promise<void> {
    await this.gate(`clearVisited ${placeId}`)
    const r = this.visited.get(placeId)
    if (r) this.visited.set(placeId, { ...r, removed: 1, dirty: 1, updatedAt: now })
  }
  async setWishlist(snap: PlaceSnap, on: string, now: number): Promise<void> {
    await this.gate(`setWishlist ${snap.placeId} ${on}`)
    this.wishlist.set(snap.placeId, {
      placeId: snap.placeId,
      addedOn: on,
      snapName: snap.name,
      snapLayer: snap.layer,
      snapLat5: snap.lat5,
      snapLon5: snap.lon5,
      updatedAt: now,
      removed: 0,
      dirty: 1,
    })
  }
  async clearWishlist(placeId: string, now: number): Promise<void> {
    await this.gate(`clearWishlist ${placeId}`)
    const r = this.wishlist.get(placeId)
    if (r) this.wishlist.set(placeId, { ...r, removed: 1, dirty: 1, updatedAt: now })
  }
}

/** The compile-time check that a real UserStore fits the subset the marks need. */
export function asMarksUser(u: UserStore): MarksUser {
  return u
}
