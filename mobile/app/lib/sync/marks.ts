// The marks job as the app runs it (architecture.md 8.3): core's MarksJob does the protocol; this adds what only the app
// knows. Before each run the phone's rows are made to belong to the signed-in account (a different account's synced rows are
// set aside, api.md 17), and after a run that changed rows the marks store is told to read them again.
import type { AccountInfo } from '@rocks/core/api'
import type { UserStore } from '@rocks/core/ports'
import type { Clock } from '@rocks/core/ports'
import type { AppLog } from '@rocks/core/ports'
import type { ServerApi } from '@rocks/core/server'
import { MarksJob, SYNC_KEYS } from '@rocks/core/sync'
import type { JobResult, SyncJob, SyncJobContext, MarksStore } from '@rocks/core/sync'

/** sync_state key: the syncId of the account whose rows this phone holds (see UserStore.setAsideMarks). */
export const OWNER_KEY = 'marks.account'

/**
 * How long the marks and reports of an account put aside are kept for it (decision I-36): an account that has not signed in on
 * this phone again for this long loses what was kept here for it, unsent marks and reports included.
 */
export const ASIDE_MAX_AGE_MS = 90 * 86_400_000

type OwnerStore = Pick<UserStore, 'getSync' | 'setSync' | 'setAsideMarks' | 'restoreAsideMarks' | 'claimMarks' | 'pruneAside'>

/**
 * Makes the visited and wishlist rows belong to `syncId` (decision I-36). When another account's rows are there they are put
 * aside, sent or not, to wait for that account, and rows set aside earlier for this account come back. Rows of no account
 * (made before the rule) become this account's. Then the housekeeping: what was put aside for an account that has not been
 * back for ASIDE_MAX_AGE_MS goes. Returns whether any row moved, so the marks store knows to read again.
 */
export async function adoptAccountRows(store: OwnerStore, syncId: string, now: number): Promise<boolean> {
  const owner = await store.getSync(OWNER_KEY)
  let moved = false
  if (owner !== syncId) {
    if (owner !== null && owner !== '') moved = (await store.setAsideMarks(owner)) > 0
    if ((await store.restoreAsideMarks(syncId)) > 0) moved = true
    await store.setSync(OWNER_KEY, syncId)
  }
  await store.claimMarks(syncId)
  await store.pruneAside(now, ASIDE_MAX_AGE_MS)
  return moved
}

export interface AccountMarksDeps {
  store: UserStore
  api: Pick<ServerApi, 'sync'>
  clock: Clock
  account: () => AccountInfo | null
  log: Pick<AppLog, 'debug' | 'info' | 'warn'>
  /** Rows changed under the marks store (a pull applied rows, or an account's rows were set aside): read them again. */
  onRowsChanged: () => void | Promise<void>
  /** The phone clock is this far off the server's (milliseconds to add); read after every run. */
  onSkew?: (ms: number) => void
}

export class AccountMarksJob implements SyncJob {
  readonly name = 'marks'
  readonly needsNetwork = true
  readonly needsSignIn = true
  private applied = 0
  private readonly inner: MarksJob
  private readonly d: AccountMarksDeps

  constructor(deps: AccountMarksDeps) {
    this.d = deps
    const store = deps.store
    // The same store, counting the rows a pull applies.
    const counting: MarksStore = {
      dirtyVisited: (n) => store.dirtyVisited(n),
      dirtyWishlist: (n) => store.dirtyWishlist(n),
      markVisitedPushed: (ids, at) => store.markVisitedPushed(ids, at),
      markWishlistPushed: (ids, at) => store.markWishlistPushed(ids, at),
      restampVisited: (id, from, to) => store.restampVisited(id, from, to),
      restampWishlist: (id, from, to) => store.restampWishlist(id, from, to),
      applyRemoteVisited: async (rows) => {
        this.applied += rows.length
        await store.applyRemoteVisited(rows)
      },
      applyRemoteWishlist: async (rows) => {
        this.applied += rows.length
        await store.applyRemoteWishlist(rows)
      },
      getSync: (k) => store.getSync(k),
      setSync: (k, v) => store.setSync(k, v),
    }
    this.inner = new MarksJob({ store: counting, api: deps.api, clock: deps.clock, account: deps.account, log: deps.log })
  }

  hasWork(): Promise<boolean> {
    return this.inner.hasWork()
  }

  async run(ctx: SyncJobContext): Promise<JobResult | void> {
    const acct = this.d.account()
    if (acct === null) return { skipped: 'not_signed_in' }
    this.applied = 0
    let changed = false
    try {
      changed = await adoptAccountRows(this.d.store, acct.syncId, this.d.clock.now())
      return await this.inner.run(ctx)
    } finally {
      if (changed || this.applied > 0) await this.d.onRowsChanged()
      const skew = Number((await this.d.store.getSync(SYNC_KEYS.skew)) ?? 0)
      this.d.onSkew?.(Number.isFinite(skew) ? skew : 0)
    }
  }
}
