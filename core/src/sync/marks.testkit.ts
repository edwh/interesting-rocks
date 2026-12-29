// The visited, wishlist and sync_state half of the user store in memory, with the semantics written in storage.ts.
import type { PlaceSnap, VisitedRow, WishRow } from '../ports/storage'
import type { MarksStore } from './marksJob'

export class MemoryMarksStore implements MarksStore {
  readonly visited = new Map<string, VisitedRow>()
  readonly wishlist = new Map<string, WishRow>()
  readonly sync = new Map<string, string>()
  /** Called after every dirty read: lets a test change a row while "the request is in flight". */
  onDirtyRead: (() => void) | null = null

  async setVisited(snap: PlaceSnap, on: string, source: string, now: number): Promise<void> {
    this.visited.set(snap.placeId, { placeId: snap.placeId, visitedOn: on, snapName: snap.name, snapLayer: snap.layer, snapLat5: snap.lat5, snapLon5: snap.lon5, source, updatedAt: now, removed: 0, dirty: 1 })
  }
  async clearVisited(placeId: string, now: number): Promise<void> {
    const r = this.visited.get(placeId)
    if (r) this.visited.set(placeId, { ...r, removed: 1, dirty: 1, updatedAt: now })
  }
  async setWishlist(snap: PlaceSnap, on: string, now: number): Promise<void> {
    this.wishlist.set(snap.placeId, { placeId: snap.placeId, addedOn: on, snapName: snap.name, snapLayer: snap.layer, snapLat5: snap.lat5, snapLon5: snap.lon5, updatedAt: now, removed: 0, dirty: 1 })
  }
  async clearWishlist(placeId: string, now: number): Promise<void> {
    const r = this.wishlist.get(placeId)
    if (r) this.wishlist.set(placeId, { ...r, removed: 1, dirty: 1, updatedAt: now })
  }
  async dirtyVisited(limit: number): Promise<VisitedRow[]> {
    const rows = [...this.visited.values()].filter((r) => r.dirty === 1).sort((a, b) => a.updatedAt - b.updatedAt).slice(0, Math.min(limit, 200))
    this.onDirtyRead?.()
    return rows.map((r) => ({ ...r }))
  }
  async dirtyWishlist(limit: number): Promise<WishRow[]> {
    return [...this.wishlist.values()].filter((r) => r.dirty === 1).sort((a, b) => a.updatedAt - b.updatedAt).slice(0, Math.min(limit, 200)).map((r) => ({ ...r }))
  }
  async markVisitedPushed(ids: readonly string[], upTo: number): Promise<void> {
    for (const id of ids) {
      const r = this.visited.get(id)
      if (r && r.updatedAt <= upTo) {
        if (r.removed === 1) this.visited.delete(id)
        else this.visited.set(id, { ...r, dirty: 0 })
      }
    }
  }
  async markWishlistPushed(ids: readonly string[], upTo: number): Promise<void> {
    for (const id of ids) {
      const r = this.wishlist.get(id)
      if (r && r.updatedAt <= upTo) {
        if (r.removed === 1) this.wishlist.delete(id)
        else this.wishlist.set(id, { ...r, dirty: 0 })
      }
    }
  }
  async restampVisited(id: string, from: number, to: number): Promise<void> {
    const r = this.visited.get(id)
    if (r && r.dirty === 1 && r.updatedAt === from) this.visited.set(id, { ...r, updatedAt: to })
  }
  async restampWishlist(id: string, from: number, to: number): Promise<void> {
    const r = this.wishlist.get(id)
    if (r && r.dirty === 1 && r.updatedAt === from) this.wishlist.set(id, { ...r, updatedAt: to })
  }
  async applyRemoteVisited(rows: readonly VisitedRow[]): Promise<void> {
    for (const r of rows) {
      const have = this.visited.get(r.placeId)
      if (!have || r.updatedAt > have.updatedAt) this.visited.set(r.placeId, { ...r, dirty: 0 })
    }
  }
  async applyRemoteWishlist(rows: readonly WishRow[]): Promise<void> {
    for (const r of rows) {
      const have = this.wishlist.get(r.placeId)
      if (!have || r.updatedAt > have.updatedAt) this.wishlist.set(r.placeId, { ...r, dirty: 0 })
    }
  }
  async getSync(key: string): Promise<string | null> {
    return this.sync.get(key) ?? null
  }
  async setSync(key: string, value: string): Promise<void> {
    this.sync.set(key, value)
  }
}
