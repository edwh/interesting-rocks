// The photo outbox and its job (photos.md section 3) against a real user database (wasm SQLite, migration 4), the fake
// upload and photo files, and the photo half of the server (photoServer.testkit.ts).
import { describe, expect, it } from 'vitest'
import { FakeClock } from '@rocks/core/ports'
import { PHOTO_NOT_BEFORE_KEY, PhotoOutbox, PHOTO_AGREEMENT_VERSION } from '@rocks/core/photos'
import type { PhotoRecordInput, RedrawFn } from '@rocks/core/photos'
import { newReportId, parseLastError } from '@rocks/core/reports'
import { ServerError } from '@rocks/core/server'
import { PhotosJob } from '@rocks/core/sync'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { MemoryPhotoFiles } from '../adapters/photoFiles/fake'
import { openWasmDb } from '../adapters/storage/sqlWasm'
import { loadSqliteForTests } from '../adapters/storage/testing/loadSqlite'
import { openUserStore } from '../adapters/storage/user'
import { FakeUpload } from '../adapters/upload/fake'
import { FakePhotoServer } from './photoServer.testkit'

const NOW = 1796731200000
const SERVER = 'https://rocks.example.org/'
const quiet = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined }

let seed = 1
const rand = (): number => {
  seed = (seed * 16807) % 2147483647
  return seed / 2147483647
}

async function make(o: { redraw?: RedrawFn } = {}) {
  const clock = new FakeClock()
  clock.advance(NOW)
  const user = await openUserStore(openWasmDb(await loadSqliteForTests(), { strict: true }), NOW)
  const files = new MemoryPhotoFiles()
  const upload = new FakeUpload()
  const server = new FakePhotoServer()
  upload.handler = (r) => server.upload(r)
  const state = { account: 'acct-a' as string | null, on: true, disabled: 0, triggers: 0 }
  const build = () =>
    new PhotoOutbox({
      store: user,
      files,
      upload,
      api: server.api(),
      clock,
      log: quiet,
      account: () => state.account,
      baseUrl: () => SERVER,
      token: async () => 'tok-1',
      enabled: () => state.on,
      confirmEnabled: async () => !server.switchedOff,
      onDisabled: () => {
        state.on = false
        state.disabled++
      },
      trigger: () => void state.triggers++,
      ...(o.redraw ? { redraw: o.redraw } : {}),
    })
  return { clock, user, files, upload, server, state, outbox: build(), build }
}
type H = Awaited<ReturnType<typeof make>>

const jpeg = (n: number): Blob => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, n, n, n])], { type: 'image/jpeg' })

function input(h: H, o: { report?: string | null; source?: 'camera' | 'library' } = {}): Omit<PhotoRecordInput, 'sha256' | 'bytes'> {
  return {
    id: newReportId(h.clock.now(), rand),
    place: { id: 'plaques-1201', layer: 'plaques', name: 'Blue plaque, Ada Lovelace', pos: [51.5073, -0.1276] },
    report: o.report ?? null,
    takenDay: '2026-12-08',
    source: o.source ?? 'camera',
    pos: (o.source ?? 'camera') === 'camera' ? { lat: 51.50741, lon: -0.12771, accuracyM: 8, from: 'phone' } : null,
    credit: 'Jo Bloggs',
    agreement: { version: PHOTO_AGREEMENT_VERSION, atMs: NOW - 60000 },
  }
}

async function addPhoto(h: H, o: Parameters<typeof input>[1] = {}, n = 1): Promise<string> {
  const i = input(h, o)
  expect(await h.outbox.add(i, jpeg(n))).toEqual({ ok: true })
  h.clock.advance(1000)
  return i.id
}

async function addReport(h: H, state: string, account = 'acct-a'): Promise<string> {
  const id = newReportId(h.clock.now(), rand)
  await h.user.insertReport({ clientId: id, placeId: 'plaques-1201', state: 'queued', createdAt: h.clock.now(), body: '{}', snapName: 'Blue plaque', snapLayer: 'plaques', snapLat5: 5150730, snapLon5: -12760, account })
  if (state !== 'queued') await h.user.updateReport(id, { state }, h.clock.now())
  h.clock.advance(1000)
  return id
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

describe('the photo outbox (photos.md section 3)', () => {
  it('AU-PHOTO-01 a photo goes once, by its id, only after its visit log has left the phone, oldest first, with the record before the file and the bearer [REQ-22]', async () => {
    const h = await make()
    const report = await addReport(h, 'queued')
    const first = await addPhoto(h, { report }, 1)
    const second = await addPhoto(h, { report }, 2)
    const loose = await addPhoto(h, { report: null, source: 'library' }, 3)
    expect(h.state.triggers).toBe(3) // each queued photo asks the engine for a run
    // the report is still queued: only the photo of no visit log may go
    let run = await h.outbox.sendDue()
    expect(run.sent).toBe(1)
    expect(h.upload.sends.map((s) => JSON.parse(s.record).id)).toEqual([loose])
    // the report went: its photos follow, oldest first, one at a time
    await h.user.updateReport(report, { state: 'sent' }, h.clock.now())
    run = await h.outbox.sendDue()
    expect(run.sent).toBe(2)
    expect(h.upload.sends.map((s) => JSON.parse(s.record).id)).toEqual([loose, first, second])
    const s = h.upload.sends[1]!
    expect(s).toMatchObject({ url: 'https://rocks.example.org/v1/photos', token: 'tok-1', fileName: `${first}.jpg`, stallMs: 60000, size: 7 })
    expect(JSON.parse(s.record)).toMatchObject({ v: 1, id: first, report, source: 'camera', licence: 'CC-BY-SA-4.0', credit: 'Jo Bloggs', bytes: 7 })
    expect(JSON.parse(s.record).sha256).toMatch(/^[0-9a-f]{64}$/)
    const row = (await h.user.getMyPhoto(first))!
    expect(row).toMatchObject({ state: 'sent', serverState: 'pending', account: 'acct-a', reportClientId: report, attempts: 1, lastError: null })
    expect(row.serverKey).toBe(h.server.stored.get(first)!.key)
    // nothing more to send
    expect((await h.outbox.sendDue()).sent).toBe(0)
    expect(h.upload.sends).toHaveLength(3)
    // a failed or withdrawn report lets its photos go as well
    for (const st of ['failed', 'withdrawn']) {
      const r = await addReport(h, st)
      const p = await addPhoto(h, { report: r }, 4)
      await h.outbox.sendDue()
      expect((await h.user.getMyPhoto(p))!.state, st).toBe('sent')
    }
  })

  it('AU-PHOTO-01 an answer lost after the server stored the photo: the photo waits, and the next try is answered with the stored one; one photo on the server [REQ-22][REQ-05]', async () => {
    const h = await make()
    const id = await addPhoto(h)
    h.server.loseAnswers = 1
    const e = await failure(h.outbox.sendDue())
    expect(e).toMatchObject({ kind: 'timeout', retryable: true })
    expect((await h.user.getMyPhoto(id))!).toMatchObject({ state: 'waiting', attempts: 1 })
    expect(parseLastError((await h.user.getMyPhoto(id))!.lastError)).toMatchObject({ code: 'timeout' })
    expect((await h.outbox.sendDue()).sent).toBe(1)
    expect(h.upload.sends.map((s) => JSON.parse(s.record).id)).toEqual([id, id])
    expect(h.server.stored.size).toBe(1)
    expect((await h.user.getMyPhoto(id))!).toMatchObject({ state: 'sent', attempts: 2, lastError: null })
  })

  it('AU-PHOTO-01 a photo is sent only under the account it was written under; another account signed in sends none of it, and an account change stops a run [REQ-22][REQ-14]', async () => {
    const h = await make()
    const a = await addPhoto(h, {}, 1)
    h.state.account = 'acct-b'
    expect(await h.outbox.hasWork()).toBe(false)
    expect((await h.outbox.sendDue()).sent).toBe(0)
    expect(h.upload.sends).toHaveLength(0)
    const b = await addPhoto(h, {}, 2)
    expect((await h.user.getMyPhoto(b))!.account).toBe('acct-b')
    await h.outbox.sendDue()
    expect(h.upload.sends.map((s) => JSON.parse(s.record).id)).toEqual([b])
    // signed out: nothing is written or sent
    h.state.account = null
    expect(await h.outbox.add(input(h), jpeg(9))).toMatchObject({ ok: false, reason: 'not_signed_in' })
    expect((await h.outbox.sendDue()).sent).toBe(0)
    // back to the first account: its photo goes; if the account changes while one is going, the next waits
    h.state.account = 'acct-a'
    const a2 = await addPhoto(h, {}, 3)
    h.upload.handler = (r) => {
      h.state.account = 'acct-b'
      return h.server.upload(r)
    }
    await h.outbox.sendDue()
    expect(h.upload.sends.map((s) => JSON.parse(s.record).id)).toEqual([b, a])
    expect((await h.user.getMyPhoto(a2))!.state).toBe('waiting')
  })

  it('AU-PHOTO-01 a record the server would refuse is not queued, and the same id with the same file again is no second photo [REQ-22]', async () => {
    const h = await make()
    const i = input(h)
    expect(await h.outbox.add(i, jpeg(1))).toEqual({ ok: true })
    expect(await h.outbox.add(i, jpeg(1))).toEqual({ ok: true })
    expect(await h.outbox.add(i, jpeg(2))).toMatchObject({ ok: false, status: 409, reason: 'id_in_use' })
    expect(await h.outbox.add({ ...input(h), credit: 'jo@example.org' }, jpeg(3))).toMatchObject({ ok: false, field: 'credit', reason: 'bad_format' })
    expect(await h.outbox.add({ ...input(h), agreement: { version: 0, atMs: NOW } }, jpeg(4))).toMatchObject({ ok: false, reason: 'agreement_outdated' })
    expect(await h.outbox.add({ ...input(h), source: 'library' }, jpeg(5))).toMatchObject({ ok: false, field: 'pos.from' })
    expect(await h.user.listMyPhotos({ limit: 10 })).toHaveLength(1)
    expect(h.files.names()).toEqual([`${i.id}.jpg`])
  })

  it('AU-PHOTO-01 with the server\'s feature flag off the job asks nothing and sends nothing, and a 404 from the upload switches it off [REQ-22]', async () => {
    const h = await make()
    await addPhoto(h)
    h.state.on = false
    const job = new PhotosJob(h.outbox)
    expect(await job.hasWork()).toBe(false)
    expect(await job.run({ reason: 'manual', online: true })).toEqual({ skipped: 'photos_off' })
    h.outbox.askForNews()
    expect(await h.outbox.sendDue()).toEqual({ sent: 0, failed: 0, removed: 0, refreshed: false })
    expect(h.upload.sends).toEqual([])
    expect(h.server.calls).toEqual([])
    // on: it goes; a server that has switched photos off answers 404, and the photo waits for it
    h.state.on = true
    h.upload.scripted.push({ status: 404, headers: {}, text: JSON.stringify({ error: 'not_found' }) })
    const id = (await h.user.listMyPhotos({ limit: 1 }))[0]!.clientId
    expect(await job.run({ reason: 'manual', online: true })).toEqual({})
    expect(h.state).toMatchObject({ on: false, disabled: 1 })
    expect((await h.user.getMyPhoto(id))!.state).toBe('waiting')
    expect(h.upload.sends).toHaveLength(1)
  })

  it('AU-PHOTO-02 the outbox follows D-API-10 for every row of error-codes.json [REQ-22][REQ-08]', async () => {
    const fx = JSON.parse(readFileSync(path.resolve(process.cwd(), '../core/fixtures/auth/error-codes.json'), 'utf8')) as {
      errors: { status: number; error: string; action: string; field: boolean; retryAfter: boolean }[]
    }
    for (const row of fx.errors) {
      const h = await make()
      const id = await addPhoto(h)
      const body: Record<string, unknown> = { error: row.error }
      if (row.field) Object.assign(body, { field: 'f', reason: 'bad_value' })
      if (row.retryAfter) body.retryAfterS = 5
      h.upload.scripted.push({ status: row.status, headers: {}, text: JSON.stringify(body) })
      const stored = async () => (await h.user.getMyPhoto(id))!
      if (row.status === 404) {
        // E29 is 404 only while photos are off on the server: kept, not failed
        await h.outbox.sendDue()
        expect((await stored()).state, row.error).toBe('waiting')
        expect(h.state.on).toBe(false)
      } else if (row.action === 'permanent') {
        const run = await h.outbox.sendDue()
        expect(run.failed, `${row.status} ${row.error}`).toBe(1)
        expect((await stored()).state, row.error).toBe('failed')
        expect(parseLastError((await stored()).lastError)).toMatchObject({ code: row.error, status: row.status })
        // a failed photo is never retried by itself
        await h.outbox.sendDue()
        expect(h.upload.sends, row.error).toHaveLength(1)
      } else {
        const e = await failure(h.outbox.sendDue())
        expect(e.action, row.error).toBe(row.action)
        expect((await stored()).state, `${row.status} ${row.error} waits`).toBe('waiting')
        expect(parseLastError((await stored()).lastError), row.error).toMatchObject({ code: row.error, status: row.status })
      }
    }
  })

  it('AU-PHOTO-02 the photo answers: photos_full and the day\'s limit keep it and wait out Retry-After; 30 pending keeps it for 6 hours; the total, a visit\'s four, an old agreement and a bad image fail it [REQ-22]', async () => {
    const answer = (status: number, body: Record<string, unknown>, headers: Record<string, string> = {}) => ({ status, headers, text: JSON.stringify(body) })
    // kept, and not tried again before the server's time: a whole photo is not sent to be refused
    for (const [res, code, waitMs] of [
      [answer(503, { error: 'photos_full' }, { 'retry-after': '21600' }), 'photos_full', 21600000],
      [answer(429, { error: 'rate_limited', retryAfterS: 7200 }), 'rate_limited', 7200000],
    ] as const) {
      const h = await make()
      const id = await addPhoto(h)
      h.upload.scripted.push(res)
      const e = await failure(h.outbox.sendDue())
      expect(e.retryable, code).toBe(true)
      expect((await h.user.getMyPhoto(id))!.state).toBe('waiting')
      expect(parseLastError((await h.user.getMyPhoto(id))!.lastError)?.code).toBe(code)
      expect(Number(await h.user.getSync(PHOTO_NOT_BEFORE_KEY))).toBe(h.clock.now() + waitMs)
      h.clock.advance(waitMs - 1000)
      await h.outbox.sendDue()
      expect(h.upload.sends, code).toHaveLength(1)
      h.clock.advance(1000)
      expect((await h.outbox.sendDue()).sent, code).toBe(1)
    }
    // 30 waiting to be checked: kept, not failed, tried again in 6 hours
    {
      const h = await make()
      const id = await addPhoto(h)
      h.upload.scripted.push(answer(409, { error: 'photo_limit', reason: 'pending' }))
      expect((await h.outbox.sendDue()).failed).toBe(0)
      expect((await h.user.getMyPhoto(id))!.state).toBe('waiting')
      expect(Number(await h.user.getSync(PHOTO_NOT_BEFORE_KEY))).toBe(h.clock.now() + 6 * 3600000)
    }
    // failed for good, with the code and reason the status words read
    for (const [res, code, reason] of [
      [answer(409, { error: 'photo_limit', reason: 'total' }), 'photo_limit', 'total'],
      [answer(409, { error: 'photo_limit', reason: 'per_visit' }), 'photo_limit', 'per_visit'],
      [answer(422, { error: 'agreement_outdated', field: 'agreement.version' }), 'agreement_outdated', undefined],
      [answer(422, { error: 'bad_image' }), 'bad_image', undefined],
      [answer(413, { error: 'too_large' }), 'too_large', undefined],
    ] as const) {
      const h = await make()
      const id = await addPhoto(h)
      const other = await addPhoto(h, {}, 2)
      h.upload.scripted.push(res)
      const run = await h.outbox.sendDue()
      expect(run, code).toMatchObject({ failed: 1, sent: 1 }) // the next photo still goes
      const err = parseLastError((await h.user.getMyPhoto(id))!.lastError)
      expect((await h.user.getMyPhoto(id))!.state, code).toBe('failed')
      expect(err, code).toMatchObject({ code, ...(reason ? { reason } : {}) })
      expect((await h.user.getMyPhoto(other))!.state).toBe('sent')
    }
    // an answer that is not the photo is a lost answer: kept and retried
    {
      const h = await make()
      const id = await addPhoto(h)
      h.upload.scripted.push({ status: 201, headers: {}, text: '<html>wifi sign-in</html>' })
      expect((await failure(h.outbox.sendDue())).kind).toBe('bad_response')
      expect((await h.user.getMyPhoto(id))!.state).toBe('waiting')
    }
  })

  it('AU-PHOTO-03 a queued photo survives a restart, file and row; one found sending is waiting again and goes once [REQ-22][REQ-05]', async () => {
    const h = await make()
    const id = await addPhoto(h)
    const other = await addPhoto(h, {}, 2)
    // the app was killed mid-upload
    await h.user.updateMyPhoto(id, { state: 'sending' }, h.clock.now())
    const after = h.build() // same database and files, a new outbox: a restart
    expect(h.files.names()).toEqual([`${id}.jpg`, `${other}.jpg`].sort())
    expect(await after.hasWork()).toBe(true)
    const run = await after.sendDue()
    expect(run.sent).toBe(2)
    expect(h.upload.sends.map((s) => JSON.parse(s.record).id)).toEqual([id, other])
    expect(h.upload.sends[0]!.size).toBe(7)
    // a photo whose file is gone fails with its own reason, never silently
    const lost = await addPhoto(h, {}, 3)
    await h.files.remove(`${lost}.jpg`)
    await after.sendDue()
    expect(parseLastError((await h.user.getMyPhoto(lost))!.lastError)?.code).toBe('local_missing')
  })

  it('AU-PHOTO-03 removing: unsent, it goes from the phone at once; sent, a removal queued offline is sent later, the file and the record go [REQ-22][REQ-14]', async () => {
    const h = await make()
    const unsent = await addPhoto(h, {}, 1)
    await h.outbox.remove(unsent)
    expect(await h.user.getMyPhoto(unsent)).toBeNull()
    expect(h.files.names()).toEqual([])
    const sent = await addPhoto(h, {}, 2)
    await h.outbox.sendDue()
    expect((await h.user.getMyPhoto(sent))!.state).toBe('sent')
    // offline: the removal is only queued
    await h.outbox.remove(sent)
    expect((await h.user.getMyPhoto(sent))!.state).toBe('removing')
    expect(h.server.calls).toEqual([])
    // the app restarts, then comes online
    const after = h.build()
    expect(await after.hasWork()).toBe(true)
    const run = await after.sendDue()
    expect(run.removed).toBe(1)
    expect(h.server.calls).toEqual([`DELETE /v1/photos/${sent}`])
    expect(h.server.stored.get(sent)!.state).toBe('removed')
    expect(await h.user.getMyPhoto(sent)).toMatchObject({ state: 'removed', file: null, record: null })
    expect(h.files.names()).toEqual([])
    // a removal the server does not know (already gone) is done too
    const gone = await addPhoto(h, {}, 3)
    await after.sendDue()
    h.server.stored.delete(gone)
    await after.remove(gone)
    await after.sendDue()
    expect((await h.user.getMyPhoto(gone))!.state).toBe('removed')
  })

  it('AU-PHOTO-14 a removal answered 404 while photos are switched off is kept, not taken as done, and goes once they are back on [REQ-22][REQ-14]', async () => {
    const h = await make()
    const id = await addPhoto(h)
    await h.outbox.sendDue()
    await h.outbox.remove(id)
    h.server.switchedOff = true // the phone has not heard yet: it still thinks photos are on
    await h.outbox.sendDue()
    expect((await h.user.getMyPhoto(id))!.state).toBe('removing')
    expect(h.state).toMatchObject({ on: false, disabled: 1 })
    expect(h.server.stored.get(id)!.state).not.toBe('removed')
    // the server cannot be asked whether photos are on: still kept
    h.state.on = true
    const unsure = h.build()
    ;(unsure as unknown as { d: { confirmEnabled: () => Promise<boolean> } }).d.confirmEnabled = async () => {
      throw new ServerError({ kind: 'unreachable', action: 'backoff', retryable: true, detail: 'x' })
    }
    expect((await failure(unsure.sendDue())).kind).toBe('unreachable')
    expect((await h.user.getMyPhoto(id))!.state).toBe('removing')
    // photos are back on: the removal goes and the server holds it as removed
    h.server.switchedOff = false
    expect((await h.outbox.sendDue()).removed).toBe(1)
    expect(h.server.stored.get(id)!.state).toBe('removed')
    expect((await h.user.getMyPhoto(id))!.state).toBe('removed')
  })

  it('AU-PHOTO-15 a waiting photo whose upload keeps failing does not hold back a queued removal [REQ-22][REQ-14]', async () => {
    const h = await make()
    const old = await addPhoto(h, {}, 1)
    await h.outbox.sendDue()
    await h.outbox.remove(old)
    await addPhoto(h, {}, 2)
    h.upload.scripted.push({ status: 503, headers: { 'retry-after': '30' }, text: JSON.stringify({ error: 'busy' }) })
    expect((await failure(h.outbox.sendDue())).retryable).toBe(true)
    expect(h.server.stored.get(old)!.state).toBe('removed')
    expect((await h.user.getMyPhoto(old))!.state).toBe('removed')
  })

  it('AU-PHOTO-03 a photo removed while it was going stays removed: the answer keeps it removing and the removal follows [REQ-22]', async () => {
    const h = await make()
    const id = await addPhoto(h)
    h.upload.handler = async (r) => {
      await h.outbox.remove(id)
      return h.server.upload(r)
    }
    const run = await h.outbox.sendDue()
    expect(run).toMatchObject({ sent: 1, removed: 1 })
    expect(h.server.stored.get(id)!.state).toBe('removed')
    expect((await h.user.getMyPhoto(id))!.state).toBe('removed')
  })

  it('AU-PHOTO-03 news of own photos is read when asked, at most once a minute: decisions arrive, a lost answer is put right, and photos sent from another phone appear [REQ-22]', async () => {
    const h = await make()
    const id = await addPhoto(h)
    h.server.loseAnswers = 1
    await failure(h.outbox.sendDue())
    expect((await h.user.getMyPhoto(id))!.state).toBe('waiting')
    // the reviewer decided meanwhile, and another phone of the account sent one
    h.server.stored.get(id)!.state = 'rejected'
    h.server.stored.get(id)!.reason = 'blurry'
    h.server.stored.set('01a2554f-7380-7a1b-9c2d-3e4f5a6b7c8d', { id: '01a2554f-7380-7a1b-9c2d-3e4f5a6b7c8d', key: 'kother', sha256: 'x', by: 'tok-1', placeId: 'wells-9', report: null, state: 'accepted', reason: null, createdDay: '2026-12-07' })
    // not asked: not read (the waiting photo is sent again and answered with the stored one)
    await h.outbox.sendDue()
    expect(h.server.calls).toEqual([])
    h.outbox.askForNews()
    const run = await h.outbox.sendDue()
    expect(run.refreshed).toBe(true)
    expect(h.server.calls).toEqual(['GET /v1/me/photos'])
    expect(await h.user.getMyPhoto(id)).toMatchObject({ state: 'sent', serverState: 'rejected', reason: 'blurry' })
    expect(await h.user.getMyPhoto('01a2554f-7380-7a1b-9c2d-3e4f5a6b7c8d')).toMatchObject({ state: 'sent', serverState: 'accepted', account: 'acct-a', placeId: 'wells-9', file: null, record: null })
    // asked again within the minute: not read again; after it: read
    h.outbox.askForNews()
    await h.outbox.sendDue()
    expect(h.server.calls).toHaveLength(1)
    h.clock.advance(60000)
    await h.outbox.sendDue()
    expect(h.server.calls).toHaveLength(2)
    // removed on another phone: removed here, its file gone
    h.server.stored.get(id)!.state = 'removed'
    h.clock.advance(60000)
    h.outbox.askForNews()
    await h.outbox.sendDue()
    expect(await h.user.getMyPhoto(id)).toMatchObject({ state: 'removed', file: null })
    expect(h.files.names()).toEqual([])
  })

  it('AU-PHOTO-03 a photo sent from another phone shows the server\'s small copy (E31), fetched once when first shown and kept [REQ-22]', async () => {
    const h = await make()
    const other = '01a2554f-7380-7a1b-9c2d-3e4f5a6b7c8d'
    h.server.stored.set(other, { id: other, key: 'kother', sha256: 'x', by: 'tok-1', placeId: 'wells-9', report: null, state: 'pending', reason: null, createdDay: '2026-12-07' })
    h.outbox.askForNews()
    await h.outbox.sendDue()
    const url = `https://rocks.example.org/v1/me/photos/${other}/image?size=t`
    h.upload.images.set(url, jpeg(9))
    const row = (await h.user.getMyPhoto(other))!
    const [a, b] = await Promise.all([h.outbox.picture(row), h.outbox.picture(row)])
    expect(a?.size).toBe(7)
    expect(b).toBe(a)
    expect(h.upload.fetches).toEqual([{ url, token: 'tok-1' }])
    expect(await h.user.getMyPhoto(other)).toMatchObject({ thumb: `${other}-t.jpg` })
    expect(h.files.names()).toEqual([`${other}-t.jpg`])
    // shown again: from the phone, not fetched
    expect((await h.outbox.picture((await h.user.getMyPhoto(other))!))?.size).toBe(7)
    expect(h.upload.fetches).toHaveLength(1)
    // the phone's own copy is shown as it is; a rejected one from elsewhere has no copy to fetch: a grey tile
    const mine = await addPhoto(h)
    expect((await h.outbox.picture((await h.user.getMyPhoto(mine))!))?.size).toBe(7)
    const rejected = { clientId: '01a2554f-7380-7a1b-9c2d-3e4f5a6b7c8e', account: 'acct-a', file: null, thumb: null, state: 'sent', serverState: 'rejected' }
    expect(await h.outbox.picture(rejected)).toBeNull()
    expect(h.upload.fetches).toHaveLength(1)
    // a failed fetch is not tried again within the minute
    const missing = { ...rejected, serverState: 'pending' }
    expect(await h.outbox.picture(missing)).toBeNull()
    expect(await h.outbox.picture(missing)).toBeNull()
    expect(h.upload.fetches).toHaveLength(2)
  })

  it('AU-PHOTO-03 the files of rows that are gone are deleted, and a deleted account\'s photos go from the phone, rows and files [REQ-22][REQ-14]', async () => {
    const h = await make()
    const kept = await addPhoto(h, {}, 1)
    const gone = await addPhoto(h, {}, 2)
    await h.files.write('01a2554f-7380-7a1b-9c2d-3e4f5a6b7c8d-t.jpg', jpeg(3))
    await h.files.write('stray.txt', jpeg(4))
    await h.user.deleteMyPhoto(gone)
    expect(await h.outbox.sweepFiles()).toBe(3)
    expect(h.files.names()).toEqual([`${kept}.jpg`])
    // another account's photo stays; this account's go, files too
    h.state.account = 'acct-b'
    const theirs = await addPhoto(h, {}, 5)
    h.state.account = 'acct-a'
    await h.outbox.sendDue()
    expect(await h.outbox.forgetAccount('acct-a')).toBe(1)
    expect(await h.user.getMyPhoto(kept)).toBeNull()
    expect(await h.user.getMyPhoto(theirs)).not.toBeNull()
    expect(h.files.names()).toEqual([`${theirs}.jpg`])
  })
})

describe('once the server has decided (photos.md section 2 step 10, section 7; build step 9)', () => {
  /** A drawing that records what it was asked and gives a small JPEG back. */
  function drawing(fail = false) {
    const asked: { maxSide: number; quality: number; turn: boolean }[] = []
    const redraw: RedrawFn = async (_data, o) => {
      asked.push(o)
      return fail ? null : { data: jpeg(48), width: 480, height: 320 }
    }
    return { asked, redraw }
  }

  it('AU-PHOTO-09 a decision (accepted, not used, expired, taken down) replaces the phone\'s full copy by a 480 px one kept with the row; pending keeps the full copy [REQ-22]', async () => {
    const d = drawing()
    const h = await make({ redraw: d.redraw })
    const ids: Record<string, string> = {}
    for (const s of ['pending', 'accepted', 'rejected', 'expired', 'taken_down']) ids[s] = await addPhoto(h, {}, s.length)
    await h.outbox.sendDue()
    for (const [s, id] of Object.entries(ids)) h.server.stored.get(id)!.state = s
    h.outbox.askForNews()
    await h.outbox.sendDue()
    expect(await h.user.getMyPhoto(ids.pending!)).toMatchObject({ file: `${ids.pending}.jpg`, thumb: null })
    for (const s of ['accepted', 'rejected', 'expired', 'taken_down']) {
      const id = ids[s]!
      expect(await h.user.getMyPhoto(id), s).toMatchObject({ file: null, thumb: `${id}-t.jpg`, serverState: s })
      expect((await h.files.read(`${id}-t.jpg`))?.size, s).toBe(7)
    }
    expect(d.asked).toHaveLength(4)
    expect(d.asked[0]).toEqual({ maxSide: 480, quality: 0.75, turn: false })
    expect(h.files.names()).toEqual([`${ids.pending}.jpg`, ...['accepted', 'rejected', 'expired', 'taken_down'].map((s) => `${ids[s]}-t.jpg`)].sort())
    // the small copy is what the card shows from now on, and the sweep of files keeps it
    expect((await h.outbox.picture((await h.user.getMyPhoto(ids.accepted!))!))?.size).toBe(7)
    expect(await h.outbox.sweepFiles()).toBe(0)
    // news again changes nothing more
    h.clock.advance(60000)
    h.outbox.askForNews()
    await h.outbox.sendDue()
    expect(d.asked).toHaveLength(4)
  })

  it('AU-PHOTO-09 with no way to draw, or a drawing that fails, the full copy stays and is made small at the next news [REQ-22]', async () => {
    const failing = drawing(true)
    const h = await make({ redraw: failing.redraw })
    const id = await addPhoto(h)
    await h.outbox.sendDue()
    h.server.stored.get(id)!.state = 'accepted'
    h.outbox.askForNews()
    await h.outbox.sendDue()
    expect(await h.user.getMyPhoto(id)).toMatchObject({ file: `${id}.jpg`, thumb: null, serverState: 'accepted' })
    const ok = drawing()
    const later = h.build
    void later
    const h2 = { ...h, outbox: new PhotoOutbox({ store: h.user, files: h.files, upload: h.upload, api: h.server.api(), clock: h.clock, log: quiet, account: () => 'acct-a', baseUrl: () => SERVER, token: async () => 'tok-1', enabled: () => true, redraw: ok.redraw }) }
    h2.outbox.askForNews()
    await h2.outbox.sendDue()
    expect(await h.user.getMyPhoto(id)).toMatchObject({ file: null, thumb: `${id}-t.jpg` })
    expect(h.files.names()).toEqual([`${id}-t.jpg`])
  })

  it('AU-PHOTO-10 the credit the server holds (E30) is kept with the row: a photo sent from another phone is credited with it, not this phone\'s name [REQ-22][REQ-13]', async () => {
    const h = await make()
    const other = '01a2554f-7380-7a1b-9c2d-3e4f5a6b7c8d'
    h.server.stored.set(other, { id: other, key: 'kother', sha256: 'x', by: 'tok-1', placeId: 'wells-9', report: null, state: 'accepted', reason: null, createdDay: '2026-12-07', credit: 'Jo B. on the tablet' })
    const mine = await addPhoto(h)
    await h.outbox.sendDue()
    h.server.stored.get(mine)!.credit = 'Jo Bloggs'
    h.outbox.askForNews()
    await h.outbox.sendDue()
    expect(await h.user.getMyPhoto(other)).toMatchObject({ credit: 'Jo B. on the tablet', record: null })
    expect(await h.user.getMyPhoto(mine)).toMatchObject({ credit: 'Jo Bloggs' })
    // an answer with no credit keeps the one known
    delete h.server.stored.get(other)!.credit
    h.clock.advance(60000)
    h.outbox.askForNews()
    await h.outbox.sendDue()
    expect(await h.user.getMyPhoto(other)).toMatchObject({ credit: 'Jo B. on the tablet' })
  })

  it('AU-PHOTO-11 a waiting photo tried before (its answer lost, the server holding it) is removed as one the server may hold: the removal is sent and news never brings it back [REQ-22][REQ-14]', async () => {
    const h = await make()
    const id = await addPhoto(h)
    h.server.loseAnswers = 1
    await failure(h.outbox.sendDue())
    expect((await h.user.getMyPhoto(id))!).toMatchObject({ state: 'waiting', attempts: 1 })
    expect(h.server.stored.get(id)!.state).toBe('pending')
    await h.outbox.remove(id)
    // it leaves the person's photos at once
    expect((await h.user.getMyPhoto(id))!.state).toBe('removing')
    expect(await h.outbox.mine({ placeId: 'plaques-1201' })).toEqual([])
    const run = await h.outbox.sendDue()
    expect(run.removed).toBe(1)
    expect(h.server.calls).toEqual([`DELETE /v1/photos/${id}`])
    expect(h.server.stored.get(id)!.state).toBe('removed')
    expect(await h.user.getMyPhoto(id)).toMatchObject({ state: 'removed', file: null, record: null })
    expect(h.files.names()).toEqual([])
    h.outbox.askForNews()
    await h.outbox.sendDue()
    expect(await h.outbox.mine({ placeId: 'plaques-1201' })).toEqual([])
  })

  it('AU-PHOTO-11 Remove tapped while the file is being read for sending is never overtaken: the row is marked sending before the read, the photo goes, and its removal follows [REQ-22][REQ-14]', async () => {
    const h = await make()
    const id = await addPhoto(h)
    const read = h.files.read.bind(h.files)
    let once = true
    h.files.read = async (name: string) => {
      if (once) {
        once = false
        // the row is already marked as being sent when its file is read
        expect((await h.user.getMyPhoto(id))!).toMatchObject({ state: 'sending', attempts: 1 })
        await h.outbox.remove(id)
      }
      return read(name)
    }
    const run = await h.outbox.sendDue()
    expect(run).toMatchObject({ sent: 1, removed: 1 })
    expect(h.server.stored.get(id)!.state).toBe('removed')
    expect((await h.user.getMyPhoto(id))!.state).toBe('removed')
    expect(h.files.names()).toEqual([])
  })

  it('AU-PHOTO-11 a removal that read the row just before it was marked sending does not delete it: it is removed as one the server may hold [REQ-22][REQ-14]', async () => {
    const h = await make()
    const id = await addPhoto(h)
    const stale = (await h.user.getMyPhoto(id))!
    expect(stale).toMatchObject({ state: 'waiting', attempts: 0 })
    // the job marks it as being sent between Remove's read and its delete
    expect(await h.user.updateMyPhoto(id, { state: 'sending', attempts: 1 }, h.clock.now(), { state: 'waiting' })).toBe(true)
    const get = h.user.getMyPhoto.bind(h.user)
    let first = true
    h.user.getMyPhoto = async (clientId: string) => {
      if (first && clientId === id) {
        first = false
        return stale
      }
      return get(clientId)
    }
    await h.outbox.remove(id)
    expect((await get(id))!.state).toBe('removing')
    expect(h.files.names()).toEqual([`${id}.jpg`])
    // and a row no longer waiting is not marked sending
    expect(await h.user.updateMyPhoto(id, { state: 'sending' }, h.clock.now(), { state: 'waiting' })).toBe(false)
    expect((await get(id))!.state).toBe('removing')
  })

  it('AU-PHOTO-12 while photos wait out a limit (30 waiting to be checked, or a long Retry-After) the job says it has no work; after the wait, or with a removal queued, it has [REQ-22]', async () => {
    const answer = (status: number, body: Record<string, unknown>, headers: Record<string, string> = {}) => ({ status, headers, text: JSON.stringify(body) })
    for (const [res, waitMs] of [
      [answer(409, { error: 'photo_limit', reason: 'pending' }), 6 * 3600000],
      [answer(503, { error: 'photos_full' }, { 'retry-after': '21600' }), 21600000],
    ] as const) {
      const h = await make()
      await addPhoto(h, {}, 1)
      await addPhoto(h, {}, 2)
      expect(await h.outbox.hasWork()).toBe(true)
      h.upload.scripted.push(res)
      try {
        await h.outbox.sendDue()
      } catch (e) {
        if (!(e instanceof ServerError)) throw e
      }
      expect(await h.outbox.hasWork()).toBe(false)
      h.clock.advance(waitMs - 1000)
      expect(await h.outbox.hasWork()).toBe(false)
      h.clock.advance(1000)
      expect(await h.outbox.hasWork()).toBe(true)
    }
    // a removal is not held by the wait; news asked for is, for the minute between reads
    const h = await make()
    const sent = await addPhoto(h, {}, 1)
    await h.outbox.sendDue()
    await addPhoto(h, {}, 2)
    h.upload.scripted.push(answer(409, { error: 'photo_limit', reason: 'pending' }))
    await h.outbox.sendDue()
    expect(await h.outbox.hasWork()).toBe(false)
    await h.outbox.remove(sent)
    expect(await h.outbox.hasWork()).toBe(true)
    await h.outbox.sendDue()
    expect(await h.outbox.hasWork()).toBe(false)
    h.outbox.askForNews()
    expect(await h.outbox.hasWork()).toBe(true)
    await h.outbox.sendDue()
    h.outbox.askForNews()
    expect(await h.outbox.hasWork()).toBe(false)
    h.clock.advance(60000)
    expect(await h.outbox.hasWork()).toBe(true)
  })

  it('AU-PHOTO-13 a sent photo the server no longer lists (removed on another phone and forgotten after 30 days) goes from this phone with its files, after a complete listing only [REQ-22][REQ-14]', async () => {
    const h = await make()
    const kept = await addPhoto(h, {}, 1)
    const gone = await addPhoto(h, {}, 2)
    const waiting = await addPhoto(h, {}, 3)
    await h.outbox.sendDue()
    await h.outbox.remove(waiting) // not this rule's: removed here
    const later = await addPhoto(h, {}, 4)
    h.server.loseAnswers = 1
    await failure(h.outbox.sendDue()) // stored, answer lost: waiting here, listed there
    expect((await h.user.getMyPhoto(later))!.state).toBe('waiting')
    // another account's sent row on this phone is not this account's listing's to judge
    await h.user.insertMyPhoto({ clientId: '01a2554f-7380-7a1b-9c2d-3e4f5a6b7c8e', account: 'acct-b', reportClientId: null, placeId: 'wells-9', placeSnapshot: '{"id":"wells-9"}', file: null, record: null, sha256: null, state: 'sent', createdAt: NOW })
    // removed on another phone, then forgotten by the server
    h.server.stored.delete(gone)
    expect(h.files.names()).toContain(`${gone}.jpg`)
    // a listing that fails part-way deletes nothing
    h.server.failMinePage = 0
    h.outbox.askForNews()
    await h.outbox.sendDue()
    expect((await h.user.getMyPhoto(gone))!.state).toBe('sent')
    // a complete one does
    h.clock.advance(60000)
    h.outbox.askForNews()
    const run = await h.outbox.sendDue()
    expect(run.refreshed).toBe(true)
    expect(await h.user.getMyPhoto(gone)).toBeNull()
    expect(h.files.names()).not.toContain(`${gone}.jpg`)
    expect((await h.user.getMyPhoto(kept))!.state).toBe('sent')
    expect((await h.user.getMyPhoto(later))!.state).toBe('sent')
    expect((await h.user.getMyPhoto('01a2554f-7380-7a1b-9c2d-3e4f5a6b7c8e'))!.state).toBe('sent')
  })

  it('AU-PHOTO-13 a listing cut short (more than five pages of photos) deletes nothing [REQ-22]', async () => {
    const h = await make()
    const gone = await addPhoto(h, {}, 1)
    await h.outbox.sendDue()
    h.server.stored.delete(gone)
    for (let k = 0; k < 501; k++) {
      const id = newReportId(NOW - 86400000 + k * 1000, rand)
      h.server.stored.set(id, { id, key: `k${k}`, sha256: 'x', by: 'tok-1', placeId: 'wells-9', report: null, state: 'accepted', reason: null, createdDay: '2026-12-07' })
    }
    h.outbox.askForNews()
    await h.outbox.sendDue()
    expect(h.server.calls.filter((c) => c === 'GET /v1/me/photos')).toHaveLength(5)
    expect((await h.user.getMyPhoto(gone))!.state).toBe('sent')
  })
})
