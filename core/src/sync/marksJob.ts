// The `marks` job (architecture 8.3): send the changed visited and wishlist rows, apply the account's, keep the cursor.
// Written against the small slices of the user store and the server API it needs, so the app wires it to the real ones and
// the tests to memory. The protocol is api.md section 7; the merge rule is merge.ts.

import type { AccountInfo, SyncPushItem, SyncRequest, SyncResponse } from '../api/types'
import type { Clock } from '../ports/clock'
import type { AppLog } from '../ports/log'
import type { UserStore, VisitedRow, WishRow } from '../ports/storage'
import type { ServerApi } from '../server/api'
import { ServerError } from '../server/error'
import type { JobResult, SyncJob, SyncJobContext } from './engine'
import { skewCorrection, stampAt } from './merge'
import { syncRowToVisited, syncRowToWish, visitedToPush, wishToPush } from './rows'

export type MarksStore = Pick<
  UserStore,
  | 'dirtyVisited'
  | 'dirtyWishlist'
  | 'markVisitedPushed'
  | 'markWishlistPushed'
  | 'restampVisited'
  | 'restampWishlist'
  | 'applyRemoteVisited'
  | 'applyRemoteWishlist'
  | 'getSync'
  | 'setSync'
>

/** Keys in the user database's sync_state table (data.md 6.3). */
export const SYNC_KEYS = {
  /** "<syncId>.<seq>": where this phone has read the account's changes up to. */
  cursor: 'marks.cursor',
  /** Milliseconds to add to the phone clock when stamping a new mark; 0 unless the clock is over 5 minutes off (D-API-26). */
  skew: 'marks.skewMs',
} as const

export interface MarksJobDeps {
  store: MarksStore
  api: Pick<ServerApi, 'sync'>
  clock: Clock
  /** The signed-in account, or null. */
  account: () => AccountInfo | null
  log: Pick<AppLog, 'debug' | 'info' | 'warn'>
}

const BATCH = 200
const MAX_PAGES = 100

export class MarksJob implements SyncJob {
  readonly name = 'marks'
  readonly needsNetwork = true
  readonly needsSignIn = true
  private readonly d: MarksJobDeps

  constructor(deps: MarksJobDeps) {
    this.d = deps
  }

  async hasWork(): Promise<boolean> {
    if (this.d.account() === null) return false
    return (await this.d.store.dirtyVisited(1)).length > 0 || (await this.d.store.dirtyWishlist(1)).length > 0
  }

  async run(_ctx: SyncJobContext): Promise<JobResult> {
    const acct = this.d.account()
    if (acct === null) return { skipped: 'not_signed_in' }
    const store = this.d.store
    let cursor = await store.getSync(SYNC_KEYS.cursor)
    if (cursor !== null && !cursor.startsWith(`${acct.syncId}.`)) {
      // The cursor is from another account: its rows are not ours to compare against. Start again (D-API-24).
      cursor = null
      await store.setSync(SYNC_KEYS.cursor, '')
    }
    if (cursor === '') cursor = null

    let retriedMismatch = false
    let restamped = false
    let needFull = false
    for (let page = 0; page < MAX_PAGES; ) {
      const dv = await store.dirtyVisited(BATCH)
      const dw = await store.dirtyWishlist(BATCH)
      const items: SyncPushItem[] = [...dv.map(visitedToPush), ...dw.map(wishToPush)]
      const req: SyncRequest = { items, ...(cursor ? { cursor } : {}) }
      let res: SyncResponse
      try {
        res = await this.d.api.sync(req)
      } catch (e) {
        if (e instanceof ServerError && e.code === 'cursor_mismatch' && !retriedMismatch) {
          retriedMismatch = true
          cursor = null
          await store.setSync(SYNC_KEYS.cursor, '')
          continue
        }
        throw e
      }
      page++

      // Apply what came back, then say which of ours are done, then keep the cursor: a crash between any two leaves
      // the next run correct (the cursor moves last).
      const visited = res.items.filter((r) => r.kind === 'visited').map(syncRowToVisited)
      const wish = res.items.filter((r) => r.kind === 'wishlist').map(syncRowToWish)
      if (visited.length) await store.applyRemoteVisited(visited)
      if (wish.length) await store.applyRemoteWishlist(wish)
      for (const r of res.rejected) this.d.log.warn('marks', `a row was rejected: ${r.reason}`)
      // A row turned away only for its time (the phone clock is over a day ahead) is not dropped: a removal dropped here would
      // leave a shared visit page up for good (decision I-79). It is stamped again with the server's time and stays dirty;
      // every other rejection is final, as before. Once per run, so a server that keeps refusing cannot make a loop.
      const skew = skewCorrection(res.serverNowMs, this.d.clock.now())
      const late = restamped ? [] : res.rejected.filter((r) => r.reason === 'at_in_future')
      const keepV = new Set(late.filter((r) => r.kind === 'visited').map((r) => r.placeId))
      const keepW = new Set(late.filter((r) => r.kind === 'wishlist').map((r) => r.placeId))
      const to = stampAt(this.d.clock.now(), skew)
      for (const r of dv) if (keepV.has(r.placeId)) await store.restampVisited(r.placeId, r.updatedAt, to)
      for (const r of dw) if (keepW.has(r.placeId)) await store.restampWishlist(r.placeId, r.updatedAt, to)
      await this.markPushed(
        dv.filter((r) => !keepV.has(r.placeId)),
        dw.filter((r) => !keepW.has(r.placeId)),
      )
      const again = keepV.size + keepW.size > 0
      if (again) restamped = true
      for (const l of res.lost) {
        const came = res.items.some((r) => r.kind === l.kind && r.placeId === l.placeId && r.at >= l.winner.at)
        if (!came) needFull = true
      }
      this.d.log.debug('marks', `synced ${items.length} sent, ${res.items.length} received`)
      cursor = res.cursor
      await store.setSync(SYNC_KEYS.cursor, needFull ? '' : res.cursor)
      await store.setSync(SYNC_KEYS.skew, String(skew))
      if (needFull) {
        // A row of ours lost to a row this phone has not been sent: read everything again next time.
        cursor = null
        needFull = false
        if (!res.more && !again && dv.length < BATCH && dw.length < BATCH) return {}
      }
      if (!res.more && !again && dv.length < BATCH && dw.length < BATCH) return {}
    }
    return {}
  }

  private async markPushed(dv: VisitedRow[], dw: WishRow[]): Promise<void> {
    for (const [at, ids] of groupByUpdatedAt(dv)) await this.d.store.markVisitedPushed(ids, at)
    for (const [at, ids] of groupByUpdatedAt(dw)) await this.d.store.markWishlistPushed(ids, at)
  }
}

/** Rows grouped by their updated_at, so each group is marked pushed only up to its own stamp (a row edited since stays dirty). */
function groupByUpdatedAt(rows: { placeId: string; updatedAt: number }[]): Map<number, string[]> {
  const m = new Map<number, string[]>()
  for (const r of rows) {
    const g = m.get(r.updatedAt)
    if (g) g.push(r.placeId)
    else m.set(r.updatedAt, [r.placeId])
  }
  return m
}
