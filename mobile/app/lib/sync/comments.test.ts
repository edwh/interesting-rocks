// The comment outbox and its job (comments.md sections 2.5 to 2.9, 3.1 and 3.2) against a real user database (wasm SQLite,
// migration 7) and the comments half of the server (commentServer.testkit.ts): saved and shown offline, sent once under its
// own account, every answer of the server, the E47 refresh, removal in each state, and accounts on one phone.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  COMMENT_AGREEMENT_VERSION,
  COMMENT_NEWS_MIN_GAP_MS,
  COMMENT_NOT_BEFORE_KEY,
  CommentOutbox,
  commentPlaceOf,
  commentStatus,
  type CommentInput,
} from '@rocks/core/comments'
import { FakeClock } from '@rocks/core/ports'
import { newReportId, parseLastError } from '@rocks/core/reports'
import { ServerError } from '@rocks/core/server'
import { CommentsJob } from '@rocks/core/sync'
import { openWasmDb } from '../adapters/storage/sqlWasm'
import { loadSqliteForTests } from '../adapters/storage/testing/loadSqlite'
import { openUserStore } from '../adapters/storage/user'
import { FakeCommentServer } from './commentServer.testkit'

const NOW = 1796731200000 // 2026-12-08T12:00:00Z
const quiet = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined }

let seed = 11
const rand = (): number => {
  seed = (seed * 16807) % 2147483647
  return seed / 2147483647
}

async function make() {
  const clock = new FakeClock()
  clock.advance(NOW)
  const user = await openUserStore(openWasmDb(await loadSqliteForTests(), { strict: true }), NOW)
  const server = new FakeCommentServer()
  const state = { account: 'acct-a' as string | null, on: true, disabled: 0, triggers: 0 }
  const build = () =>
    new CommentOutbox({
      store: user,
      api: server.api(),
      clock,
      log: quiet,
      account: () => state.account,
      enabled: () => state.on,
      confirmEnabled: async () => !server.switchedOff,
      onDisabled: () => {
        state.on = false
        state.disabled++
      },
      trigger: () => void state.triggers++,
    })
  /** Signs in as another account: the server's bearer follows, as the device token's account would. */
  const signIn = (account: string | null) => {
    state.account = account
    server.bearer = account === null ? null : `tok-${account.slice(-1)}`
  }
  return { clock, user, server, state, outbox: build(), build, signIn }
}
type H = Awaited<ReturnType<typeof make>>

function input(h: H, o: Partial<CommentInput> = {}): CommentInput {
  return {
    id: newReportId(h.clock.now(), rand),
    place: { id: 'goldsworthy-12', layer: 'goldsworthy', name: 'Sheepfold at Rydal', pos: [54.45123, -2.99871] },
    day: '2026-12-08',
    text: 'The fold is in good repair. Park in the lay-by.',
    credit: 'Jo Bloggs',
    agreement: { version: COMMENT_AGREEMENT_VERSION, atMs: NOW - 60000 },
    ...o,
  }
}

async function add(h: H, o: Partial<CommentInput> = {}): Promise<string> {
  const i = input(h, o)
  expect(await h.outbox.add(i)).toEqual({ ok: true, clientId: i.id })
  h.clock.advance(1000)
  return i.id
}

async function failure(p: Promise<unknown>): Promise<ServerError> {
  try {
    await p
  } catch (e) {
    if (e instanceof ServerError) return e
    throw e
  }
  throw new Error('expected a ServerError')
}

const posts = (h: H) => h.server.calls.filter((c) => c.startsWith('POST'))

describe('the comment outbox (comments.md sections 3.1 and 3.2)', () => {
  it('AU-COMMENT-01 a comment is saved at once, offline: listed on its place and in the person\'s list, waiting to send; with no flag nothing is asked; the job sends it once, by its id, with its record [REQ-22][REQ-05]', async () => {
    const h = await make()
    h.state.on = false // the server has not said yet; nothing goes, but the comment is the person's at once
    const id = await add(h)
    expect(h.state.triggers).toBe(1)
    const [row] = await h.outbox.mine()
    expect(row).toMatchObject({ clientId: id, account: 'acct-a', state: 'queued', placeId: 'goldsworthy-12', text: 'The fold is in good repair. Park in the lay-by.', credit: 'Jo Bloggs', day: '2026-12-08' })
    expect(commentPlaceOf(row!)).toEqual({ name: 'Sheepfold at Rydal', layer: 'goldsworthy', pos: [54.45123, -2.99871] })
    expect((await h.outbox.forPlace('goldsworthy-12')).map((r) => r.clientId)).toEqual([id])
    expect(await h.outbox.forPlace('artwork-88')).toEqual([])
    expect(commentStatus(row!)).toMatchObject({ shown: 'waiting', word: { key: 'comment.state.waiting' } })
    expect(JSON.parse(row!.body)).toMatchObject({ v: 1, id, licence: 'CC-BY-SA-4.0', agreement: { version: COMMENT_AGREEMENT_VERSION } })
    // the flag off: the job asks nothing at all
    const job = new CommentsJob(h.outbox)
    expect(job.name).toBe('comments')
    expect(await h.outbox.hasWork()).toBe(false)
    expect(await job.run({ reason: 'manual', online: true })).toEqual({ skipped: 'comments_off' })
    expect(h.server.calls).toEqual([])
    // on: it goes, once
    h.state.on = true
    expect(await h.outbox.hasWork()).toBe(true)
    expect(await job.run({ reason: 'manual', online: true })).toEqual({})
    expect(posts(h)).toEqual([`POST /v1/comments ${id}`])
    expect(await h.user.getMyComment(id)).toMatchObject({ state: 'sent', serverState: 'pending', serverKey: 'key-1', attempts: 1, lastError: null })
    expect(JSON.stringify(h.server.stored.get(id)!.record)).toBe(JSON.stringify(JSON.parse(row!.body)))
    await h.outbox.sendDue()
    expect(posts(h)).toHaveLength(1)
    // the same id and record again is nothing new; the same id with other words is refused
    const again = input(h, { id })
    expect(await h.outbox.add({ ...again, day: '2026-12-08' })).toEqual({ ok: true, clientId: id })
    expect(await h.outbox.add({ ...again, text: 'Other words entirely.' })).toMatchObject({ ok: false, status: 409, reason: 'id_in_use' })
    expect(await h.user.listMyComments({ limit: 10 })).toHaveLength(1)
  })

  it('AU-COMMENT-01 an answer lost after the server stored it: kept queued, the next try is answered with the stored one; one comment on the server; a row found sending at start goes once [REQ-22][REQ-05]', async () => {
    const h = await make()
    const id = await add(h)
    h.server.loseAnswers = 1
    const e = await failure(h.outbox.sendDue())
    expect(e.retryable).toBe(true)
    expect(await h.user.getMyComment(id)).toMatchObject({ state: 'queued', attempts: 1 })
    expect(parseLastError((await h.user.getMyComment(id))!.lastError)?.code).toBe('timeout')
    expect(commentStatus((await h.user.getMyComment(id))!)!.explain!.key).toBe('comment.explain.waiting')
    expect((await h.outbox.sendDue()).sent).toBe(1)
    expect(h.server.stored.size).toBe(1)
    expect(posts(h)).toEqual([`POST /v1/comments ${id}`, `POST /v1/comments ${id}`])
    expect(await h.user.getMyComment(id)).toMatchObject({ state: 'sent', serverState: 'pending', attempts: 2 })
    const other = await add(h, { text: 'A second visit: the gate is now fixed.' })
    await h.user.updateMyComment(other, { state: 'sending' }, h.clock.now())
    const after = h.build()
    expect(await after.recover()).toBe(1)
    expect((await after.sendDue()).sent).toBe(1)
    expect(h.server.stored.size).toBe(2)
  })

  it('AU-COMMENT-01 a comment goes only under the account it was written under; another account signed in sends none of it; signed out nothing is added [REQ-22][REQ-14]', async () => {
    const h = await make()
    const a = await add(h)
    h.signIn('acct-b')
    expect(await h.outbox.hasWork()).toBe(true) // the refresh asked at start
    await h.outbox.sendDue()
    expect(posts(h)).toEqual([])
    const b = await add(h, { text: 'Quiet on a weekday morning.' })
    await h.outbox.sendDue()
    expect(posts(h)).toEqual([`POST /v1/comments ${b}`])
    expect(h.server.stored.get(b)!.by).toBe('tok-b')
    h.signIn(null)
    expect(await h.outbox.sendDue()).toEqual({ sent: 0, failed: 0, removed: 0, refreshed: false })
    expect(await h.outbox.add(input(h))).toMatchObject({ ok: false, status: 403, reason: 'not_signed_in' })
    h.signIn('acct-a')
    await h.outbox.sendDue()
    expect(h.server.stored.get(a)!.by).toBe('tok-a')
    expect((await h.user.getMyComment(a))!.state).toBe('sent')
  })

  it('AU-COMMENT-01 the builder refuses on the phone what the server would refuse, and nothing is written [REQ-22]', async () => {
    const h = await make()
    expect(await h.outbox.add(input(h, { text: '?' }))).toMatchObject({ ok: false, status: 422, field: 'text', reason: 'bad_length' })
    expect(await h.outbox.add(input(h, { text: 'right‮left' }))).toMatchObject({ ok: false, field: 'text', reason: 'control_char' })
    expect(await h.outbox.add(input(h, { credit: 'x' }))).toMatchObject({ ok: false, field: 'credit', reason: 'bad_length' })
    expect(await h.outbox.add(input(h, { agreement: { version: 0, atMs: 1 } }))).toMatchObject({ ok: false, reason: 'agreement_outdated' })
    expect(await h.user.listMyComments({ limit: 10 })).toEqual([])
  })

  it('AU-COMMENT-02 the outbox follows D-API-10 for every row of error-codes.json [REQ-22][REQ-08]', async () => {
    const fx = JSON.parse(readFileSync(path.resolve(process.cwd(), '../core/fixtures/auth/error-codes.json'), 'utf8')) as {
      errors: { status: number; error: string; action: string; field: boolean; retryAfter: boolean }[]
    }
    expect(fx.errors.map((e) => e.error)).toEqual(expect.arrayContaining(['comment_limit', 'comment_exists']))
    for (const row of fx.errors) {
      const h = await make()
      const id = await add(h)
      const body: Record<string, unknown> = { error: row.error }
      if (row.field) Object.assign(body, { field: 'f', reason: 'bad_value' })
      if (row.retryAfter) body.retryAfterS = 5
      h.server.scripted.push({ status: row.status, body })
      const stored = async () => (await h.user.getMyComment(id))!
      if (row.status === 404) {
        // E45 is 404 only while comments are off on the server: kept, not failed, and nothing more is asked
        await h.outbox.sendDue()
        expect((await stored()).state, row.error).toBe('queued')
        expect(h.state).toMatchObject({ on: false, disabled: 1 })
      } else if (row.action === 'permanent') {
        const run = await h.outbox.sendDue()
        expect(run.failed, `${row.status} ${row.error}`).toBe(1)
        expect((await stored()).state, row.error).toBe('failed')
        expect(parseLastError((await stored()).lastError)).toMatchObject({ code: row.error, status: row.status })
        expect(commentStatus(await stored())!.shown).toBe('failed')
        // a failed comment is never retried by itself
        await h.outbox.sendDue()
        expect(posts(h), row.error).toHaveLength(1)
      } else {
        const e = await failure(h.outbox.sendDue())
        expect(e.action, row.error).toBe(row.action)
        expect((await stored()).state, `${row.status} ${row.error} waits`).toBe('queued')
        expect(parseLastError((await stored()).lastError), row.error).toMatchObject({ code: row.error, status: row.status })
      }
    }
  })

  it('AU-COMMENT-02 the comment answers: 20 pending keeps it for 6 hours; the day\'s ten waits out Retry-After; per place, total, the same words and an old agreement fail it, and the next still goes [REQ-22]', async () => {
    // 20 waiting to be checked: kept, not failed, tried again in 6 hours (the row's own time and the outbox's)
    {
      const h = await make()
      const id = await add(h)
      const next = await add(h, { text: 'Second comment, other words.' })
      h.server.scripted.push({ status: 409, body: { error: 'comment_limit', reason: 'pending' } })
      expect(await h.outbox.sendDue()).toMatchObject({ failed: 0, sent: 0 })
      expect(await h.user.getMyComment(id)).toMatchObject({ state: 'queued', nextAttemptAt: h.clock.now() + 6 * 3600000 })
      expect((await h.user.getMyComment(next))!.state).toBe('queued') // not tried: the server takes no more now
      expect(Number(await h.user.getSync(COMMENT_NOT_BEFORE_KEY))).toBe(h.clock.now() + 6 * 3600000)
      expect(commentStatus((await h.user.getMyComment(id))!)!.explain!.key).toBe('comment_add.limit.pending')
      h.clock.advance(6 * 3600000 - 1000)
      await h.outbox.sendDue()
      expect(posts(h)).toHaveLength(1)
      h.clock.advance(1000)
      expect((await h.outbox.sendDue()).sent).toBe(2)
    }
    // the day's ten: kept, and not tried again before the server's time
    {
      const h = await make()
      const id = await add(h)
      h.server.scripted.push({ status: 429, body: { error: 'rate_limited', retryAfterS: 7200 } })
      expect((await failure(h.outbox.sendDue())).retryable).toBe(true)
      expect((await h.user.getMyComment(id))!.state).toBe('queued')
      expect(commentStatus((await h.user.getMyComment(id))!)!.explain!.key).toBe('comment_add.limit.day')
      expect(Number(await h.user.getSync(COMMENT_NOT_BEFORE_KEY))).toBe(h.clock.now() + 7200000)
      h.clock.advance(7200000 - 1000)
      await h.outbox.sendDue()
      expect(posts(h)).toHaveLength(1)
      h.clock.advance(1000)
      expect((await h.outbox.sendDue()).sent).toBe(1)
    }
    // failed for good, with the words and the action the answer gives
    for (const [status, body, explain, action] of [
      [409, { error: 'comment_limit', reason: 'per_place' }, 'comment_add.limit.per_place', null],
      [409, { error: 'comment_limit', reason: 'total' }, 'comment_add.limit.total', null],
      [409, { error: 'comment_exists' }, 'comment_add.err.exists', null],
      [422, { error: 'agreement_outdated', field: 'agreement.version', reason: 'bad_value' }, 'comment_agree.changed', 'send_again'],
      [422, { error: 'invalid', field: 'text', reason: 'too_many_lines' }, 'comment.explain.failed', null],
    ] as const) {
      const h = await make()
      const id = await add(h)
      const other = await add(h, { text: 'Second comment, other words.' })
      h.server.scripted.push({ status, body })
      expect(await h.outbox.sendDue(), body.error).toMatchObject({ failed: 1, sent: 1 })
      const row = (await h.user.getMyComment(id))!
      expect(row.state, body.error).toBe('failed')
      expect(commentStatus(row), body.error).toMatchObject({ shown: 'failed', explain: { key: explain }, action })
      expect((await h.user.getMyComment(other))!.state).toBe('sent')
    }
    // an answer that is not the comment is a lost answer: kept and retried
    {
      const h = await make()
      const id = await add(h)
      const api = h.server.api()
      const broken = h.build()
      ;(broken as unknown as { d: { api: unknown } }).d.api = { comments: { ...api.comments, create: async () => ({ html: '<html>wifi sign-in</html>' }) } }
      expect((await failure(broken.sendDue())).kind).toBe('bad_response')
      expect((await h.user.getMyComment(id))!.state).toBe('queued')
    }
  })

  it('AU-COMMENT-02 Send again after the rules changed: through the agreement, the same words go with a new id and the new agreement; the old row is deleted [REQ-22]', async () => {
    const h = await make()
    const old = await add(h)
    h.server.scripted.push({ status: 422, body: { error: 'agreement_outdated', field: 'agreement.version', reason: 'bad_value' } })
    await h.outbox.sendDue()
    expect(commentStatus((await h.user.getMyComment(old))!)!.action).toBe('send_again')
    const fresh = newReportId(h.clock.now(), rand)
    // only a failed row of this account can be sent again
    h.signIn('acct-b')
    expect(await h.outbox.sendAgain(old, { id: fresh, credit: 'Jo B', agreement: { version: COMMENT_AGREEMENT_VERSION, atMs: h.clock.now() } })).toMatchObject({ ok: false, reason: 'not_found' })
    h.signIn('acct-a')
    expect(await h.outbox.sendAgain(old, { id: fresh, credit: 'Jo B', agreement: { version: COMMENT_AGREEMENT_VERSION, atMs: h.clock.now() } })).toEqual({ ok: true, clientId: fresh })
    expect(await h.user.getMyComment(old)).toBeNull()
    expect(await h.user.getMyComment(fresh)).toMatchObject({ state: 'queued', text: 'The fold is in good repair. Park in the lay-by.', credit: 'Jo B', placeId: 'goldsworthy-12' })
    await h.outbox.sendDue()
    expect(posts(h)).toEqual([`POST /v1/comments ${old}`, `POST /v1/comments ${fresh}`])
    expect(h.server.stored.get(fresh)!.record).toMatchObject({ agreement: { version: COMMENT_AGREEMENT_VERSION } })
  })
})

describe('the refresh from the server (E47, comments.md 3.2)', () => {
  it('AU-COMMENT-03 another phone\'s comment appears here; one removed elsewhere goes; decisions, reasons and the server\'s text arrive [REQ-22]', async () => {
    const h = await make()
    const kept = await add(h)
    const goes = await add(h, { text: 'Second comment, other words.' })
    const removedThere = await add(h, { text: 'Third comment, removed on the other phone.' })
    await h.outbox.sendDue()
    // written on another phone of the same account, and one of another account's
    const elsewhere = newReportId(h.clock.now(), rand)
    h.server.storeFromElsewhere({ v: 1, id: elsewhere, place: { id: 'artwork-88', layer: 'artwork', name: 'Seal on the slipway', pos: [54.2, -3.1] }, day: '2026-12-07', text: 'Look for the seal at low tide.', credit: 'Jo Bloggs' })
    h.server.storeFromElsewhere({ v: 1, id: newReportId(h.clock.now(), rand), place: { id: 'artwork-88', layer: 'artwork', name: 'Seal', pos: [54.2, -3.1] }, day: '2026-12-07', text: 'Not mine at all.', credit: 'Someone' }, 'tok-z')
    // gone from the server's list; removed there (listed as removed); accepted; rejected with a reason
    h.server.stored.delete(goes)
    h.server.decide(removedThere, 'removed')
    h.server.decide(kept, 'accepted')
    h.clock.advance(COMMENT_NEWS_MIN_GAP_MS)
    h.outbox.askForNews()
    expect((await h.outbox.sendDue()).refreshed).toBe(true)
    expect((await h.outbox.mine()).map((r) => r.clientId).sort()).toEqual([kept, elsewhere].sort())
    expect(await h.user.getMyComment(goes)).toBeNull()
    expect(await h.user.getMyComment(removedThere)).toBeNull()
    const from = (await h.user.getMyComment(elsewhere))!
    expect(from).toMatchObject({ account: 'acct-a', state: 'sent', serverState: 'pending', placeId: 'artwork-88', text: 'Look for the seal at low tide.', credit: 'Jo Bloggs', day: '2026-12-07' })
    expect(commentPlaceOf(from)).toEqual({ name: 'Seal on the slipway', layer: 'artwork' })
    expect(commentStatus((await h.user.getMyComment(kept))!)).toMatchObject({ shown: 'accepted', explain: { key: 'comment.explain.accepted', params: { name: 'Jo Bloggs' } } })
    h.server.decide(elsewhere, 'rejected', { reason: 'personal' })
    h.clock.advance(COMMENT_NEWS_MIN_GAP_MS)
    h.outbox.askForNews()
    await h.outbox.sendDue()
    expect(commentStatus((await h.user.getMyComment(elsewhere))!)).toMatchObject({ shown: 'rejected', explain: { key: 'comment.explain.rejected' } })
    expect((await h.user.getMyComment(elsewhere))!).toMatchObject({ reason: 'personal', decidedDay: '2026-12-09' })
  })

  it('AU-COMMENT-03 at most once a minute, to the last page; a listing that fails deletes nothing; a lost E45 answer found in the list is sent [REQ-22]', async () => {
    const h = await make()
    for (let i = 0; i < 4; i++) await add(h, { text: `Comment number ${i + 1}.` })
    await h.outbox.sendDue()
    const lists = () => h.server.calls.filter((c) => c === 'GET /v1/me/comments').length
    expect(lists()).toBe(1) // at start
    h.outbox.askForNews()
    await h.outbox.sendDue()
    expect(lists()).toBe(1) // asked again within the minute: not yet
    expect(await h.outbox.hasWork()).toBe(false)
    h.clock.advance(COMMENT_NEWS_MIN_GAP_MS)
    expect(await h.outbox.hasWork()).toBe(true)
    h.server.pageMax = 3 // the server's pages are smaller than asked: the phone reads on to the last
    await h.outbox.sendDue()
    expect(lists()).toBe(3)
    expect(await h.outbox.mine()).toHaveLength(4)
    h.server.failList = new ServerError({ kind: 'timeout', action: 'backoff', retryable: true, detail: 'x' })
    h.server.stored.clear()
    h.clock.advance(COMMENT_NEWS_MIN_GAP_MS)
    h.outbox.askForNews()
    await h.outbox.sendDue()
    expect(await h.outbox.mine()).toHaveLength(4)
    h.server.failList = null
    const lost = await add(h, { text: 'Lost answer comment.' })
    h.server.storeFromElsewhere(JSON.parse((await h.user.getMyComment(lost))!.body) as Record<string, unknown>)
    await h.user.updateMyComment(lost, { state: 'failed' }, h.clock.now())
    h.clock.advance(COMMENT_NEWS_MIN_GAP_MS)
    h.outbox.askForNews()
    await h.outbox.sendDue()
    expect(await h.user.getMyComment(lost)).toMatchObject({ state: 'sent', serverState: 'pending', lastError: null })
  })
})

describe('removing a comment (comments.md 2.8)', () => {
  it('AU-COMMENT-04 not sent or failed: gone from the phone at once, nothing asked; sent, in each server state: gone from the card and the list at once and from the server by E48, queued offline and sent later [REQ-22][REQ-14]', async () => {
    const h = await make()
    const unsent = await add(h)
    expect(await h.outbox.remove(unsent)).toBe('deleted')
    expect(await h.user.getMyComment(unsent)).toBeNull()
    const refused = await add(h)
    h.server.scripted.push({ status: 409, body: { error: 'comment_exists' } })
    await h.outbox.sendDue()
    expect(await h.outbox.remove(refused)).toBe('deleted')
    const ids: Record<string, string> = {}
    for (const s of ['pending', 'accepted', 'rejected', 'expired', 'taken_down'] as const) ids[s] = await add(h, { text: `A comment that ends ${s}.` })
    await h.outbox.sendDue()
    for (const s of ['accepted', 'rejected', 'expired', 'taken_down'] as const) h.server.decide(ids[s]!, s)
    const before = h.server.calls.length
    // offline: queued, and gone from the person's card and list at once
    for (const id of Object.values(ids)) expect(await h.outbox.remove(id)).toBe('queued')
    expect(await h.outbox.mine()).toEqual([])
    expect(await h.outbox.forPlace('goldsworthy-12')).toEqual([])
    expect(await h.outbox.one(ids.accepted!)).toBeNull()
    expect(commentStatus((await h.user.getMyComment(ids.pending!))!)).toBeNull()
    expect(h.server.calls.length).toBe(before)
    expect(await h.outbox.hasWork()).toBe(true)
    // online: sent, and the server holds every one as removed, its text cleared
    expect((await h.outbox.sendDue()).removed).toBe(5)
    expect(h.server.calls.filter((c) => c.startsWith('DELETE')).sort()).toEqual(Object.values(ids).map((id) => `DELETE /v1/comments/${id}`).sort())
    expect([...h.server.stored.values()].filter((c) => Object.values(ids).includes(c.id)).every((c) => c.state === 'removed' && c.text === '')).toBe(true)
    expect(await h.user.listMyComments({ limit: 10 })).toEqual([])
  })

  it('AU-COMMENT-08 a removal answered 404 while comments are switched off is kept, and goes once they are back on; a failing send does not hold it back [REQ-22][REQ-14]', async () => {
    const h = await make()
    const id = await add(h)
    await h.outbox.sendDue()
    h.server.decide(id, 'accepted')
    expect(await h.outbox.remove(id)).toBe('queued')
    h.server.switchedOff = true
    await h.outbox.sendDue()
    expect((await h.user.getMyComment(id))!.state).toBe('removing')
    expect(h.state).toMatchObject({ on: false, disabled: 1 })
    expect(h.server.stored.get(id)!.state).toBe('accepted')
    h.state.on = true
    h.server.switchedOff = false
    // a new comment whose send fails comes first in the queue, and the removal still goes
    await add(h, { text: 'Another comment, written later.' })
    h.server.scripted.push({ status: 503, body: { error: 'busy', retryAfterS: 30 } })
    await failure(h.outbox.sendDue())
    expect(h.server.stored.get(id)!.state).toBe('removed')
    expect(await h.user.getMyComment(id)).toBeNull()
  })

  it('AU-COMMENT-04 a 404 is done; a removal that cannot reach the server waits; one removed while it was being sent goes after; another account\'s is not this person\'s to remove [REQ-22][REQ-14]', async () => {
    const h = await make()
    const gone = await add(h)
    await h.outbox.sendDue()
    h.server.stored.delete(gone)
    await h.outbox.remove(gone)
    expect((await h.outbox.sendDue()).removed).toBe(1)
    expect(await h.user.getMyComment(gone)).toBeNull()
    const later = await add(h)
    await h.outbox.sendDue()
    await h.outbox.remove(later)
    const api = h.server.api()
    const offline = h.build()
    ;(offline as unknown as { d: { api: unknown } }).d.api = {
      comments: {
        ...api.comments,
        remove: async () => {
          throw new ServerError({ kind: 'unreachable', action: 'backoff', retryable: true, detail: 'x' })
        },
      },
    }
    expect((await failure(offline.sendDue())).kind).toBe('unreachable')
    expect((await h.user.getMyComment(later))!.state).toBe('removing')
    await h.outbox.sendDue()
    expect(await h.user.getMyComment(later)).toBeNull()
    // queued and tried before (its answer may have been lost): a removal is sent, not a silent delete
    const tried = await add(h)
    h.server.loseAnswers = 1
    await failure(h.outbox.sendDue())
    expect(await h.outbox.remove(tried)).toBe('queued')
    await h.outbox.sendDue()
    expect(h.server.stored.get(tried)).toMatchObject({ state: 'removed' })
    expect(await h.user.getMyComment(tried)).toBeNull()
    const theirs = await add(h)
    h.signIn('acct-b')
    expect(await h.outbox.remove(theirs)).toBeNull()
    expect(await h.user.getMyComment(theirs)).not.toBeNull()
  })
})

describe('accounts on one phone (decision I-36)', () => {
  it('AU-COMMENT-05 another account sees none of them; signed out, the last account\'s show; they come back with their account; account deletion deletes them here; the 90-day rule takes them [REQ-22][REQ-14]', async () => {
    const h = await make()
    await h.user.setSync('marks.account', 'acct-a')
    const a1 = await add(h)
    const a2 = await add(h, { text: 'Second comment, other words.' })
    h.signIn('acct-b')
    await h.user.setSync('marks.account', 'acct-b')
    expect(await h.outbox.mine()).toEqual([])
    expect(await h.outbox.forPlace('goldsworthy-12')).toEqual([])
    expect(await h.outbox.one(a1)).toBeNull()
    const b1 = await add(h, { text: 'Quiet on a weekday morning.' })
    expect((await h.outbox.mine()).map((r) => r.clientId)).toEqual([b1])
    h.signIn(null)
    expect((await h.outbox.mine()).map((r) => r.clientId)).toEqual([b1])
    expect(await h.outbox.one(b1)).not.toBeNull()
    expect(await h.outbox.one(a1)).toBeNull()
    h.signIn('acct-a')
    await h.user.setSync('marks.account', 'acct-a')
    expect((await h.outbox.mine()).map((r) => r.clientId).sort()).toEqual([a1, a2].sort())
    expect(await h.outbox.forgetAccount('acct-b')).toBe(1)
    expect(await h.user.getMyComment(b1)).toBeNull()
    h.signIn('acct-b')
    const b2 = await add(h, { text: 'Quiet on a weekday morning.' })
    h.signIn('acct-a')
    const DAY = 86_400_000
    expect(await h.user.pruneAside(h.clock.now(), 90 * DAY)).toBe(0)
    expect(await h.user.pruneAside(h.clock.now() + 90 * DAY, 90 * DAY)).toBe(1)
    expect(await h.user.getMyComment(b2)).toBeNull()
    expect((await h.outbox.mine()).map((r) => r.clientId).sort()).toEqual([a1, a2].sort())
  })

  it('AU-COMMENT-07 a comment removed after the job picked it and before it was marked sending is not sent: the row is marked only while it is still queued [REQ-22][REQ-14]', async () => {
    const h = await make()
    const id = await add(h)
    const next = h.user.nextMyCommentToSend.bind(h.user)
    h.user.nextMyCommentToSend = async (account: string, now: number) => {
      const row = await next(account, now)
      if (row !== null && row.clientId === id) expect(await h.outbox.remove(id)).toBe('deleted')
      return row
    }
    const run = await h.outbox.sendDue()
    expect(run.sent).toBe(0)
    expect(h.server.calls.filter((c) => c.startsWith('POST'))).toEqual([])
    expect(h.server.stored.size).toBe(0)
    expect(await h.user.getMyComment(id)).toBeNull()
  })

  it('AU-COMMENT-07 a removal that read the row just before the job marked it sending does not delete it: it is removed as one the server may hold [REQ-22][REQ-14]', async () => {
    const h = await make()
    const id = await add(h)
    const stale = (await h.user.getMyComment(id))!
    expect(await h.user.updateMyComment(id, { state: 'sending', attempts: 1 }, h.clock.now(), { state: 'queued' })).toBe(true)
    const get = h.user.getMyComment.bind(h.user)
    let first = true
    h.user.getMyComment = async (clientId: string) => {
      if (first && clientId === id) {
        first = false
        return stale
      }
      return get(clientId)
    }
    expect(await h.outbox.remove(id)).toBe('queued')
    expect((await get(id))!.state).toBe('removing')
  })
})
