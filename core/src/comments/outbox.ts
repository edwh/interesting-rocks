// The comment outbox (comments.md sections 2.5 to 2.9, 3.1 and 3.2): a state machine over the user database's my_comments
// rows. A comment the person writes is saved at once under the account signed in now (I-36), shown offline in every state,
// and sent by the `comments` job, one at a time, oldest first, only under that account, with its client id as the
// idempotency key (E45), so a repeat after a lost answer is answered 200 and never makes a second comment. Removals go by
// E48. The refresh from E47 brings the person's comments from their other phones and the owner's decisions and reasons back.
// With the server's feature flag off nothing is sent or asked. Row states: queued, sending, sent, failed, removing; a row
// the server says is removed is deleted. Nothing here logs the text of a comment, a name or a token.

import type { CommentResponse, MyCommentItem, MyCommentListResponse } from '../api/types'
import type { Clock } from '../ports/clock'
import type { AppLog } from '../ports/log'
import type { MyCommentRow, UserStore } from '../ports/storage'
import { reportIdTime } from '../reports/id'
import type { StoredError } from '../reports/outbox'
import type { ServerApi } from '../server/api'
import { badResponse, classifyTransport, ServerError } from '../server/error'
import { featureKnownOn } from '../server/featureOn'
import { buildCommentRecord, commentText, type CommentInput, type CommentRecord } from './record'
import { isUnsent } from './status'

export type CommentStore = Pick<
  UserStore,
  'insertMyComment' | 'getMyComment' | 'listMyComments' | 'nextMyCommentToSend' | 'updateMyComment' | 'deleteMyComment' | 'getSync' | 'setSync'
>

/** Own comments are read again from the server (E47) at most this often (comments.md 3.2: "at most once a minute"). */
export const COMMENT_NEWS_MIN_GAP_MS = 60000
/** 20 comments already waiting to be checked: the rest wait this long before the next try (comment_limit, reason pending). */
export const COMMENT_PENDING_WAIT_MS = 6 * 3600000
/** A Retry-After longer than the engine's longest back-off is kept here, so the next tries are not refused for nothing. */
export const COMMENT_NOT_BEFORE_KEY = 'comments.notBefore'
const ENGINE_LONGEST_WAIT_MS = 900000
/** E47 pages of 500 (the most the server holds per account in pending or accepted), at most ten (comments.md 3.2). */
const E47_PAGE = 500
const E47_PAGES = 10
const LIST_MAX = 500
/** The states a person sees; a row being removed has left their card and list already. */
const VISIBLE = ['queued', 'sending', 'sent', 'failed'] as const

export interface CommentOutboxDeps {
  store: CommentStore
  api: Pick<ServerApi, 'comments'>
  clock: Clock
  log: Pick<AppLog, 'debug' | 'info' | 'warn' | 'error'>
  /** The syncId of the account signed in now, or null. */
  account: () => string | null
  /** The server's `features.comments` as last read (E03). False, or not yet known: nothing is sent or asked. */
  enabled: () => boolean
  /** E45 answered 404: the server has comments switched off. */
  onDisabled?: () => void
  /**
   * Reads E03 again and says whether `features.comments` is on now. A removal answered 404 counts as done only when this says
   * yes (decision I-79): with the feature off the route is missing and also answers 404. Without it, such a removal is kept.
   */
  confirmEnabled?: () => Promise<boolean>
  /** Ask the engine for a run (a comment was queued or removed, news was asked for). */
  trigger?: () => void
  /** Milliseconds to add to the phone clock to get server time (D-API-26), for the validation of ids and days. */
  clockCorrectionMs?: () => number
}

export interface CommentRun {
  sent: number
  failed: number
  removed: number
  refreshed: boolean
}

export type CommentSaveResult = { ok: true; clientId: string } | { ok: false; status: number; field: string; reason: string }

/** The place as the form saw it, kept with the row so the list can name it even after it leaves the data. */
export interface CommentPlaceSnapshot {
  name: string
  layer: string
  /** [lat, lon] at 5 decimals; absent for a comment learnt of from E47 (which gives no position). */
  pos?: readonly [number, number]
}

export class CommentOutbox {
  private readonly d: CommentOutboxDeps
  /** At start the refresh is due (comments.md 3.2: "at start"). */
  private newsAsked = true
  private lastNewsAt: number | null = null
  private listeners: (() => void)[] = []

  constructor(deps: CommentOutboxDeps) {
    this.d = deps
  }

  /** The server has comments switched on, as far as this phone knows. */
  isEnabled(): boolean {
    return this.d.enabled()
  }

  // ---- the person's actions ----

  /**
   * Saves a comment (Send on the form, comments.md 2.5): builds and checks the record as the server will, and writes the row
   * `queued` under the account signed in now; the job sends it. The same id with the same record again is a no-op.
   */
  async add(input: CommentInput): Promise<CommentSaveResult> {
    const acct = this.d.account()
    if (acct === null) return { ok: false, status: 403, field: '', reason: 'not_signed_in' }
    const built = buildCommentRecord(input, { nowMs: this.serverNow() })
    if (!built.ok) return { ok: false, status: built.status, field: built.field, reason: built.error === 'agreement_outdated' ? 'agreement_outdated' : built.reason }
    const rec = built.record
    const body = commentText(rec)
    const existing = await this.d.store.getMyComment(rec.id)
    if (existing) return existing.body === body ? { ok: true, clientId: rec.id } : { ok: false, status: 409, field: 'id', reason: 'id_in_use' }
    await this.insert(rec, body, acct)
    this.changed()
    this.d.trigger?.()
    return { ok: true, clientId: rec.id }
  }

  /**
   * "Send again" on a comment refused because the rules for comments changed (comments.md 2.9): after the agreement was
   * agreed again, the same words go as a new record with a new id, the agreement given and the credit name of now; the old
   * row is deleted. Only for a failed row of the signed-in account.
   */
  async sendAgain(clientId: string, o: { id: string; credit: string; agreement: { version: number; atMs: number } }): Promise<CommentSaveResult> {
    const acct = this.d.account()
    const old = await this.d.store.getMyComment(clientId)
    if (acct === null) return { ok: false, status: 403, field: '', reason: 'not_signed_in' }
    if (old === null || old.account !== acct || old.state !== 'failed') return { ok: false, status: 404, field: 'id', reason: 'not_found' }
    const was = recordOf(old)
    if (was === null) return { ok: false, status: 400, field: '', reason: 'local_corrupt' }
    const made = await this.add({ id: o.id, place: was.place, day: was.day, text: was.text, credit: o.credit, agreement: o.agreement })
    if (made.ok) {
      await this.d.store.deleteMyComment(clientId)
      this.changed()
    }
    return made
  }

  /**
   * "Remove this comment" (comments.md 2.8): one never sent goes from the phone at once ('deleted'); one the server may hold
   * (sent in any state, being sent, or tried before and possibly stored with its answer lost) is marked `removing` and the
   * removal (E48) is sent by the next run ('queued'). Either way it leaves the card and the list at once. Only the signed-in
   * account's own rows; null for any other or an unknown id.
   */
  async remove(clientId: string): Promise<'deleted' | 'queued' | null> {
    // The delete holds only while the row is as read: one the job has just marked as being sent is read again and removed as
    // one the server may hold (review 4, A4).
    for (let tries = 0; tries < 3; tries++) {
      const row = await this.d.store.getMyComment(clientId)
      const acct = this.d.account()
      if (!row || acct === null || row.account !== acct) return null
      let done: 'deleted' | 'queued'
      if (isUnsent(row)) {
        if (!(await this.d.store.deleteMyComment(clientId, { state: row.state, attempts: row.attempts }))) continue
        done = 'deleted'
      } else if (row.state === 'queued' || row.state === 'sending' || row.state === 'sent') {
        await this.d.store.updateMyComment(clientId, { state: 'removing' }, this.d.clock.now())
        this.d.trigger?.()
        done = 'queued'
      } else {
        return null
      }
      this.changed()
      return done
    }
    return null
  }

  /**
   * The person's own comments, newest first, in every state they can see (My reports' Comments tab): the signed-in
   * account's, or signed out the last account's (comments.md 3.1). A row the server holds as removed is not among them.
   */
  async mine(): Promise<MyCommentRow[]> {
    return (await this.d.store.listMyComments({ account: this.d.account() ?? null, states: VISIBLE, limit: LIST_MAX })).filter(shown)
  }

  /** The person's own comments on one place, newest first, in every state they can see (the card's section, comments.md 3.3). */
  async forPlace(placeId: string): Promise<MyCommentRow[]> {
    return (await this.d.store.listMyComments({ account: this.d.account() ?? null, placeId, states: VISIBLE, limit: LIST_MAX })).filter(shown)
  }

  /** One of the person's own comments in a state they can see; null otherwise (another account's, being removed, gone). */
  async one(clientId: string): Promise<MyCommentRow | null> {
    const row = await this.d.store.getMyComment(clientId)
    if (row === null || !(VISIBLE as readonly string[]).includes(row.state) || !shown(row)) return null
    const acct = this.d.account()
    if (acct !== null) return row.account === acct ? row : null
    return (await this.mine()).some((r) => r.clientId === clientId) ? row : null
  }

  /**
   * My reports' Comments tab or a card of a place holding own comments was opened, or the person signed in: read E47 on the
   * next run (at most once a minute; `fresh` lifts that, for a sign-in, when the last read was another account's).
   */
  askForNews(o: { fresh?: boolean } = {}): void {
    this.newsAsked = true
    if (o.fresh === true) this.lastNewsAt = null
    this.d.trigger?.()
  }

  /** Called whenever a row changes. Returns the function that stops it. */
  subscribe(cb: () => void): () => void {
    this.listeners.push(cb)
    return () => {
      this.listeners = this.listeners.filter((x) => x !== cb)
    }
  }

  /** The account was deleted: every comment of it went on the server (decision I-51), and its rows go from this phone. */
  async forgetAccount(account: string): Promise<number> {
    let n = 0
    for (;;) {
      const rows = await this.d.store.listMyComments({ account, limit: LIST_MAX })
      if (rows.length === 0) break
      for (const r of rows) {
        await this.d.store.deleteMyComment(r.clientId)
        n++
      }
    }
    this.changed()
    return n
  }

  // ---- sending ----

  /** Comments, removals and news a run could do: for the engine's tick. */
  async hasWork(): Promise<boolean> {
    const acct = this.d.account()
    if (acct === null || !this.d.enabled()) return false
    if (this.newsAsked && (this.lastNewsAt === null || this.d.clock.now() - this.lastNewsAt >= COMMENT_NEWS_MIN_GAP_MS)) return true
    if ((await this.d.store.listMyComments({ account: acct, states: ['sending', 'removing'], limit: 1 })).length > 0) return true
    const notBefore = Number((await this.d.store.getSync(COMMENT_NOT_BEFORE_KEY)) ?? 0) || 0
    return this.d.clock.now() >= notBefore && (await this.d.store.nextMyCommentToSend(acct, this.d.clock.now())) !== null
  }

  /** A row found `sending` at start was interrupted: it is queued again (the id makes a repeat safe). */
  async recover(): Promise<number> {
    const rows = await this.d.store.listMyComments({ states: ['sending'], limit: LIST_MAX })
    for (const r of rows) await this.d.store.updateMyComment(r.clientId, { state: 'queued' }, this.d.clock.now())
    return rows.length
  }

  /**
   * Sends every queued comment of the signed-in account, oldest first, one at a time; then every queued removal; then, when
   * asked, reads the account's comments from the server. A permanent refusal fails that comment and carries on. Any other
   * failure puts it back to queued and throws the ServerError for the engine to time (the one retry policy).
   */
  async sendDue(): Promise<CommentRun> {
    const run: CommentRun = { sent: 0, failed: 0, removed: 0, refreshed: false }
    const acct = this.d.account()
    if (acct === null || !this.d.enabled()) return run
    await this.recover()
    // Removals go first: a send that keeps failing must not hold back a removal (decision I-79).
    if (!(await this.removeDue(acct, run))) return run
    const notBefore = Number((await this.d.store.getSync(COMMENT_NOT_BEFORE_KEY)) ?? 0) || 0
    if (this.d.clock.now() >= notBefore) {
      for (;;) {
        if (this.d.account() !== acct || !this.d.enabled()) return run
        const row = await this.d.store.nextMyCommentToSend(acct, this.d.clock.now())
        if (!row) break
        if ((await this.sendOne(row, run)) === 'stop') break
      }
    }
    if (!(await this.removeDue(acct, run))) return run
    await this.refresh(acct, run)
    return run
  }

  /**
   * Sends the account's queued removals now, before a sign-out reaches the server (decision I-79), and says how many are
   * still waiting: the sign-out dialog tells the person so. A failure is only logged; what is left stays queued.
   */
  async sendRemovals(): Promise<number> {
    const acct = this.d.account()
    if (acct === null) return 0
    if (this.d.enabled()) {
      try {
        await this.removeDue(acct, { sent: 0, failed: 0, removed: 0, refreshed: false })
      } catch (e) {
        this.d.log.info('comments', `queued removals could not be sent: ${e instanceof ServerError ? (e.code ?? e.kind) : String(e)}`)
      }
    }
    return (await this.d.store.listMyComments({ account: acct, states: ['removing'], limit: LIST_MAX })).length
  }

  // ---- internals ----

  private serverNow(): number {
    return this.d.clock.now() + (this.d.clockCorrectionMs?.() ?? 0)
  }

  private changed(): void {
    for (const cb of this.listeners) cb()
  }

  private async insert(rec: CommentRecord, body: string, acct: string): Promise<void> {
    const snap: CommentPlaceSnapshot = { name: rec.place.name, layer: rec.place.layer, pos: rec.place.pos }
    await this.d.store.insertMyComment({
      clientId: rec.id,
      account: acct,
      state: 'queued',
      body,
      placeId: rec.place.id,
      placeSnapshot: JSON.stringify(snap),
      text: rec.text,
      credit: rec.credit,
      day: rec.day,
      createdAt: this.d.clock.now(),
    })
  }

  private async fail(row: MyCommentRow, code: string, run: CommentRun, e?: ServerError): Promise<void> {
    const now = this.d.clock.now()
    await this.d.store.updateMyComment(row.clientId, { state: 'failed', lastError: errorText(code, e, now), nextAttemptAt: null }, now)
    run.failed++
    this.d.log.info('comments', `a comment was refused: ${code}${e?.reason ? ' ' + e.reason : ''}`)
    this.changed()
  }

  /** 'stop' ends this run's sending (the server will not take more now); 'next' goes on to the next comment. */
  private async sendOne(row: MyCommentRow, run: CommentRun): Promise<'next' | 'stop'> {
    let record: unknown
    try {
      record = JSON.parse(row.body)
    } catch {
      await this.fail(row, 'local_corrupt', run)
      return 'next'
    }
    const store = this.d.store
    // Marked as being sent only while it is still queued as picked: a comment removed in between is not sent (review 4, A4).
    if (!(await store.updateMyComment(row.clientId, { state: 'sending', attempts: row.attempts + 1 }, this.d.clock.now(), { state: 'queued', attempts: row.attempts }))) return 'next'
    this.changed()
    let err: ServerError | null = null
    let answer: MyCommentItem | null = null
    try {
      answer = itemOf(await this.d.api.comments.create(record))
      if (answer === null || answer.id !== row.clientId) err = badResponse('the answer to a comment is not { comment: { id, key, state } } for this id')
    } catch (e) {
      err = e instanceof ServerError ? e : classifyTransport(e)
    }
    const now = this.d.clock.now()
    // The person may have removed it while it was going: it stays `removing`, and the removal goes after.
    const removing = (await store.getMyComment(row.clientId))?.state === 'removing'
    if (err === null && answer !== null) {
      await store.updateMyComment(row.clientId, { ...serverPatch(answer), state: removing ? 'removing' : 'sent', lastError: null, nextAttemptAt: null }, now)
      run.sent++
      this.changed()
      return 'next'
    }
    const e = err as ServerError
    if (removing) {
      await store.updateMyComment(row.clientId, { lastError: errorText(e.code ?? e.kind, e, now) }, now)
      this.changed()
      if (e.retryable) throw e
      return 'next'
    }
    if (e.kind === 'not_found' && e.status === 404) {
      // E45 is 404 while the server has comments switched off: keep the comment, stop asking until the flag is on again.
      await store.updateMyComment(row.clientId, { state: 'queued', lastError: errorText('comments_off', e, now) }, now)
      this.d.onDisabled?.()
      this.changed()
      return 'stop'
    }
    if (e.code === 'comment_limit' && e.reason === 'pending') {
      // 20 comments wait to be checked: the rest are kept and tried again in 6 hours, without failing.
      const at = now + COMMENT_PENDING_WAIT_MS
      await store.updateMyComment(row.clientId, { state: 'queued', lastError: errorText(e.code, e, now), nextAttemptAt: at }, now)
      await store.setSync(COMMENT_NOT_BEFORE_KEY, String(at))
      this.changed()
      return 'stop'
    }
    if (e.action === 'permanent') {
      await this.fail(row, e.code ?? e.kind, run, e)
      return 'next'
    }
    await store.updateMyComment(row.clientId, { state: 'queued', lastError: errorText(e.code ?? e.kind, e, now) }, now)
    if (e.retryAfterMs !== undefined && e.retryAfterMs > ENGINE_LONGEST_WAIT_MS) await store.setSync(COMMENT_NOT_BEFORE_KEY, String(now + e.retryAfterMs))
    this.changed()
    throw e
  }

  /** Sends the account's queued removals, oldest first. False when the account changed under it (the run stops). */
  private async removeDue(acct: string, run: CommentRun): Promise<boolean> {
    const removing = (await this.d.store.listMyComments({ account: acct, states: ['removing'], limit: LIST_MAX })).reverse()
    for (const row of removing) {
      if (this.d.account() !== acct) return false
      if ((await this.removeOne(row, acct, run)) === 'stop') break
    }
    return this.d.account() === acct
  }

  private async removeOne(row: MyCommentRow, acct: string, run: CommentRun): Promise<'next' | 'stop'> {
    try {
      await this.d.api.comments.remove(row.clientId)
    } catch (e) {
      if (!(e instanceof ServerError)) throw e
      const now = this.d.clock.now()
      if (e.kind === 'not_found') {
        // Not on the server under this account (never arrived, or already gone): nothing to remove, unless the account
        // changed while the request was out.
        if (this.d.account() !== acct) return 'next'
        // ...and only while comments are known to be on: with them off the route is missing and answers 404 too (I-79).
        const on = await featureKnownOn(this.d.confirmEnabled)
        if (on !== true) {
          await this.d.store.updateMyComment(row.clientId, { lastError: errorText('comments_off', e, now) }, now)
          this.d.log.info('comments', 'a removal answered 404 is kept: comments are not known to be on')
          if (on === false) this.d.onDisabled?.()
          else if (on.retryable) throw on
          return 'stop'
        }
      } else {
        await this.d.store.updateMyComment(row.clientId, { lastError: errorText(e.code ?? e.kind, e, now) }, now)
        if (e.retryable || e.action === 'sign_in' || e.action === 're_register' || e.action === 'upgrade') throw e
        this.d.log.warn('comments', `a removal was refused: ${e.code ?? e.kind}`)
        return 'next'
      }
    }
    await this.d.store.deleteMyComment(row.clientId)
    run.removed++
    this.changed()
    return 'next'
  }

  /**
   * Reads the account's comments from E47 to the last page when asked, at most once a minute: the server's word, reason and
   * text for each, a comment written on another phone inserted as `sent`, one the server holds as removed deleted, and, when
   * the listing is complete, a `sent` row it does not name deleted (removed on another phone). Quiet: a failure is only
   * logged and asked again later.
   */
  private async refresh(acct: string, run: CommentRun): Promise<void> {
    if (!this.newsAsked) return
    const now = this.d.clock.now()
    if (this.lastNewsAt !== null && now - this.lastNewsAt < COMMENT_NEWS_MIN_GAP_MS) return
    this.newsAsked = false
    this.lastNewsAt = now
    const listed = new Set<string>()
    let complete = false
    let cursor: string | undefined
    try {
      for (let page = 0; page < E47_PAGES; page++) {
        const res: MyCommentListResponse = await this.d.api.comments.mine({ ...(cursor !== undefined ? { cursor } : {}), limit: E47_PAGE })
        if (this.d.account() !== acct) return
        for (const raw of Array.isArray(res.comments) ? res.comments : []) {
          const item = validItem(raw)
          if (item === null) continue
          listed.add(item.id)
          await this.apply(item, acct)
        }
        if (typeof res.next !== 'string' || res.next === '') {
          complete = true
          break
        }
        cursor = res.next
      }
      if (complete && this.d.account() === acct) {
        for (const r of await this.d.store.listMyComments({ account: acct, states: ['sent'], limit: LIST_MAX })) {
          if (!listed.has(r.clientId)) await this.d.store.deleteMyComment(r.clientId)
        }
      }
      run.refreshed = true
      this.changed()
    } catch (e) {
      this.newsAsked = true
      this.d.log.debug('comments', `own comments could not be read: ${e instanceof ServerError ? e.kind : 'error'}`)
    }
  }

  private async apply(item: MyCommentItem, acct: string): Promise<void> {
    const now = this.d.clock.now()
    const local = await this.d.store.getMyComment(item.id)
    if (item.state === 'removed') {
      // removed (here or on another phone): it goes from this phone too (comments.md 3.1)
      if (local && local.account === acct) await this.d.store.deleteMyComment(item.id)
      return
    }
    if (local) {
      if (local.account !== acct || local.state === 'removing') return
      await this.d.store.updateMyComment(
        item.id,
        {
          ...serverPatch(item),
          // the server has it: an answer was lost on the way back
          ...(local.state === 'queued' || local.state === 'failed' ? { state: 'sent', lastError: null, nextAttemptAt: null } : {}),
        },
        now,
      )
      return
    }
    // written on another phone of the same account: the person sees it here too
    if (typeof item.placeId !== 'string' || item.placeId === '' || typeof item.credit !== 'string' || typeof item.day !== 'string') return
    const snap: CommentPlaceSnapshot = { name: typeof item.place?.name === 'string' ? item.place.name : '', layer: typeof item.place?.layer === 'string' ? item.place.layer : '' }
    await this.d.store.insertMyComment({
      clientId: item.id,
      account: acct,
      state: 'sent',
      body: JSON.stringify(item),
      placeId: item.placeId,
      placeSnapshot: JSON.stringify(snap),
      text: typeof item.text === 'string' ? item.text : '',
      credit: item.credit,
      day: item.day,
      ...serverPatch(item),
      createdAt: reportIdTime(item.id) ?? now,
    })
  }
}

/** The row's place as kept: its name, layer and (for one written here) position. null when unreadable. */
export function commentPlaceOf(row: Pick<MyCommentRow, 'placeSnapshot'>): CommentPlaceSnapshot | null {
  try {
    const v = JSON.parse(row.placeSnapshot) as Partial<CommentPlaceSnapshot> | null
    if (v === null || typeof v !== 'object' || typeof v.name !== 'string' || typeof v.layer !== 'string') return null
    const pos = Array.isArray(v.pos) && v.pos.length === 2 && v.pos.every((x) => typeof x === 'number') ? ([v.pos[0], v.pos[1]] as const) : undefined
    return { name: v.name, layer: v.layer, ...(pos !== undefined ? { pos } : {}) }
  } catch {
    return null
  }
}

/** The record a row was sent with, for Send again; null for a row learnt of from E47 or one that cannot be read. */
function recordOf(row: MyCommentRow): CommentRecord | null {
  try {
    const v = JSON.parse(row.body) as Partial<CommentRecord> | null
    if (v === null || typeof v !== 'object' || v.v !== 1 || typeof v.text !== 'string' || typeof v.day !== 'string' || !v.place || typeof v.place !== 'object') return null
    return v as CommentRecord
  } catch {
    return null
  }
}

/** A row the server holds as removed is never shown, whatever its local state. */
const shown = (r: MyCommentRow): boolean => r.serverState !== 'removed'

/** The server's word on a comment, as the row keeps it: its key, state, reason, day of decision and text. */
function serverPatch(item: MyCommentItem): Pick<MyCommentRow, 'serverKey' | 'serverState' | 'reason' | 'decidedDay'> & { text?: string } {
  return {
    serverKey: typeof item.key === 'string' && item.key !== '' ? item.key : null,
    serverState: item.state,
    reason: typeof item.reason === 'string' && item.reason !== '' ? item.reason : null,
    decidedDay: typeof item.decidedDay === 'string' && item.decidedDay !== '' ? item.decidedDay : null,
    ...(typeof item.text === 'string' && item.text !== '' ? { text: item.text } : {}),
  }
}

const UUID7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
function validItem(raw: unknown): MyCommentItem | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const i = raw as Partial<MyCommentItem>
  if (typeof i.id !== 'string' || !UUID7.test(i.id) || typeof i.state !== 'string') return null
  return i as MyCommentItem
}

function itemOf(res: CommentResponse | unknown): MyCommentItem | null {
  const c = (res as { comment?: unknown } | null)?.comment
  return validItem(c)
}

function errorText(code: string, e: ServerError | undefined, at: number): string {
  const o: StoredError = { code, at }
  if (e?.status !== undefined) o.status = e.status
  if (e?.reason !== undefined) o.reason = e.reason
  if (e?.field !== undefined) o.field = e.field
  return JSON.stringify(o)
}
