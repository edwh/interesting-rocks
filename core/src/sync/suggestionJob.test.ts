import { describe, expect, it } from 'vitest'
import type { SuggestionRequest, SuggestionResponse } from '../api/types'
import { FakeClock } from '../ports/fakes'
import type { NewOutboxRow, OutboxRow } from '../ports/storage'
import { ServerError } from '../server/error'
import { QuietLog } from './engine.testkit'
import { MemoryOutboxStore } from './suggestionJob.testkit'
import { SuggestionJob, SuggestionOutbox, buildSuggestion, validateSuggestion, type SuggestionForm } from './suggestionJob'

const NOW = 1796731200000
const ID = '0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e60'

const REQ: SuggestionRequest = { id: ID, name: 'County sculpture trail register', covers: 'Public sculpture in Devon' }

function serverError(status: number, code: string): ServerError {
  return new ServerError({
    kind: status === 429 ? 'rate_limited' : status >= 500 ? 'server' : 'invalid',
    action: status === 429 ? 'wait_retry_after' : status >= 500 ? 'backoff' : 'permanent',
    retryable: status === 429 || status >= 500,
    status,
    code,
    detail: `${status}`,
  })
}

function make() {
  const clock = new FakeClock({ nowMs: NOW })
  const store = new MemoryOutboxStore()
  const log = new QuietLog()
  const calls: SuggestionRequest[] = []
  const state = { fail: null as unknown, loseAnswer: false, stored: new Map<string, string>() }
  const api = {
    suggestions: {
      async create(req: SuggestionRequest): Promise<SuggestionResponse> {
        calls.push(JSON.parse(JSON.stringify(req)) as SuggestionRequest)
        if (state.fail) {
          const e = state.fail
          state.fail = null
          throw e
        }
        const text = JSON.stringify(req)
        const have = state.stored.get(req.id)
        if (have !== undefined && have !== text) throw serverError(409, 'id_conflict')
        state.stored.set(req.id, text)
        if (state.loseAnswer) {
          state.loseAnswer = false
          throw new ServerError({ kind: 'timeout', action: 'backoff', retryable: true, detail: 'lost' })
        }
        return { suggestion: { id: req.id, status: 'new', createdDay: '2026-12-08' } }
      },
      async list(): Promise<never> {
        throw new Error('not used')
      },
    },
  }
  const outbox = new SuggestionOutbox({ store, api, clock, log })
  return { clock, store, log, calls, state, outbox }
}

describe('validateSuggestion: the fields of api.md 10.1', () => {
  it('CU-SUGGEST-01 a name and what it covers are enough [REQ-11]', () => {
    expect(validateSuggestion(REQ)).toEqual({ ok: true, request: REQ })
  })

  it('CU-SUGGEST-02 name and covers are required, trimmed, and within 120 and 200 characters [REQ-11]', () => {
    expect(validateSuggestion({ ...REQ, name: '   ' })).toMatchObject({ ok: false, field: 'name', reason: 'bad_length' })
    expect(validateSuggestion({ ...REQ, name: 'x'.repeat(121) })).toMatchObject({ ok: false, field: 'name' })
    expect(validateSuggestion({ ...REQ, name: 'x'.repeat(120) })).toMatchObject({ ok: true })
    expect(validateSuggestion({ ...REQ, covers: '' })).toMatchObject({ ok: false, field: 'covers' })
    expect(validateSuggestion({ ...REQ, covers: 'x'.repeat(201) })).toMatchObject({ ok: false, field: 'covers' })
    const t = validateSuggestion({ ...REQ, name: '  Trail  ' })
    expect(t.ok && t.request.name).toBe('Trail')
  })

  it('CU-SUGGEST-03 the web address is optional, http or https, 300 characters at most, with no user name and password [REQ-11]', () => {
    for (const url of ['https://example.org/a', 'http://example.org']) expect(validateSuggestion({ ...REQ, url })).toMatchObject({ ok: true })
    for (const url of ['ftp://example.org', 'example.org', 'https://user:pw@example.org/', 'https://', 'javascript:alert(1)', 'https://example.org/' + 'a'.repeat(300)]) {
      expect(validateSuggestion({ ...REQ, url })).toMatchObject({ ok: false, field: 'url' })
    }
    const blank = validateSuggestion({ ...REQ, url: '  ' })
    expect(blank.ok && blank.request.url).toBeUndefined()
  })

  it('CU-SUGGEST-04 size is 60 characters at most, why 500, the codes are the listed ones [REQ-11]', () => {
    expect(validateSuggestion({ ...REQ, size: 'x'.repeat(61) })).toMatchObject({ ok: false, field: 'size' })
    expect(validateSuggestion({ ...REQ, why: 'x'.repeat(501) })).toMatchObject({ ok: false, field: 'why' })
    expect(validateSuggestion({ ...REQ, why: 'x'.repeat(500) })).toMatchObject({ ok: true })
    expect(validateSuggestion({ ...REQ, format: 'pdf' as never })).toMatchObject({ ok: false, field: 'format' })
    expect(validateSuggestion({ ...REQ, licence: 'mit' as never })).toMatchObject({ ok: false, field: 'licence' })
    expect(validateSuggestion({ ...REQ, format: 'web_page', licence: 'public_domain' })).toMatchObject({ ok: true })
  })

  it('CU-SUGGEST-05 the id must be a version 7 id and the flags booleans [REQ-11]', () => {
    expect(validateSuggestion({ ...REQ, id: 'nope' })).toMatchObject({ ok: false, field: 'id' })
    expect(validateSuggestion({ ...REQ, iRunIt: 'yes' as never })).toMatchObject({ ok: false, field: 'iRunIt' })
  })

  it('CU-SUGGEST-06 text with a control character is refused [REQ-11]', () => {
    expect(validateSuggestion({ ...REQ, name: 'a\u0000b' })).toMatchObject({ ok: false, field: 'name', reason: 'control_char' })
  })
})

describe('buildSuggestion: the form as the request', () => {
  const form = (over: Partial<SuggestionForm> = {}): SuggestionForm => ({
    name: ' Trail ', url: '', covers: 'Devon', layer: '', size: '', format: 'unknown', licence: 'unknown', why: '', iRunIt: false, contactOk: false, ...over,
  })

  it('CU-SUGGEST-10 blank optional boxes are left out, "Not sure" for a layer is left out, and flags are sent as they are [REQ-11]', () => {
    expect(buildSuggestion(form(), ID)).toEqual({ id: ID, name: 'Trail', covers: 'Devon', format: 'unknown', licence: 'unknown', iRunIt: false, contactOk: false })
  })

  it('CU-SUGGEST-11 a chosen layer, "a new kind of place", and the other fields go through [REQ-11]', () => {
    expect(buildSuggestion(form({ layer: 'artwork', url: 'https://example.org/x', size: 'about 300', why: 'Dated photos', format: 'csv', licence: 'ogl', iRunIt: true, contactOk: true }), ID)).toEqual({
      id: ID, name: 'Trail', covers: 'Devon', layer: 'artwork', url: 'https://example.org/x', size: 'about 300', why: 'Dated photos', format: 'csv', licence: 'ogl', iRunIt: true, contactOk: true,
    })
    expect(buildSuggestion(form({ layer: 'new' }), ID).layer).toBe('new')
  })
})

describe('SuggestionOutbox: rows of the outbox table, the same rules as reports', () => {
  it('CU-SUGGEST-20 enqueue stores a queued row of kind suggestion with the request as its body [REQ-11]', async () => {
    const h = make()
    expect(await h.outbox.enqueue(REQ)).toEqual({ ok: true })
    const row = [...h.store.rows.values()][0] as OutboxRow
    expect(row).toMatchObject({ clientId: ID, kind: 'suggestion', state: 'queued', attempts: 0, createdAt: NOW })
    expect(JSON.parse(row.body)).toEqual(REQ)
  })

  it('CU-SUGGEST-21 a suggestion the server would refuse is not stored [REQ-11]', async () => {
    const h = make()
    expect(await h.outbox.enqueue({ ...REQ, name: '' })).toMatchObject({ ok: false, field: 'name' })
    expect(h.store.rows.size).toBe(0)
  })

  it('CU-SUGGEST-22 sendDue sends each queued row once and marks it sent [REQ-11]', async () => {
    const h = make()
    await h.outbox.enqueue(REQ)
    expect(await h.outbox.sendDue()).toEqual({ sent: 1, failed: 0 })
    expect(h.calls).toEqual([REQ])
    expect(h.store.rows.get(ID)?.state).toBe('sent')
    expect(await h.outbox.sendDue()).toEqual({ sent: 0, failed: 0 })
    expect(h.calls).toHaveLength(1)
  })

  it('CU-SUGGEST-23 a lost answer is sent again with the same id and the server counts it once [REQ-11]', async () => {
    const h = make()
    await h.outbox.enqueue(REQ)
    h.state.loseAnswer = true
    await expect(h.outbox.sendDue()).rejects.toBeInstanceOf(ServerError)
    expect(h.store.rows.get(ID)?.state).toBe('queued')
    expect(h.store.rows.get(ID)?.attempts).toBe(1)
    await h.outbox.sendDue()
    expect(h.store.rows.get(ID)?.state).toBe('sent')
    expect(h.calls.map((c) => c.id)).toEqual([ID, ID])
    expect(h.state.stored.size).toBe(1)
  })

  it('CU-SUGGEST-24 a refusal for good (a 4xx that is not a rate limit) fails that row with the reason and carries on with the next [REQ-11]', async () => {
    const h = make()
    const second = { ...REQ, id: '0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e61', name: 'Second' }
    await h.outbox.enqueue(REQ)
    h.clock.advance(1000)
    await h.outbox.enqueue(second)
    h.state.fail = serverError(422, 'invalid')
    expect(await h.outbox.sendDue()).toEqual({ sent: 1, failed: 1 })
    expect(h.store.rows.get(ID)?.state).toBe('failed')
    expect(JSON.parse(h.store.rows.get(ID)?.lastError ?? '{}')).toMatchObject({ code: 'invalid', status: 422 })
    expect(h.store.rows.get(second.id)?.state).toBe('sent')
  })

  it('CU-SUGGEST-25 a rate limit or a server fault puts the row back in the queue and is thrown for the engine [REQ-11]', async () => {
    const h = make()
    await h.outbox.enqueue(REQ)
    h.state.fail = serverError(429, 'rate_limited')
    await expect(h.outbox.sendDue()).rejects.toMatchObject({ code: 'rate_limited' })
    expect(h.store.rows.get(ID)).toMatchObject({ state: 'queued', attempts: 1 })
    h.state.fail = serverError(503, 'busy')
    await expect(h.outbox.sendDue()).rejects.toBeInstanceOf(ServerError)
    expect(h.store.rows.get(ID)?.state).toBe('queued')
  })

  it('CU-SUGGEST-26 sent oldest first, one at a time [REQ-11]', async () => {
    const h = make()
    const b = { ...REQ, id: '0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e62', name: 'B' }
    await h.outbox.enqueue(b)
    h.clock.advance(5)
    await h.outbox.enqueue(REQ)
    await h.outbox.sendDue()
    expect(h.calls.map((c) => c.name)).toEqual(['B', REQ.name])
  })

  it('CU-SUGGEST-27 rows of other kinds in the outbox table are left alone [REQ-11]', async () => {
    const h = make()
    const other: NewOutboxRow = { clientId: 'x', kind: 'something_later', state: 'queued', createdAt: NOW - 10, body: '{}' }
    await h.store.insertOutbox(other)
    await h.outbox.enqueue(REQ)
    await h.outbox.sendDue()
    expect(h.calls).toHaveLength(1)
    expect(h.store.rows.get('x')?.state).toBe('queued')
  })

  it('CU-SUGGEST-28 the same id queued twice sends once: a second tap does nothing [REQ-11]', async () => {
    const h = make()
    await h.outbox.enqueue(REQ)
    expect(await h.outbox.enqueue(REQ)).toEqual({ ok: true })
    await h.outbox.sendDue()
    expect(h.calls).toHaveLength(1)
    await h.outbox.enqueue(REQ)
    await h.outbox.sendDue()
    expect(h.calls).toHaveLength(1)
  })

  it('CU-SUGGEST-29 pendingCount counts the queued suggestions [REQ-11]', async () => {
    const h = make()
    expect(await h.outbox.pendingCount()).toBe(0)
    await h.outbox.enqueue(REQ)
    expect(await h.outbox.pendingCount()).toBe(1)
    await h.outbox.sendDue()
    expect(await h.outbox.pendingCount()).toBe(0)
  })
})

describe('SuggestionOutbox.submit: the form\'s one tap', () => {
  it('CU-SUGGEST-30 stores and sends in one go and says sent [REQ-11]', async () => {
    const h = make()
    expect(await h.outbox.submit(REQ)).toEqual({ state: 'sent' })
    expect(h.calls).toHaveLength(1)
  })

  it('CU-SUGGEST-31 a form that is not valid says which field, and sends nothing [REQ-11]', async () => {
    const h = make()
    expect(await h.outbox.submit({ ...REQ, covers: '' })).toMatchObject({ state: 'invalid', field: 'covers' })
    expect(h.calls).toHaveLength(0)
  })

  it('CU-SUGGEST-32 a failure that may pass leaves it queued for the job and says queued [REQ-11]', async () => {
    const h = make()
    h.state.fail = serverError(503, 'busy')
    expect(await h.outbox.submit(REQ)).toEqual({ state: 'queued' })
    expect(h.store.rows.get(ID)?.state).toBe('queued')
    await h.outbox.sendDue()
    expect(h.store.rows.get(ID)?.state).toBe('sent')
  })

  it('CU-SUGGEST-33 a refusal for good is handed back for the screen to word, and the row is failed [REQ-11]', async () => {
    const h = make()
    h.state.fail = serverError(422, 'invalid')
    const r = await h.outbox.submit(REQ)
    expect(r).toMatchObject({ state: 'refused' })
    expect(r.state === 'refused' && r.error.code).toBe('invalid')
    expect(h.store.rows.get(ID)?.state).toBe('failed')
  })

  it('CU-SUGGEST-34 the same suggestion tapped twice is sent once [REQ-11]', async () => {
    const h = make()
    await h.outbox.submit(REQ)
    expect(await h.outbox.submit(REQ)).toEqual({ state: 'sent' })
    expect(h.calls).toHaveLength(1)
  })
})

describe('SuggestionJob', () => {
  it('CU-SUGGEST-40 it needs the network and a sign-in, and sends what is queued [REQ-11]', async () => {
    const h = make()
    const job = new SuggestionJob(h.outbox)
    expect(job).toMatchObject({ name: 'suggestions', needsNetwork: true, needsSignIn: true })
    expect(await job.hasWork()).toBe(false)
    await h.outbox.enqueue(REQ)
    expect(await job.hasWork()).toBe(true)
    await job.run({ reason: 'start', online: true })
    expect(h.store.rows.get(ID)?.state).toBe('sent')
  })
})
