// Visited and want to visit, kept on the phone (REQ-09, D-ARCH-17). Optimistic: the state changes first, then the
// user database commits, and a failed commit puts the last committed value back and says so. Dates are local
// calendar days made from the clock (BUG-009). The marks store (stores/marks.ts) wraps this class for Vue.
//
// Seam for the sync milestone: the user database rows carry `dirty = 1` from every write here, so the sync job
// that comes with accounts finds them without any change to this file.
import { isValidVisitDay, todayLocal } from '@rocks/core/places'
import type { DayClock } from '@rocks/core/places'
import type { PlaceSnap, UserStore } from '@rocks/core/ports'

/** The part of the UserStore the marks use. A real UserStore fits. */
export type MarksUser = Pick<
  UserStore,
  'visitedPage' | 'wishlistPage' | 'setVisited' | 'clearVisited' | 'setWishlist' | 'clearWishlist'
>

/** One saved place: the day, and what was known of the place when it was saved. */
export interface MarkEntry {
  on: string
  snap: PlaceSnap
}

export interface MarksDeps {
  user: MarksUser
  clock: DayClock
  /**
   * Milliseconds to add to the phone clock when stamping a change (the skew the marks job keeps, D-API-26): a phone a day
   * ahead would otherwise have its removals turned away (decision I-79). The day itself stays the phone's.
   */
  correctionMs?: () => number
  /** A write failed and was undone; the store says so in a toast. */
  onFail: (error: unknown) => void
  /** The visited or wanted sets changed (after load, after each optimistic change and after each revert). */
  onChange: () => void
}

const PAGE = 500
/** The user database holds at most 20,000 visited rows (data.md 8.3); the same bound stops a runaway loop. */
const MAX_ROWS = 50_000

/** One list (visited or wanted) with its last committed state, so a failure knows what to go back to. */
class MarkList {
  readonly now = new Map<string, MarkEntry>()
  private readonly committed = new Map<string, MarkEntry | null>()
  private readonly seq = new Map<string, number>()
  private readonly tail = new Map<string, Promise<void>>()

  constructor(
    private readonly save: (e: MarkEntry, nowMs: number) => Promise<void>,
    private readonly drop: (id: string, nowMs: number) => Promise<void>,
    private readonly deps: MarksDeps,
  ) {}

  fill(entries: Iterable<[string, MarkEntry]>): void {
    this.now.clear()
    this.committed.clear()
    for (const [id, e] of entries) {
      this.now.set(id, e)
      this.committed.set(id, e)
    }
  }

  /** Sets (entry) or clears (null) one place. Resolves true when the write was committed. */
  write(id: string, next: MarkEntry | null): Promise<boolean> {
    const mine = (this.seq.get(id) ?? 0) + 1
    this.seq.set(id, mine)
    if (next) this.now.set(id, next)
    else this.now.delete(id)
    this.deps.onChange()
    const nowMs = this.deps.clock.now() + (this.deps.correctionMs?.() ?? 0)
    // Writes to one place reach the database in the order they were made.
    const run = (this.tail.get(id) ?? Promise.resolve()).then(() => (next ? this.save(next, nowMs) : this.drop(id, nowMs)))
    this.tail.set(id, run.then(() => undefined, () => undefined))
    return run.then(
      () => {
        this.committed.set(id, next)
        return true
      },
      (error: unknown) => {
        // Only the latest write puts the last committed state back; an earlier failure leaves a later mark alone.
        if (this.seq.get(id) === mine) {
          const back = this.committed.get(id) ?? null
          if (back) this.now.set(id, back)
          else this.now.delete(id)
          this.deps.onChange()
        }
        this.deps.onFail(error)
        return false
      },
    )
  }
}

export class Marks {
  private readonly deps: MarksDeps
  private readonly visitedList: MarkList
  private readonly wantedList: MarkList

  constructor(deps: MarksDeps) {
    this.deps = deps
    const { user } = deps
    this.visitedList = new MarkList(
      (e, nowMs) => user.setVisited(e.snap, e.on, 'local', nowMs),
      (id, nowMs) => user.clearVisited(id, nowMs),
      deps,
    )
    this.wantedList = new MarkList(
      (e, nowMs) => user.setWishlist(e.snap, e.on, nowMs),
      (id, nowMs) => user.clearWishlist(id, nowMs),
      deps,
    )
  }

  get visited(): ReadonlyMap<string, MarkEntry> {
    return this.visitedList.now
  }
  get wanted(): ReadonlyMap<string, MarkEntry> {
    return this.wantedList.now
  }
  visitedIds(): Set<string> {
    return new Set(this.visitedList.now.keys())
  }
  wantedIds(): Set<string> {
    return new Set(this.wantedList.now.keys())
  }
  today(): string {
    return todayLocal(this.deps.clock)
  }

  /** Reads both lists from the user database, every page. */
  async load(): Promise<void> {
    const visited: [string, MarkEntry][] = []
    for (let off = 0; off < MAX_ROWS; off += PAGE) {
      const rows = await this.deps.user.visitedPage(PAGE, off)
      for (const r of rows) visited.push([r.placeId, { on: r.visitedOn, snap: { placeId: r.placeId, name: r.snapName, layer: r.snapLayer, lat5: r.snapLat5, lon5: r.snapLon5 } }])
      if (rows.length < PAGE) break
    }
    const wanted: [string, MarkEntry][] = []
    for (let off = 0; off < MAX_ROWS; off += PAGE) {
      const rows = await this.deps.user.wishlistPage(PAGE, off)
      for (const r of rows) wanted.push([r.placeId, { on: r.addedOn, snap: { placeId: r.placeId, name: r.snapName, layer: r.snapLayer, lat5: r.snapLat5, lon5: r.snapLon5 } }])
      if (rows.length < PAGE) break
    }
    this.visitedList.fill(visited)
    this.wantedList.fill(wanted)
    this.deps.onChange()
  }

  /**
   * Marks a place visited on `on` (today when absent). A date that is not a real day, or is after today, is refused
   * and nothing is written. Marking again on another day changes the date.
   */
  markVisited(snap: PlaceSnap, on?: string): Promise<boolean> {
    const day = on ?? this.today()
    if (!isValidVisitDay(day, this.today())) return Promise.resolve(false)
    return this.visitedList.write(snap.placeId, { on: day, snap })
  }
  clearVisited(id: string): Promise<boolean> {
    if (!this.visitedList.now.has(id)) return Promise.resolve(true)
    return this.visitedList.write(id, null)
  }
  /** Adds a place to the list with today as the day it was added, or leaves an existing entry as it is. */
  setWanted(snap: PlaceSnap, on?: string): Promise<boolean> {
    return this.wantedList.write(snap.placeId, { on: on ?? this.today(), snap })
  }
  clearWanted(id: string): Promise<boolean> {
    if (!this.wantedList.now.has(id)) return Promise.resolve(true)
    return this.wantedList.write(id, null)
  }
}
