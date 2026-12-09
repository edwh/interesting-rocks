// The `community` job (architecture 8.3) and the cache behind it: what the server says about the places the person looks at,
// kept in the user database so the place card can show it with no connection (ux.md S-08 "Recent visits"). The phone does not
// download the status of every place. It asks (E15) for the places the person has open or has reported on, at most once per
// place in ten minutes, and then follows the changes feed (E16) from a cursor to keep those places current; a change to a place
// that is not on the phone is not stored. A body is stored only as the status parser reads it, so nothing the app does not
// understand is kept. A failure leaves the cache as it was and is thrown for the engine, which decides about retrying.

import type { CommunityStatus } from '../api/types'
import type { Clock } from '../ports/clock'
import type { AppLog } from '../ports/log'
import type { UserStore } from '../ports/storage'
import { parseChangeItem, parseStatus, parseStatusBody, type CachedStatus } from '../reports/status'
import type { ServerApi } from '../server/api'
import { ServerError } from '../server/error'
import type { JobResult, SyncJob, SyncJobContext } from './engine'

export type StatusStore = Pick<UserStore, 'getStatus' | 'putStatus' | 'pruneStatus' | 'getSync' | 'setSync'>

export const COMMUNITY_KEYS = {
  /** Where this phone has read the changes feed up to (an opaque number from the server). */
  cursor: 'community.cursor',
  /** When the cursor was last moved, epoch ms. */
  cursorAt: 'community.cursorAt',
} as const

/** A place is asked about at most once in this long (architecture 8.3). */
export const MIN_REFRESH_GAP_MS = 10 * 60 * 1000
/** data.md 6.3: the cache keeps at most this many places. */
export const STATUS_MAX_ROWS = 2000
/** The server keeps removal markers 400 days, so a cursor older than 300 days is dropped (api.md 9.2). */
export const CURSOR_MAX_AGE_MS = 300 * 24 * 60 * 60 * 1000

const ASK_CHUNK = 100
const FEED_PAGE = 500
const FEED_MAX_PAGES = 40

export interface CommunityDeps {
  store: StatusStore
  api: Pick<ServerApi, 'status' | 'statusChanges'>
  clock: Clock
  log: Pick<AppLog, 'debug' | 'info' | 'warn' | 'error'>
}

/** The body of a place the server has no record for: cached as "nothing yet", which is not the same as "never asked". */
const emptyBody = (id: string): string => JSON.stringify({ id })
const bodyOf = (s: CommunityStatus): string => JSON.stringify(s)

export class CommunityStatusCache {
  private readonly d: CommunityDeps
  constructor(deps: CommunityDeps) {
    this.d = deps
  }

  /** What the phone holds for a place, or null when it has never asked (or what it holds cannot be read). */
  async cached(placeId: string): Promise<CachedStatus | null> {
    const row = (await this.d.store.getStatus([placeId])).get(placeId)
    if (!row) return null
    const status = parseStatusBody(row.body)
    return status === null ? null : { status, fetchedAt: row.fetchedAt }
  }

  /** The ids, from those given, that have not been asked about within the gap. */
  async due(ids: readonly string[]): Promise<string[]> {
    const unique = [...new Set(ids)]
    if (unique.length === 0) return []
    const have = new Map<string, { body: string; fetchedAt: number }>()
    for (let i = 0; i < unique.length; i += 500) for (const [k, v] of await this.d.store.getStatus(unique.slice(i, i + 500))) have.set(k, v)
    const now = this.d.clock.now()
    return unique.filter((id) => {
      const row = have.get(id)
      return row === undefined || now - row.fetchedAt >= MIN_REFRESH_GAP_MS || row.fetchedAt > now
    })
  }

  /**
   * Asks the server about the places that are due (all of them when `force`), a hundred at a time, and stores each answer.
   * A place with no record is stored as "nothing yet". The first answer sets the cursor of the changes feed.
   */
  async refresh(ids: readonly string[], o: { force?: boolean } = {}): Promise<void> {
    const want = o.force === true ? [...new Set(ids)] : await this.due(ids)
    for (let i = 0; i < want.length; i += ASK_CHUNK) {
      const chunk = want.slice(i, i + ASK_CHUNK)
      const res = await this.d.api.status(chunk)
      const answered = new Map<string, CommunityStatus>()
      for (const raw of res.status) {
        const s = parseStatus(raw)
        if (s !== null && chunk.includes(s.id)) answered.set(s.id, s)
      }
      const now = this.d.clock.now()
      await this.d.store.putStatus(chunk.map((id) => ({ placeId: id, body: answered.has(id) ? bodyOf(answered.get(id) as CommunityStatus) : emptyBody(id), fetchedAt: now })))
      if (typeof res.asOf === 'string' && res.asOf !== '' && !(await this.cursor())) await this.setCursor(res.asOf)
    }
    if (want.length > 0) await this.d.store.pruneStatus(STATUS_MAX_ROWS)
  }

  /**
   * Reads the changes feed from the cursor and applies each item that concerns a place on the phone. With no cursor there is
   * nothing to follow. A cursor the server does not know, or one over 300 days old, is dropped and `watched` is asked again.
   */
  async followChanges(watched: readonly string[] = []): Promise<void> {
    const cursor = await this.cursor()
    if (!cursor) return
    const at = Number(await this.d.store.getSync(COMMUNITY_KEYS.cursorAt))
    if (Number.isFinite(at) && this.d.clock.now() - at > CURSOR_MAX_AGE_MS) {
      await this.restart(watched)
      return
    }
    let since = cursor
    for (let page = 0; page < FEED_MAX_PAGES; page++) {
      let res
      try {
        res = await this.d.api.statusChanges({ since, limit: FEED_PAGE })
      } catch (e) {
        if (e instanceof ServerError && e.code === 'cursor_mismatch') {
          this.d.log.info('community', 'the server does not know the cursor: starting again')
          await this.restart(watched)
          return
        }
        throw e
      }
      const items = res.items.map(parseChangeItem).filter((x): x is NonNullable<typeof x> => x !== null)
      if (items.length > 0) {
        const have = new Set<string>()
        const ids = items.map((i) => i.id)
        for (let i = 0; i < ids.length; i += 500) for (const k of (await this.d.store.getStatus(ids.slice(i, i + 500))).keys()) have.add(k)
        const now = this.d.clock.now()
        const rows = items.filter((i) => have.has(i.id)).map((i) => ({ placeId: i.id, body: 'removed' in i ? emptyBody(i.id) : bodyOf(i), fetchedAt: now }))
        if (rows.length > 0) await this.d.store.putStatus(rows)
      }
      since = res.cursor
      await this.setCursor(res.cursor)
      if (!res.more) return
    }
  }

  private async restart(watched: readonly string[]): Promise<void> {
    await this.d.store.setSync(COMMUNITY_KEYS.cursor, '')
    await this.d.store.setSync(COMMUNITY_KEYS.cursorAt, '')
    await this.refresh(watched, { force: true })
  }

  private async cursor(): Promise<string> {
    return (await this.d.store.getSync(COMMUNITY_KEYS.cursor)) ?? ''
  }
  private async setCursor(value: string): Promise<void> {
    await this.d.store.setSync(COMMUNITY_KEYS.cursor, value)
    await this.d.store.setSync(COMMUNITY_KEYS.cursorAt, String(this.d.clock.now()))
  }
}

export interface CommunityJobDeps {
  cache: Pick<CommunityStatusCache, 'refresh' | 'followChanges' | 'due'>
  /** The places the person has open or has reported on: the app keeps this list. */
  watched: () => readonly string[] | Promise<readonly string[]>
}

export class CommunityJob implements SyncJob {
  readonly name = 'community'
  readonly needsNetwork = true
  /** The status is public: every device may ask, signed in or not. */
  readonly needsSignIn = false
  private readonly d: CommunityJobDeps
  constructor(deps: CommunityJobDeps) {
    this.d = deps
  }

  async hasWork(): Promise<boolean> {
    return (await this.d.cache.due(await this.d.watched())).length > 0
  }

  async run(ctx: SyncJobContext): Promise<JobResult> {
    const watched = await this.d.watched()
    if (watched.length > 0) await this.d.cache.refresh(watched, { force: ctx.reason === 'manual' })
    await this.d.cache.followChanges(watched)
    return {}
  }
}
