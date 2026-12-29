// The user database's my_comments (migration 7, comments.md section 3.1): the store calls the comment outbox uses, and the
// rules for accounts on one phone (decision I-36): written under an account, listed by it (signed out: the last one's),
// removed with the account after 90 days put aside, and emptied by the developer corner's reset.
import { beforeEach, describe, expect, it } from 'vitest'
import { MIGRATIONS, migrateUserDb } from '@rocks/core/data'
import type { NewMyCommentRow, SqlDb, UserStore } from '@rocks/core/ports'
import { openWasmDb } from './sqlWasm'
import { loadSqliteForTests } from './testing/loadSqlite'
import { openUserStore } from './user'

let db: SqlDb
let store: UserStore
beforeEach(async () => {
  db = openWasmDb(await loadSqliteForTests(), { strict: true })
  store = await openUserStore(db, 1000)
})

const row = (clientId: string, account: string | null, createdAt: number, o: Partial<NewMyCommentRow> = {}): NewMyCommentRow => ({
  clientId,
  account,
  state: 'queued',
  body: '{"v":1}',
  placeId: 'goldsworthy-12',
  placeSnapshot: '{"name":"Sheepfold","layer":"goldsworthy","pos":[54.45123,-2.99871]}',
  text: 'Worth the climb.',
  credit: 'Jo Bloggs',
  day: '2026-12-08',
  createdAt,
  ...o,
})

describe('UserStore: my_comments (migration 7)', () => {
  it('AU-COMMENT-01 migration 7 makes my_comments with the columns and indexes of comments.md 3.1 over a database of migration 6, and the rows of earlier tables stay [REQ-22]', async () => {
    const old = openWasmDb(await loadSqliteForTests(), { strict: true })
    await migrateUserDb(old, 6, MIGRATIONS.filter((m) => m.id <= 6))
    await old.run('INSERT INTO settings(key, value) VALUES (?, ?)', ['ui.kept', 'yes'])
    await old.run('INSERT INTO my_places(client_id, account, state, body, name, lat5, lon5, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', ['p1', 'acctA', 'sent', '{}', 'Kept', 1, 2, 3, 3])
    const s = await openUserStore(old, 7)
    expect(await s.getSetting('ui.kept')).toBe('yes')
    expect(await s.getMyPlace('p1')).toMatchObject({ name: 'Kept' })
    const cols = (await old.all<{ name: string }>('SELECT name FROM pragma_table_info(?) LIMIT 40', ['my_comments'])).map((c) => c.name)
    expect(cols).toEqual([
      'client_id', 'account', 'state', 'body', 'place_id', 'place_snapshot', 'text', 'credit', 'day', 'server_key', 'server_state', 'reason', 'decided_day',
      'attempts', 'next_attempt_at', 'last_error', 'created_at', 'updated_at',
    ])
    expect(await old.all('SELECT name FROM sqlite_master WHERE type = ? AND tbl_name = ? AND name NOT LIKE ? ORDER BY name LIMIT 5', ['index', 'my_comments', 'sqlite_%'])).toEqual([
      { name: 'my_comments_account' },
      { name: 'my_comments_place' },
    ])
    expect(await old.all('SELECT id, name FROM schema_migrations WHERE id = ? LIMIT 1', [7])).toEqual([{ id: 7, name: 'my_comments' }])
  })

  it('AU-COMMENT-01 a row is written only under an account and read back whole; defaults; update and delete [REQ-22]', async () => {
    await expect(store.insertMyComment(row('c0', null, 1))).rejects.toThrow(/signed-in account/)
    await expect(store.insertMyComment(row('c0', 'acctA', 1, { placeId: '' }))).rejects.toThrow(/place/)
    await store.insertMyComment(row('c1', 'acctA', 10))
    expect(await store.getMyComment('c1')).toEqual({
      clientId: 'c1', account: 'acctA', state: 'queued', body: '{"v":1}', placeId: 'goldsworthy-12',
      placeSnapshot: '{"name":"Sheepfold","layer":"goldsworthy","pos":[54.45123,-2.99871]}', text: 'Worth the climb.', credit: 'Jo Bloggs', day: '2026-12-08',
      serverKey: null, serverState: null, reason: null, decidedDay: null, attempts: 0, nextAttemptAt: null, lastError: null, createdAt: 10, updatedAt: 10,
    })
    await store.updateMyComment('c1', { state: 'sent', serverKey: 'k1', serverState: 'rejected', reason: 'advert', decidedDay: '2026-12-09', text: 'Worth the climb!', attempts: 1, lastError: null }, 20)
    expect(await store.getMyComment('c1')).toMatchObject({ state: 'sent', serverKey: 'k1', serverState: 'rejected', reason: 'advert', decidedDay: '2026-12-09', text: 'Worth the climb!', attempts: 1, updatedAt: 20 })
    await expect(store.updateMyComment('c1', { clientId: 'x' } as never, 21)).rejects.toThrow(/cannot update/)
    await expect(store.updateMyComment('c1', { credit: 'Other' } as never, 21)).rejects.toThrow(/cannot update/)
    await store.deleteMyComment('c1')
    expect(await store.getMyComment('c1')).toBeNull()
  })

  it('AU-COMMENT-01 the next to send is the account\'s oldest queued row whose time has come; the list is newest first, by account, place and state [REQ-22]', async () => {
    await store.insertMyComment(row('a-old', 'acctA', 10))
    await store.insertMyComment(row('a-new', 'acctA', 20, { placeId: 'artwork-88' }))
    await store.insertMyComment(row('b-old', 'acctB', 5))
    await store.insertMyComment(row('a-sent', 'acctA', 1, { state: 'sent' }))
    expect((await store.nextMyCommentToSend('acctA', 100))!.clientId).toBe('a-old')
    await store.updateMyComment('a-old', { nextAttemptAt: 500 }, 30)
    expect((await store.nextMyCommentToSend('acctA', 100))!.clientId).toBe('a-new')
    expect((await store.nextMyCommentToSend('acctA', 500))!.clientId).toBe('a-old')
    expect((await store.nextMyCommentToSend('acctB', 100))!.clientId).toBe('b-old')
    expect(await store.nextMyCommentToSend('acctC', 100)).toBeNull()
    expect((await store.listMyComments({ account: 'acctA', limit: 10 })).map((r) => r.clientId)).toEqual(['a-new', 'a-old', 'a-sent'])
    expect((await store.listMyComments({ account: 'acctA', placeId: 'goldsworthy-12', limit: 10 })).map((r) => r.clientId)).toEqual(['a-old', 'a-sent'])
    expect((await store.listMyComments({ account: 'acctA', states: ['sent'], limit: 10 })).map((r) => r.clientId)).toEqual(['a-sent'])
    expect(await store.listMyComments({ account: 'acctA', states: [], limit: 10 })).toEqual([])
    expect((await store.listMyComments({ limit: 10 })).map((r) => r.clientId)).toEqual(['a-new', 'a-old', 'b-old', 'a-sent'])
    await expect(store.listMyComments({ limit: 501 })).rejects.toThrow(RangeError)
  })

  it('AU-COMMENT-05b the 90-day rule never drops a removal still waiting to be sent: it stays for its account [REQ-14]', async () => {
    const DAY = 86_400_000
    await store.insertMyComment(row('a1', 'acctA', 10))
    await store.insertMyComment(row('a2', 'acctA', 11))
    await store.updateMyComment('a2', { state: 'removing' }, 12)
    await store.setSync('marks.account', 'acctB')
    expect(await store.pruneAside(1000, 90 * DAY)).toBe(0)
    expect(await store.pruneAside(1000 + 90 * DAY, 90 * DAY)).toBe(1)
    expect(await store.getMyComment('a1')).toBeNull()
    expect(await store.getMyComment('a2')).toMatchObject({ state: 'removing', account: 'acctA' })
  })

  it('AU-COMMENT-05 shared phone: signed out, the list is the last account\'s; with no last account, none; the 90-day rule takes an account\'s comments with its other rows; wipeAll empties the table [REQ-22][REQ-14]', async () => {
    const DAY = 86_400_000
    await store.insertMyComment(row('a1', 'acctA', 10))
    await store.insertMyComment(row('b1', 'acctB', 20))
    expect(await store.listMyComments({ account: null, limit: 10 })).toEqual([])
    await store.setSync('marks.account', 'acctB')
    expect((await store.listMyComments({ account: null, limit: 10 })).map((r) => r.clientId)).toEqual(['b1'])
    expect((await store.listMyComments({ account: 'acctA', limit: 10 })).map((r) => r.clientId)).toEqual(['a1'])
    expect(await store.pruneAside(1000, 90 * DAY)).toBe(0)
    expect(await db.all('SELECT sync_id, since FROM accounts_aside ORDER BY sync_id LIMIT 5')).toEqual([{ sync_id: 'acctA', since: 1000 }])
    expect(await store.pruneAside(1000 + 90 * DAY - 1, 90 * DAY)).toBe(0)
    expect(await store.getMyComment('a1')).not.toBeNull()
    expect(await store.pruneAside(1000 + 90 * DAY, 90 * DAY)).toBe(1)
    expect((await store.listMyComments({ limit: 10 })).map((r) => r.clientId)).toEqual(['b1'])
    await (store as unknown as { wipeAll(): Promise<void> }).wipeAll()
    expect(await store.listMyComments({ limit: 10 })).toEqual([])
  })
})
