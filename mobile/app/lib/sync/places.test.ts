// The place outbox and its job (new-places.md sections 3.1 to 3.4) against a real user database (wasm SQLite, migration 6)
// and the places half of the server (placeServer.testkit.ts): saved and drawn offline, sent once under its own account,
// every answer of the server, the E40 refresh, the public data's switch-over with "mark it visited", removal in each state,
// and accounts on one phone.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { FakeClock } from '@rocks/core/ports'
import type { LayerRow, PlaceRow, PlacesStore } from '@rocks/core/ports'
import {
  PLACE_AGREEMENT_VERSION,
  PLACE_NEWS_MIN_GAP_MS,
  PLACE_NOT_BEFORE_KEY,
  PlaceOutbox,
  placeStatus,
  proposalPlaceId,
  type PlaceAddInput,
} from '@rocks/core/proposals'
import { newReportId, parseLastError } from '@rocks/core/reports'
import { ServerError } from '@rocks/core/server'
import { PlacesJob } from '@rocks/core/sync'
import { openWasmDb } from '../adapters/storage/sqlWasm'
import { loadSqliteForTests } from '../adapters/storage/testing/loadSqlite'
import { openUserStore } from '../adapters/storage/user'
import { t } from '@rocks/core/text'
import { myPlaceCard } from '../places/card'
import { FakePlaceServer } from './placeServer.testkit'

const NOW = 1796731200000 // 2026-12-08T12:00:00Z
const quiet = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined }

let seed = 7
const rand = (): number => {
  seed = (seed * 16807) % 2147483647
  return seed / 2147483647
}

async function make() {
  const clock = new FakeClock()
  clock.advance(NOW)
  const user = await openUserStore(openWasmDb(await loadSqliteForTests(), { strict: true }), NOW)
  const server = new FakePlaceServer()
  const state = { account: 'acct-a' as string | null, on: true, disabled: 0, triggers: 0, marksWritten: 0 }
  const build = () =>
    new PlaceOutbox({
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
      onMarksWritten: () => void state.marksWritten++,
    })
  /** Signs in as another account: the server's bearer follows, as the device token's account would. */
  const signIn = (account: string | null) => {
    state.account = account
    server.bearer = account === null ? null : `tok-${account.slice(-1)}`
  }
  return { clock, user, server, state, outbox: build(), build, signIn }
}
type H = Awaited<ReturnType<typeof make>>

function input(h: H, o: Partial<PlaceAddInput> = {}): PlaceAddInput {
  return {
    id: newReportId(h.clock.now(), rand),
    layer: 'plaques',
    name: 'Harbour wall plaque',
    note: 'Brass plaque on the harbour wall, left of the steps.',
    pos: { lat: 54.12345, lon: -3.23456, method: 'map' },
    fix: { lat: 54.12361, lon: -3.23411, accuracyM: 9 },
    day: '2026-12-08',
    nearby: [{ id: 'artwork-88', name: 'Seal on the slipway', layer: 'artwork', distM: 64 }],
    dataVersion: '2026-11-30.286e0343',
    agreement: { version: PLACE_AGREEMENT_VERSION, atMs: NOW - 60000 },
    client: { app: '1.4.0', platform: 'android' },
    alsoVisited: true,
    ...o,
  }
}

async function add(h: H, o: Partial<PlaceAddInput> = {}): Promise<string> {
  const i = input(h, o)
  const r = await h.outbox.add(i)
  expect(r).toEqual({ ok: true, clientId: i.id, placeId: `ir-${i.id}` })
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

/** A places database that holds the given added places (by client id) among others: what numbersForIds and byId answer. */
function dataHolding(clientIds: string[], o: { name?: string } = {}): Pick<PlacesStore, 'numbersForIds' | 'byId' | 'info'> & { asked: string[][] } {
  const asked: string[][] = []
  const rows = new Map<string, PlaceRow>()
  clientIds.forEach((c, i) => {
    const id = proposalPlaceId(c)
    rows.set(id, { n: 100 + i, id, layer: 1, tier: 2, access: 0, approx: 0, photos: 0, lat5: 5412300, lon5: -323400, name: o.name ?? 'The harbour plaque', kind: null, grade: null, place: null, seen: null })
  })
  return {
    asked,
    info: { dataVersion: 'v2', dataDate: '2026-12-12', contentHash: 'h', schemaVersion: 1, photoBase: '', layers: [{ idx: 0, key: 'artwork' }, { idx: 1, key: 'plaques' }] as LayerRow[] },
    numbersForIds: async (ids) => {
      asked.push([...ids])
      const out = new Map<string, number>()
      for (const id of ids) {
        const r = rows.get(id)
        if (r) out.set(id, r.n)
      }
      return out
    },
    byId: async (id) => rows.get(id) ?? null,
  }
}

describe('the place outbox (new-places.md sections 3.1 and 3.2)', () => {
  it('AU-PLACE-01 a place is saved at once, offline: listed, drawn as a square waiting to send, in the nearby list; the job sends it once, by its id, with its record [REQ-23][REQ-05]', async () => {
    const h = await make()
    h.state.on = false // the server has not said yet; nothing goes, but the place is the person's at once
    const id = await add(h)
    expect(h.state.triggers).toBe(1)
    const [row] = await h.outbox.mine()
    expect(row).toMatchObject({ clientId: id, account: 'acct-a', state: 'queued', name: 'Harbour wall plaque', layer: 'plaques', lat5: 5412345, lon5: -323456, markVisited: '2026-12-08', onMap: 0 })
    expect(placeStatus(row!)).toMatchObject({ shown: 'waiting', square: true, look: 'waiting' })
    expect(JSON.parse(row!.body)).toMatchObject({ v: 1, id, layer: 'plaques', pos: { method: 'map' }, fix: { accuracyM: 9 }, nearby: [{ id: 'artwork-88' }] })
    // its own pin is in the nearby list of the next place the person adds
    const near = await h.outbox.nearby({ info: { layers: [] } as never, within: async () => [] }, { lat5: 5412340, lon5: -323456 })
    expect(near).toMatchObject([{ id: `ir-${id}`, clientId: id }])
    // the flag off: the job asks nothing at all
    const job = new PlacesJob(h.outbox)
    expect(await h.outbox.hasWork()).toBe(false)
    expect(await job.run({ reason: 'manual', online: true })).toEqual({ skipped: 'places_off' })
    expect(h.server.calls).toEqual([])
    // on: it goes, once
    h.state.on = true
    expect(await h.outbox.hasWork()).toBe(true)
    expect(await job.run({ reason: 'manual', online: true })).toEqual({})
    expect(h.server.calls.filter((c) => c.startsWith('POST'))).toEqual([`POST /v1/places ${id}`])
    expect(await h.user.getMyPlace(id)).toMatchObject({ state: 'sent', serverState: 'pending', attempts: 1, lastError: null })
    expect(h.server.stored.get(id)!.text).toBe(row!.body)
    await h.outbox.sendDue()
    expect(h.server.calls.filter((c) => c.startsWith('POST'))).toHaveLength(1)
    // the same id and record again is nothing new; the same id with other content is refused
    expect(await h.outbox.add({ ...input(h), id })).toEqual({ ok: true, clientId: id, placeId: `ir-${id}` })
    expect(await h.outbox.add({ ...input(h), id, name: 'Another name' })).toMatchObject({ ok: false, status: 409, reason: 'id_in_use' })
    expect(await h.user.listMyPlaces({ limit: 10 })).toHaveLength(1)
  })

  it('AU-PLACE-01 an answer lost after the server stored it: kept queued, the next try is answered with the stored one; one place on the server [REQ-23][REQ-05]', async () => {
    const h = await make()
    const id = await add(h)
    h.server.loseAnswers = 1
    const e = await failure(h.outbox.sendDue())
    expect(e.retryable).toBe(true)
    expect(await h.user.getMyPlace(id)).toMatchObject({ state: 'queued', attempts: 1 })
    expect(parseLastError((await h.user.getMyPlace(id))!.lastError)?.code).toBe('timeout')
    expect((await h.outbox.sendDue()).sent).toBe(1)
    expect(h.server.stored.size).toBe(1)
    expect(h.server.calls.filter((c) => c.startsWith('POST'))).toEqual([`POST /v1/places ${id}`, `POST /v1/places ${id}`])
    expect(await h.user.getMyPlace(id)).toMatchObject({ state: 'sent', serverState: 'pending', attempts: 2 })
    // a row found sending at start (the app was killed) is queued again and goes once
    const other = await add(h)
    await h.user.updateMyPlace(other, { state: 'sending' }, h.clock.now())
    const after = h.build()
    expect(await after.recover()).toBe(1)
    expect((await after.sendDue()).sent).toBe(1)
    expect(h.server.stored.size).toBe(2)
  })

  it('AU-PLACE-01 a place goes only under the account it was written under; another account signed in sends none of it [REQ-23][REQ-14]', async () => {
    const h = await make()
    const a = await add(h)
    h.signIn('acct-b')
    expect(await h.outbox.hasWork()).toBe(true) // the refresh asked at start
    await h.outbox.sendDue()
    expect(h.server.calls.filter((c) => c.startsWith('POST'))).toEqual([])
    const b = await add(h, { name: 'Old milestone', layer: 'milestones' })
    await h.outbox.sendDue()
    expect(h.server.calls.filter((c) => c.startsWith('POST'))).toEqual([`POST /v1/places ${b}`])
    expect(h.server.stored.get(b)!.by).toBe('tok-b')
    // signed out: nothing is sent, nothing is added
    h.signIn(null)
    expect(await h.outbox.sendDue()).toEqual({ sent: 0, failed: 0, removed: 0, refreshed: false })
    expect(await h.outbox.add(input(h))).toMatchObject({ ok: false, status: 403, reason: 'not_signed_in' })
    h.signIn('acct-a')
    await h.outbox.sendDue()
    expect(h.server.stored.get(a)!.by).toBe('tok-a')
    expect((await h.user.getMyPlace(a))!.state).toBe('sent')
  })

  it('AU-PLACE-01 the builder refuses on the phone what the server would refuse, and nothing is written [REQ-23]', async () => {
    const h = await make()
    expect(await h.outbox.add(input(h, { layer: 'listed' }))).toMatchObject({ ok: false, status: 422, field: 'layer', reason: 'layer_closed' })
    expect(await h.outbox.add(input(h, { pos: { lat: 48.85, lon: 2.35, method: 'map' } }))).toMatchObject({ ok: false, field: 'pos.lat', reason: 'out_of_range' })
    expect(await h.outbox.add(input(h, { agreement: { version: 0, atMs: 1 } }))).toMatchObject({ ok: false, reason: 'agreement_outdated' })
    expect(await h.user.listMyPlaces({ limit: 10 })).toEqual([])
  })

  it('AU-PLACE-02 the outbox follows D-API-10 for every row of error-codes.json [REQ-23][REQ-08]', async () => {
    const fx = JSON.parse(readFileSync(path.resolve(process.cwd(), '../core/fixtures/auth/error-codes.json'), 'utf8')) as {
      errors: { status: number; error: string; action: string; field: boolean; retryAfter: boolean }[]
    }
    for (const row of fx.errors) {
      const h = await make()
      const id = await add(h)
      const body: Record<string, unknown> = { error: row.error }
      if (row.field) Object.assign(body, { field: 'f', reason: 'bad_value' })
      if (row.retryAfter) body.retryAfterS = 5
      h.server.scripted.push({ status: row.status, body })
      const stored = async () => (await h.user.getMyPlace(id))!
      if (row.status === 404) {
        // E39 is 404 only while places are off on the server: kept, not failed, and nothing more is asked
        await h.outbox.sendDue()
        expect((await stored()).state, row.error).toBe('queued')
        expect(h.state).toMatchObject({ on: false, disabled: 1 })
      } else if (row.action === 'permanent') {
        const run = await h.outbox.sendDue()
        expect(run.failed, `${row.status} ${row.error}`).toBe(1)
        expect((await stored()).state, row.error).toBe('failed')
        expect(parseLastError((await stored()).lastError)).toMatchObject({ code: row.error, status: row.status })
        // a failed place is never retried by itself
        await h.outbox.sendDue()
        expect(h.server.calls.filter((c) => c.startsWith('POST')), row.error).toHaveLength(1)
      } else {
        const e = await failure(h.outbox.sendDue())
        expect(e.action, row.error).toBe(row.action)
        expect((await stored()).state, `${row.status} ${row.error} waits`).toBe('queued')
        expect(parseLastError((await stored()).lastError), row.error).toMatchObject({ code: row.error, status: row.status })
      }
    }
  })

  it('AU-PLACE-02 the place answers: 20 pending keeps it for 6 hours; the day\'s ten waits out Retry-After; the total, the same name nearby and an old agreement fail it, and the next still goes [REQ-23]', async () => {
    // 20 waiting to be checked: kept, not failed, tried again in 6 hours (the row's own time and the outbox's)
    {
      const h = await make()
      const id = await add(h)
      const next = await add(h)
      h.server.scripted.push({ status: 409, body: { error: 'place_limit', reason: 'pending' } })
      const run = await h.outbox.sendDue()
      expect(run).toMatchObject({ failed: 0, sent: 0 })
      expect(await h.user.getMyPlace(id)).toMatchObject({ state: 'queued', nextAttemptAt: h.clock.now() + 6 * 3600000 })
      expect((await h.user.getMyPlace(next))!.state).toBe('queued') // not tried: the server takes no more now
      expect(Number(await h.user.getSync(PLACE_NOT_BEFORE_KEY))).toBe(h.clock.now() + 6 * 3600000)
      expect(placeStatus((await h.user.getMyPlace(id))!)!.explain!.key).toBe('propose.limit.pending')
      h.clock.advance(6 * 3600000 - 1000)
      await h.outbox.sendDue()
      expect(h.server.calls.filter((c) => c.startsWith('POST'))).toHaveLength(1)
      h.clock.advance(1000)
      expect((await h.outbox.sendDue()).sent).toBe(2)
    }
    // the day's ten: kept, and not tried again before the server's time
    {
      const h = await make()
      const id = await add(h)
      h.server.scripted.push({ status: 429, body: { error: 'rate_limited', retryAfterS: 7200 } })
      const e = await failure(h.outbox.sendDue())
      expect(e.retryable).toBe(true)
      expect((await h.user.getMyPlace(id))!.state).toBe('queued')
      expect(placeStatus((await h.user.getMyPlace(id))!)!.explain!.key).toBe('propose.limit.day')
      expect(Number(await h.user.getSync(PLACE_NOT_BEFORE_KEY))).toBe(h.clock.now() + 7200000)
      h.clock.advance(7200000 - 1000)
      await h.outbox.sendDue()
      expect(h.server.calls.filter((c) => c.startsWith('POST'))).toHaveLength(1)
      h.clock.advance(1000)
      expect((await h.outbox.sendDue()).sent).toBe(1)
    }
    // failed for good, with the words and the action the status gives
    for (const [status, body, explain, action] of [
      [409, { error: 'place_limit', reason: 'total' }, 'propose.limit.total', null],
      [409, { error: 'place_exists' }, 'propose.err.exists', null],
      [422, { error: 'agreement_outdated', field: 'agreement.version', reason: 'bad_value' }, 'place_agree.changed', 'send_again'],
      [422, { error: 'invalid', field: 'layer', reason: 'layer_closed' }, 'propose.err.invalid', null],
    ] as const) {
      const h = await make()
      const id = await add(h)
      const other = await add(h)
      h.server.scripted.push({ status, body })
      const run = await h.outbox.sendDue()
      expect(run, body.error).toMatchObject({ failed: 1, sent: 1 })
      const row = (await h.user.getMyPlace(id))!
      expect(row.state, body.error).toBe('failed')
      expect(placeStatus(row), body.error).toMatchObject({ shown: 'failed', explain: { key: explain }, action })
      expect((await h.user.getMyPlace(other))!.state).toBe('sent')
    }
    // an answer that is not the place is a lost answer: kept and retried
    {
      const h = await make()
      const id = await add(h)
      const api = h.server.api()
      const broken = h.build()
      ;(broken as unknown as { d: { api: unknown } }).d.api = { places: { ...api.places, create: async () => ({ html: '<html>wifi sign-in</html>' }) } }
      expect((await failure(broken.sendDue())).kind).toBe('bad_response')
      expect((await h.user.getMyPlace(id))!.state).toBe('queued')
    }
  })
})

describe('the refresh from the server (E40, new-places.md 3.2)', () => {
  it('AU-PLACE-03 another phone\'s proposal appears here; one removed elsewhere goes; the owner\'s final values replace the sent ones [REQ-23]', async () => {
    const h = await make()
    const kept = await add(h)
    const goes = await add(h, { name: 'Old milestone', layer: 'milestones' })
    await h.outbox.sendDue()
    // made on another phone of the same account, and one of another account's
    const elsewhere = newReportId(h.clock.now(), rand)
    h.server.storeFromElsewhere({ v: 1, id: elsewhere, name: 'Wishing well', note: 'A small well under the oak, with a stone lid.', pos: { lat: 54.2, lon: -3.1, method: 'gps', accuracyM: 6 }, day: '2026-12-07', nearby: [] })
    h.server.storeFromElsewhere({ v: 1, id: newReportId(h.clock.now(), rand), name: 'Not mine', note: 'Someone else entirely, far away.', pos: { lat: 52, lon: -1, method: 'map' }, day: '2026-12-07', nearby: [] }, 'tok-z')
    // removed on another phone; accepted with a corrected name and position
    h.server.stored.delete(goes)
    h.server.decide(kept, 'accepted', { final: { layer: 'plaques', name: 'The harbour plaque', pos: { lat: 54.123, lon: -3.234 } } })
    h.clock.advance(PLACE_NEWS_MIN_GAP_MS)
    h.outbox.askForNews()
    const run = await h.outbox.sendDue()
    expect(run.refreshed).toBe(true)
    expect((await h.outbox.mine()).map((r) => r.clientId).sort()).toEqual([kept, elsewhere].sort())
    expect(await h.user.getMyPlace(goes)).toBeNull()
    expect(await h.user.getMyPlace(elsewhere)).toMatchObject({ account: 'acct-a', state: 'sent', serverState: 'pending', name: 'Wishing well', layer: null, lat5: 5420000, lon5: -310000 })
    expect(JSON.parse((await h.user.getMyPlace(elsewhere))!.body)).toMatchObject({ id: elsewhere, note: 'A small well under the oak, with a stone lid.' })
    const acc = (await h.user.getMyPlace(kept))!
    expect(acc).toMatchObject({ serverState: 'accepted', decidedDay: '2026-12-09', finalName: 'The harbour plaque', finalLayer: 'plaques', finalLat5: 5412300, finalLon5: -323400 })
    expect(placeStatus(acc)).toMatchObject({ shown: 'accepted', changed: { key: 'place_mine.changed' }, look: 'accepted' })
    // refused later, with its reason
    h.server.decide(elsewhere, 'rejected', { reason: 'private' })
    h.clock.advance(PLACE_NEWS_MIN_GAP_MS)
    h.outbox.askForNews()
    await h.outbox.sendDue()
    expect(placeStatus((await h.user.getMyPlace(elsewhere))!)).toMatchObject({ shown: 'rejected', look: 'faded', word: { key: 'place_mine.state.rejected' } })
  })

  it('AU-PLACE-03 at most once in ten minutes, to the last page; a listing cut short deletes nothing; a lost E39 answer found in the list is sent [REQ-23]', async () => {
    const h = await make()
    const ids: string[] = []
    for (let i = 0; i < 4; i++) ids.push(await add(h, { name: `Stone number ${i + 1}` }))
    await h.outbox.sendDue()
    const lists = () => h.server.calls.filter((c) => c.startsWith('GET')).length
    expect(lists()).toBe(1) // at start
    h.outbox.askForNews()
    await h.outbox.sendDue()
    expect(lists()).toBe(1) // asked again within ten minutes: not yet
    expect(await h.outbox.hasWork()).toBe(false)
    h.clock.advance(PLACE_NEWS_MIN_GAP_MS)
    expect(await h.outbox.hasWork()).toBe(true)
    h.server.pageMax = 3 // the server's pages are smaller than asked: the phone reads on to the last
    await h.outbox.sendDue()
    expect(lists()).toBe(3)
    expect((await h.outbox.mine())).toHaveLength(4)
    // a failing read deletes nothing and is asked again later
    h.server.failList = new ServerError({ kind: 'timeout', action: 'backoff', retryable: true, detail: 'x' })
    h.server.stored.clear()
    h.clock.advance(PLACE_NEWS_MIN_GAP_MS)
    h.outbox.askForNews()
    await h.outbox.sendDue()
    expect(await h.outbox.mine()).toHaveLength(4)
    expect(await h.outbox.hasWork()).toBe(false) // asked again, but only once ten minutes have passed
    h.clock.advance(PLACE_NEWS_MIN_GAP_MS)
    expect(await h.outbox.hasWork()).toBe(true)
    // the answer to a place was lost and the row failed for something else: the list says the server has it
    h.server.failList = null
    const lost = await add(h, { name: 'Lost answer stone' })
    h.server.storeFromElsewhere(JSON.parse((await h.user.getMyPlace(lost))!.body) as Record<string, unknown>)
    await h.user.updateMyPlace(lost, { state: 'failed' }, h.clock.now())
    h.outbox.askForNews()
    await h.outbox.sendDue()
    expect(await h.user.getMyPlace(lost)).toMatchObject({ state: 'sent', serverState: 'pending', lastError: null })
  })
})

describe('when the public data holds a proposal (new-places.md 3.4)', () => {
  it('AU-PLACE-04 on_map is set from the active places, the square is no longer drawn, the visited mark is written once on the day seen; the data over the server [REQ-23][REQ-13]', async () => {
    const h = await make()
    const arrived = await add(h, { day: '2026-12-06' })
    const waiting = await add(h, { name: 'Old milestone', alsoVisited: false })
    await h.outbox.sendDue()
    const data = dataHolding([arrived])
    expect(await h.outbox.syncOnMap(data)).toBe(1)
    expect(data.asked[0]!.sort()).toEqual([`ir-${arrived}`, `ir-${waiting}`].sort())
    const row = (await h.user.getMyPlace(arrived))!
    expect(row).toMatchObject({ onMap: 1, markVisited: null })
    // the server still says pending: the data wins, and the square is not drawn
    expect(row.serverState).toBe('pending')
    expect(placeStatus(row)).toMatchObject({ shown: 'on_map', square: false })
    expect(placeStatus((await h.user.getMyPlace(waiting))!)).toMatchObject({ square: true })
    // visited on the day seen, under its account, with the public place's snapshot, and the marks are read again
    const v = (await h.user.visitedPage(10, 0)).find((x) => x.placeId === `ir-${arrived}`)!
    expect(v).toMatchObject({ visitedOn: '2026-12-06', snapName: 'The harbour plaque', snapLayer: 'plaques', snapLat5: 5412300, snapLon5: -323400, source: 'local', dirty: 1 })
    expect(h.state.marksWritten).toBe(1)
    // once: a second install of the same data, or the person unmarking it, writes nothing more
    await h.user.clearVisited(`ir-${arrived}`, h.clock.now())
    expect(await h.outbox.syncOnMap(data)).toBe(0)
    expect((await h.user.visitedIds()).has(`ir-${arrived}`)).toBe(false)
    expect(h.state.marksWritten).toBe(1)
    // taken out of the data again: the square comes back
    expect(await h.outbox.syncOnMap(dataHolding([]))).toBe(1)
    expect((await h.user.getMyPlace(arrived))!.onMap).toBe(0)
  })

  it('AU-PLACE-04 a place that arrives while its account is signed out waits to be marked visited until that account signs in; another account never marks it [REQ-23][REQ-14]', async () => {
    const h = await make()
    const id = await add(h)
    await h.outbox.sendDue()
    h.signIn('acct-b')
    await h.outbox.syncOnMap(dataHolding([id]))
    expect(await h.user.getMyPlace(id)).toMatchObject({ onMap: 1, markVisited: '2026-12-08' })
    expect((await h.user.visitedIds()).size).toBe(0)
    h.signIn(null)
    await h.outbox.syncOnMap(dataHolding([id]))
    expect((await h.user.visitedIds()).size).toBe(0)
    h.signIn('acct-a')
    await h.outbox.syncOnMap(dataHolding([id]))
    expect(await h.user.getMyPlace(id)).toMatchObject({ markVisited: null })
    expect([...(await h.user.visitedIds())]).toEqual([`ir-${id}`])
  })

  it('AU-PLACE-04 a proposal first learnt of from E40 (made on another phone) that the active data already holds is matched at once: no square beside its public pin until the next start [REQ-23]', async () => {
    const h = await make()
    const elsewhere = newReportId(h.clock.now(), rand)
    h.server.storeFromElsewhere({ v: 1, id: elsewhere, name: 'Wishing well', note: 'A small well under the oak, with a stone lid.', pos: { lat: 54.2, lon: -3.1, method: 'gps', accuracyM: 6 }, day: '2026-12-07', nearby: [] })
    h.server.decide(elsewhere, 'accepted')
    const data = dataHolding([elsewhere])
    const outbox = new PlaceOutbox({ store: h.user, api: h.server.api(), clock: h.clock, log: quiet, account: () => h.state.account, enabled: () => true, places: () => data })
    outbox.askForNews()
    expect((await outbox.sendDue()).refreshed).toBe(true)
    expect(await h.user.getMyPlace(elsewhere)).toMatchObject({ state: 'sent', onMap: 1 })
    expect(placeStatus((await h.user.getMyPlace(elsewhere))!)).toMatchObject({ shown: 'on_map', square: false })
  })
})

describe('removing a place (new-places.md 2.8)', () => {
  it('AU-PLACE-05 not sent: gone from the phone at once, nothing asked; failed: the same; sent, waiting or refused: gone from the person\'s lists at once and from the server by E41, queued offline and sent later [REQ-23][REQ-14]', async () => {
    const h = await make()
    const unsent = await add(h)
    expect(await h.outbox.remove(unsent)).toBe('deleted')
    expect(await h.user.getMyPlace(unsent)).toBeNull()
    const refused = await add(h)
    h.server.scripted.push({ status: 409, body: { error: 'place_exists' } })
    await h.outbox.sendDue()
    expect(await h.outbox.remove(refused)).toBe('deleted')
    const pending = await add(h)
    const rejected = await add(h, { name: 'Old milestone' })
    await h.outbox.sendDue()
    h.server.decide(rejected, 'rejected', { reason: 'exists' })
    const before = h.server.calls.length
    // offline: queued, and gone from the person's map and lists at once
    expect(await h.outbox.remove(pending)).toBe('queued')
    expect(await h.outbox.remove(rejected)).toBe('queued')
    expect((await h.outbox.mine()).map((r) => r.clientId)).toEqual([])
    expect(await h.outbox.one(pending)).toBeNull()
    expect(placeStatus((await h.user.getMyPlace(pending))!)).toBeNull()
    expect(h.server.calls.length).toBe(before)
    expect(await h.outbox.hasWork()).toBe(true)
    // online: sent, and the server holds neither
    const run = await h.outbox.sendDue()
    expect(run.removed).toBe(2)
    expect(h.server.calls.filter((c) => c.startsWith('DELETE')).sort()).toEqual([`DELETE /v1/places/${pending}`, `DELETE /v1/places/${rejected}`].sort())
    expect(h.server.stored.size).toBe(0)
    expect(await h.user.listMyPlaces({ limit: 10 })).toEqual([])
  })

  it('AU-PLACE-05 accepted and on the map: released on the server, the place stays in the data, the row goes; a 404 is done; a removal that fails waits; one removed while it was being sent goes after [REQ-23][REQ-14]', async () => {
    const h = await make()
    const accepted = await add(h)
    await h.outbox.sendDue()
    h.server.decide(accepted, 'accepted', { final: { layer: 'plaques', name: 'The harbour plaque', pos: { lat: 54.123, lon: -3.234 } } })
    await h.outbox.syncOnMap(dataHolding([accepted]))
    expect(await h.outbox.remove(accepted)).toBe('queued')
    await h.outbox.sendDue()
    expect(await h.user.getMyPlace(accepted)).toBeNull()
    expect(h.server.stored.get(accepted)).toMatchObject({ released: true, by: null })
    // a removal the server answers 404 (already gone) is done
    const gone = await add(h)
    await h.outbox.sendDue()
    h.server.stored.delete(gone)
    await h.outbox.remove(gone)
    expect((await h.outbox.sendDue()).removed).toBe(1)
    expect(await h.user.getMyPlace(gone)).toBeNull()
    // a removal that cannot reach the server waits as removing
    const later = await add(h)
    await h.outbox.sendDue()
    await h.outbox.remove(later)
    const api = h.server.api()
    const offline = h.build()
    ;(offline as unknown as { d: { api: unknown } }).d.api = { places: { ...api.places, remove: async () => { throw new ServerError({ kind: 'unreachable', action: 'backoff', retryable: true, detail: 'x' }) } } }
    expect((await failure(offline.sendDue())).kind).toBe('unreachable')
    expect((await h.user.getMyPlace(later))!.state).toBe('removing')
    await h.outbox.sendDue()
    expect(await h.user.getMyPlace(later)).toBeNull()
    // queued and tried before (its answer may have been lost): a removal is sent, not a silent delete
    const tried = await add(h)
    h.server.loseAnswers = 1
    await failure(h.outbox.sendDue())
    expect(await h.outbox.remove(tried)).toBe('queued')
    await h.outbox.sendDue()
    expect(h.server.stored.has(tried)).toBe(false)
    expect(await h.user.getMyPlace(tried)).toBeNull()
    // another account's row is not this person's to remove
    const theirs = await add(h)
    h.signIn('acct-b')
    expect(await h.outbox.remove(theirs)).toBeNull()
    expect(await h.user.getMyPlace(theirs)).not.toBeNull()
  })
})

describe('accounts on one phone (decision I-36)', () => {
  it('AU-PLACE-09 a removal answered 404 while adding places is switched off is kept, and goes once it is back on [REQ-23][REQ-14]', async () => {
    const h = await make()
    const id = await add(h)
    await h.outbox.sendDue()
    expect(await h.outbox.remove(id)).toBe('queued')
    h.server.switchedOff = true
    await h.outbox.sendDue()
    expect((await h.user.getMyPlace(id))!.state).toBe('removing')
    expect(h.state).toMatchObject({ on: false, disabled: 1 })
    expect(h.server.stored.has(id)).toBe(true)
    h.state.on = true
    h.server.switchedOff = false
    expect((await h.outbox.sendDue()).removed).toBe(1)
    expect(h.server.stored.has(id)).toBe(false)
    expect(await h.user.getMyPlace(id)).toBeNull()
  })

  it('AU-PLACE-06 another account sees none of them; signed out, the last account\'s show; they come back with their account; account deletion deletes them here; the 90-day rule takes them [REQ-23][REQ-14]', async () => {
    const h = await make()
    await h.user.setSync('marks.account', 'acct-a')
    const a1 = await add(h)
    const a2 = await add(h, { name: 'Old milestone' })
    h.signIn('acct-b')
    await h.user.setSync('marks.account', 'acct-b')
    expect(await h.outbox.mine()).toEqual([])
    expect(await h.outbox.one(a1)).toBeNull()
    const b1 = await add(h, { name: 'Wishing well' })
    expect((await h.outbox.mine()).map((r) => r.clientId)).toEqual([b1])
    // signed out: the last account's (the one whose marks the phone holds)
    h.signIn(null)
    expect((await h.outbox.mine()).map((r) => r.clientId)).toEqual([b1])
    expect(await h.outbox.one(b1)).not.toBeNull()
    expect(await h.outbox.one(a1)).toBeNull()
    // A back: its own come back
    h.signIn('acct-a')
    await h.user.setSync('marks.account', 'acct-a')
    expect((await h.outbox.mine()).map((r) => r.clientId).sort()).toEqual([a1, a2].sort())
    // B deletes its account (on another phone or here): its rows go from this phone, A's stay
    expect(await h.outbox.forgetAccount('acct-b')).toBe(1)
    expect(await h.user.getMyPlace(b1)).toBeNull()
    // B's rows of a later visit are put aside and go after 90 days; A's stay
    h.signIn('acct-b')
    const b2 = await add(h, { name: 'Wishing well' })
    h.signIn('acct-a')
    const DAY = 86_400_000
    expect(await h.user.pruneAside(h.clock.now(), 90 * DAY)).toBe(0)
    expect(await h.user.pruneAside(h.clock.now() + 90 * DAY, 90 * DAY)).toBe(1)
    expect(await h.user.getMyPlace(b2)).toBeNull()
    expect((await h.outbox.mine()).map((r) => r.clientId).sort()).toEqual([a1, a2].sort())
  })

  it('AU-PLACE-08 a place learnt from the list (a second phone, a reinstall) takes the version of its rules from the list, and is brought up to date when the list is read again; one sent from this phone keeps its own record [REQ-23][REQ-14]', async () => {
    const h = await make()
    const noteLine = async (id: string) => myPlaceCard((await h.user.getMyPlace(id))!, [], () => 0)?.noteLine
    const here = await add(h)
    await h.outbox.sendDue()
    const v2 = newReportId(h.clock.now(), rand)
    const v1 = newReportId(h.clock.now() + 1, rand)
    const rec = (id: string, version: number) => ({ v: 1, id, name: 'Wishing well', note: 'A small well under the oak, with a stone lid.', pos: { lat: 54.2, lon: -3.1, method: 'map' }, day: '2026-12-07', nearby: [], agreement: { version, atMs: NOW - 86400000 } })
    h.server.storeFromElsewhere(rec(v2, 2))
    h.server.storeFromElsewhere(rec(v1, 1))
    // a server that lists no agreement: the version is not known, and the card says nothing about who sees the note
    h.server.listAgreement = false
    h.clock.advance(PLACE_NEWS_MIN_GAP_MS)
    h.outbox.askForNews()
    await h.outbox.sendDue()
    expect(await noteLine(v2)).toBeNull()
    expect(await noteLine(v1)).toBeNull()
    expect(await noteLine(here)).toBe(t('place_mine.note_public_now'))
    // listed again with the agreement: brought up to date
    h.server.listAgreement = true
    h.clock.advance(PLACE_NEWS_MIN_GAP_MS)
    h.outbox.askForNews()
    await h.outbox.sendDue()
    expect(await noteLine(v2)).toBe(t('place_mine.note_public'))
    expect(await noteLine(v1)).toBe(t('place_mine.note_private'))
    // the row sent from here still holds the record it was sent with, not the list's item
    const body = JSON.parse((await h.user.getMyPlace(here))!.body) as { v?: number; nearby?: unknown[]; agreement?: { atMs?: number } }
    expect(body).toMatchObject({ v: 1, agreement: { atMs: NOW - 60000 } })
    expect(body.nearby).toHaveLength(1)
  })

  it('AU-PLACE-07 a place removed after the job picked it and before it was marked sending is not sent: the row is marked only while it is still queued [REQ-23][REQ-14]', async () => {
    const h = await make()
    const id = await add(h)
    const next = h.user.nextMyPlaceToSend.bind(h.user)
    h.user.nextMyPlaceToSend = async (account: string, now: number) => {
      const row = await next(account, now)
      if (row !== null && row.clientId === id) expect(await h.outbox.remove(id)).toBe('deleted')
      return row
    }
    const run = await h.outbox.sendDue()
    expect(run.sent).toBe(0)
    expect(h.server.calls.filter((c) => c.startsWith('POST'))).toEqual([])
    expect(h.server.stored.size).toBe(0)
    expect(await h.user.getMyPlace(id)).toBeNull()
  })

  it('AU-PLACE-07 a removal that read the row just before the job marked it sending does not delete it: it is removed as one the server may hold [REQ-23][REQ-14]', async () => {
    const h = await make()
    const id = await add(h)
    const stale = (await h.user.getMyPlace(id))!
    expect(await h.user.updateMyPlace(id, { state: 'sending', attempts: 1 }, h.clock.now(), { state: 'queued' })).toBe(true)
    const get = h.user.getMyPlace.bind(h.user)
    let first = true
    h.user.getMyPlace = async (clientId: string) => {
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
