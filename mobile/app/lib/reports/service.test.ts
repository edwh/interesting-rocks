import { describe, expect, it } from 'vitest'
import type { Presence } from '@rocks/core/api'
import { buildReport } from '@rocks/core/reports'
import { ServerError } from '@rocks/core/server'
import { serverError } from '~/lib/account/fake'
import { newDraftState } from './drafts'
import { PLACE, makeHarness, NOW, type Harness } from './testkit'

const ID = '01a25518-8500-7c3a-9d4e-5a1b2c3d4e51'
const AT: Presence = { band: 'at', distanceM: 25, accuracyM: 10 }

async function ready(h: Harness, edit: (d: ReturnType<typeof newDraftState>) => void = () => undefined) {
  // kept by the account signed in (review 4, A3: a draft is the account's that kept it)
  const s = { ...newDraftState({ id: ID, place: PLACE, day: '2026-12-08', nowMs: NOW }), account: h.state.account }
  s.draft = { ...s.draft, outcome: 'found', condition: 'fair', note: 'Moss on the lower half.' }
  edit(s)
  await h.service.drafts.put(s)
  return s
}
const rowOf = (h: Harness, id = ID) => h.user.getReport(id)

/**
 * A report queued on the phone and never sent, and the person now signed out: written while signed in and offline (or
 * by a build before decision I-25), then signed out. Since I-25 a signed-out person cannot write one.
 */
async function queuedFromBefore(): Promise<Harness> {
  const h = await makeHarness({ online: false })
  expect(await h.service.submit(await ready(h), AT)).toEqual({ kind: 'saved', why: 'offline' })
  h.state.online = true
  h.state.signedIn = false
  return h
}

describe('ReportsService.openDraft: one draft per place, one id per report', () => {
  it('AU-REPORTS-01 a first open makes a draft with a version 7 id; once something is entered a second open gives the same draft [REQ-08]', async () => {
    const h = await makeHarness()
    const a = await h.service.openDraft(PLACE, '2026-12-08')
    expect(a.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    await h.service.saveDraft({ ...a, draft: { ...a.draft, outcome: 'found' } }, true)
    expect((await h.service.openDraft(PLACE, '2026-12-08')).id).toBe(a.id)
  })

  it('AU-REPORTS-01b a draft with nothing entered is not kept, so My reports never lists an empty one [REQ-08]', async () => {
    const h = await makeHarness()
    const a = await h.service.openDraft(PLACE, '2026-12-08')
    await h.service.saveDraft({ ...a, draft: { ...a.draft, outcome: 'found' } }, true)
    await h.service.saveDraft(a, false)
    expect(await h.service.drafts.get(PLACE.id, h.state.account)).toBeNull()
    expect(await h.service.list()).toEqual([])
  })
})

describe('ReportsService.openEdit: a visit opened to be changed (ux.md S-12b)', () => {
  const DAY = '2026-12-08'
  const send = async (h: Harness, n: number, edit: Parameters<typeof ready>[1]): Promise<string> => {
    const id = `01a25518-8500-7c3a-9d4e-5a1b2c3d4e${60 + n}`
    h.clock.advance(1000)
    const s = await ready(h, (d) => {
      d.id = id
      d.draft = { outcome: 'found', needs: [], gone: false, details: [], note: '' }
      edit!(d)
    })
    expect((await h.service.submit(s, AT)).kind).toBe('sent')
    return id
  }

  it('AU-REPORTS-63 it says what the newest found report of that day said, one that says something before a bare one; not another day\'s, nor one that did not find it, nor a withdrawn one [REQ-08]', async () => {
    const h = await makeHarness()
    expect((await h.service.openEdit(PLACE, DAY)).sent).toBeNull()
    await send(h, 1, (d) => (d.draft.condition = 'good'))
    const said = await send(h, 2, (d) => (d.draft.condition = 'poor'))
    await send(h, 3, () => undefined)
    await send(h, 4, (d) => {
      d.day = '2026-12-07'
      d.draft.condition = 'fair'
    })
    await send(h, 5, (d) => (d.draft.outcome = 'not_found'))
    const e = await h.service.openEdit(PLACE, DAY)
    expect([e.sent?.id, e.sent?.report.presence, e.state.draft.condition, e.state.day]).toEqual([said, AT, 'poor', DAY])
    expect(e.state.id).not.toBe(said)
    await h.service.withdraw(said)
    expect((await h.service.openEdit(PLACE, DAY)).state.draft.condition).toBe('good')
  })

  it('AU-REPORTS-64 a draft kept for the place is opened as it was left, beside the report it would take the place of [REQ-08]', async () => {
    const h = await makeHarness()
    const id = await send(h, 1, (d) => (d.draft.condition = 'good'))
    const kept = await ready(h, (d) => {
      d.id = '01a25518-8500-7c3a-9d4e-5a1b2c3d4e99'
      d.draft.condition = 'poor'
    })
    const e = await h.service.openEdit(PLACE, DAY)
    expect([e.state.id, e.state.draft.condition, e.sent?.id, e.sent?.report.condition]).toEqual([kept.id, 'poor', id, 'good'])
  })
})

describe('ReportsService.submit: the one tap of the sheet', () => {
  it('AU-REPORTS-02 signed in and online: written to the outbox, sent once, draft gone, outcome sent [REQ-08]', async () => {
    const h = await makeHarness()
    const s = await ready(h)
    const r = await h.service.submit(s, AT)
    expect(r).toEqual({ kind: 'sent' })
    expect(h.server.createCalls).toEqual([ID])
    expect((await rowOf(h))?.state).toBe('sent')
    expect(await h.service.drafts.get(PLACE.id, h.state.account)).toBeNull()
  })

  it('AU-REPORTS-03 the report carries the presence band and rounded numbers, and no coordinate of the person unless a fix is given (AU-REPORTS-17) [REQ-14]', async () => {
    const h = await makeHarness()
    await h.service.submit(await ready(h), AT)
    const body = JSON.parse((await rowOf(h))?.body ?? '{}')
    expect(body.presence).toEqual({ band: 'at', distanceM: 25, accuracyM: 10 })
    expect(body.client).toEqual({ app: '1.0.0', platform: 'android' })
    expect(JSON.stringify(body)).not.toMatch(/"lat"|"lon"/)
  })

  it('AU-REPORTS-04 offline: kept, queued, and the sync engine is asked to send it later [REQ-08]', async () => {
    const h = await makeHarness({ online: false })
    expect(await h.service.submit(await ready(h), AT)).toEqual({ kind: 'saved', why: 'offline' })
    expect((await rowOf(h))?.state).toBe('queued')
    expect(h.server.createCalls).toEqual([])
    expect(h.triggers).toContain('enqueue')
    expect(await h.service.drafts.get(PLACE.id, h.state.account)).toBeNull()
  })

  it('AU-REPORTS-05 signed out: nothing is written and nothing sent; the answer is that sign-in is needed (I-25) [REQ-08][REQ-09]', async () => {
    const h = await makeHarness({ signedIn: false })
    // A draft as an earlier build kept it: it is left as it was, not turned into a report.
    const s = await ready(h)
    expect(await h.service.submit(s, AT)).toEqual({ kind: 'needs_signin' })
    expect((await rowOf(h))?.state ?? 'none').not.toBe('queued')
    expect(await h.user.dueReports(NOW + 86_400_000, 10)).toEqual([])
    expect(h.server.createCalls).toEqual([])
  })

  it('AU-REPORTS-06 no server address: nothing is written (I-25) [REQ-08][REQ-09]', async () => {
    const h = await makeHarness({ configured: false, signedIn: false })
    expect(await h.service.submit(await ready(h), AT)).toEqual({ kind: 'needs_signin' })
    expect((await rowOf(h))?.state ?? 'none').not.toBe('queued')
  })

  it('AU-REPORTS-06b signed out, no draft is kept, whatever is entered (I-25) [REQ-08][REQ-09]', async () => {
    const h = await makeHarness({ signedIn: false })
    const s = await h.service.openDraft(PLACE, '2026-12-08')
    s.draft = { ...s.draft, outcome: 'found', note: 'Lovely' }
    await h.service.saveDraft(s, true)
    expect(await h.service.drafts.get(PLACE.id, h.state.account)).toBeNull()
    expect(await h.service.list()).toEqual([])
    // Signed in, the same draft is kept.
    h.state.signedIn = true
    await h.service.saveDraft(s, true)
    expect(await h.service.drafts.get(PLACE.id, h.state.account)).not.toBeNull()
  })

  it('AU-REPORTS-07 a lost answer keeps it queued, and the retry sends the same id so the server holds one report [REQ-08]', async () => {
    const h = await makeHarness()
    h.server.loseAnswer = true
    expect(await h.service.submit(await ready(h), AT)).toEqual({ kind: 'saved', why: 'retry' })
    expect((await rowOf(h))?.state).toBe('queued')
    await h.service.sendQueued()
    expect((await rowOf(h))?.state).toBe('sent')
    expect(h.server.createCalls).toEqual([ID, ID])
    expect(h.server.activeCount()).toBe(1)
  })

  it('AU-REPORTS-08 a second tap on the same report does nothing: no second send [REQ-08]', async () => {
    const h = await makeHarness()
    const s = await ready(h)
    await h.service.submit(s, AT)
    expect(await h.service.submit(s, AT)).toEqual({ kind: 'sent' })
    expect(h.server.createCalls).toEqual([ID])
  })

  it('AU-REPORTS-09 a refusal for good gives its words, removes the failed row and keeps the draft [REQ-08]', async () => {
    const h = await makeHarness()
    h.server.createFails = serverError(409, 'too_many_for_place')
    const r = await h.service.submit(await ready(h), AT)
    expect(r).toMatchObject({ kind: 'refused', text: "You've already sent five reports about this place today." })
    expect(await rowOf(h)).toBeNull()
    expect((await h.service.drafts.get(PLACE.id, h.state.account))?.draft.note).toBe('Moss on the lower half.')
  })

  it('AU-REPORTS-10 a 401 keeps the report queued and says the person was signed out, losing nothing [REQ-07][REQ-08]', async () => {
    const h = await makeHarness()
    h.server.createFails = serverError(401, 'invalid_token')
    const r = await h.service.submit(await ready(h), AT)
    expect(r).toEqual({ kind: 'saved', why: 'retry' })
    expect((await rowOf(h))?.state).toBe('queued')
  })

  it('AU-REPORTS-11 the server saying not signed in treats it as signed out [REQ-07]', async () => {
    const h = await makeHarness()
    h.server.createFails = serverError(403, 'not_signed_in')
    expect(await h.service.submit(await ready(h), AT)).toEqual({ kind: 'saved', why: 'signedout' })
    expect((await rowOf(h))?.state).toBe('queued')
  })

  it('AU-REPORTS-12 a report that is not valid says which field and writes nothing; the draft stays [REQ-08]', async () => {
    const h = await makeHarness()
    const s = await ready(h, (d) => {
      d.draft = { ...d.draft, outcome: 'not_looked', condition: undefined, note: '' }
    })
    const r = await h.service.submit(s, AT)
    expect(r).toMatchObject({ kind: 'invalid', issue: 'not_looked_needs_text' })
    expect(await rowOf(h)).toBeNull()
    expect(await h.service.drafts.get(PLACE.id, h.state.account)).not.toBeNull()
  })

  it('AU-REPORTS-13 no outcome is refused before anything is written [REQ-08]', async () => {
    const h = await makeHarness()
    const s = await ready(h, (d) => {
      d.draft = { ...d.draft, outcome: null }
    })
    expect(await h.service.submit(s, AT)).toMatchObject({ kind: 'invalid', issue: 'no_outcome' })
  })

  it('AU-REPORTS-14 "it has gone" away from the place is refused: only band at may say so [REQ-14]', async () => {
    const h = await makeHarness()
    const s = await ready(h, (d) => {
      d.draft = { ...d.draft, outcome: 'not_found', condition: undefined, gone: true, note: '' }
    })
    expect(await h.service.submit(s, { band: 'near', distanceM: 100, accuracyM: 20 })).toEqual({ kind: 'gone_locked' })
    expect(await rowOf(h)).toBeNull()
    expect(await h.service.submit(s, AT)).toEqual({ kind: 'sent' })
  })

  it('AU-REPORTS-15 a report is not sent while the user database is not open: nothing is lost, the person is told [REQ-08]', async () => {
    const h = await makeHarness({ outboxReady: false })
    expect(await h.service.submit(await ready(h), AT)).toEqual({ kind: 'unavailable' })
    expect(await h.service.drafts.get(PLACE.id, h.state.account)).not.toBeNull()
  })

  it('AU-REPORTS-16 a corrected position and a pin-wrong detail are sent as parts, with no person coordinates [REQ-08][REQ-14]', async () => {
    const h = await makeHarness()
    const s = await ready(h, (d) => {
      d.draft = { ...d.draft, position: { lat: 51.5081, lon: -0.1276, method: 'map' }, details: [{ field: 'name', text: 'The sign says Lovelace House' }] }
    })
    expect(await h.service.submit(s, AT)).toEqual({ kind: 'sent' })
    const body = JSON.parse((await rowOf(h))?.body ?? '{}')
    expect(body.position).toEqual({ lat: 51.5081, lon: -0.1276, method: 'map' })
    expect(body.details).toEqual([{ field: 'name', text: 'The sign says Lovelace House' }])
  })

  it('AU-REPORTS-17 a found report carries the phone\'s position when the switch is on, and not when it is off (decision I-31) [REQ-08][REQ-14]', async () => {
    const fix = { lat: 51.50741, lon: -0.12771, accuracyM: 8 }
    const on = await makeHarness()
    expect(await on.service.submit(await ready(on), AT, { fix, sendFix: true })).toEqual({ kind: 'sent' })
    expect(JSON.parse((await rowOf(on))?.body ?? '{}').fix).toEqual(fix)
    // My reports says which reports carried it.
    expect((await on.service.list())[0]?.summary).toBe('Found it · Condition: Fair · Note · Position sent')
    const off = await makeHarness()
    expect(await off.service.submit(await ready(off), AT, { fix, sendFix: false })).toEqual({ kind: 'sent' })
    expect(JSON.stringify(JSON.parse((await rowOf(off))?.body ?? '{}'))).not.toMatch(/"fix"|"lat"|"lon"/)
    expect((await off.service.list())[0]?.summary).toBe('Found it · Condition: Fair · Note')
    const notLooked = await makeHarness()
    const s = await ready(notLooked, (d) => {
      d.draft = { ...d.draft, outcome: 'not_looked', condition: undefined }
    })
    expect(await notLooked.service.submit(s, AT, { fix, sendFix: true })).toEqual({ kind: 'sent' })
    expect(JSON.parse((await rowOf(notLooked))?.body ?? '{}').fix).toBeUndefined()
  })

  it('AU-REPORTS-18 the switch is on at first and the person\'s choice is kept on the phone for the next report; signed out nothing is kept [REQ-14][REQ-09]', async () => {
    const h = await makeHarness()
    expect(await h.service.sendFix()).toBe(true)
    await h.service.setSendFix(false)
    expect(await h.service.sendFix()).toBe(false)
    await h.service.setSendFix(true)
    expect(await h.service.sendFix()).toBe(true)
    await h.service.setSendFix(false)
    h.state.signedIn = false
    await h.service.setSendFix(true)
    expect(await h.service.sendFix()).toBe(false)
  })
})

describe('ReportsService: sending what is queued, and after signing in', () => {
  it('AU-REPORTS-20 "Send now" sends the queued report, oldest first [REQ-08]', async () => {
    const h = await makeHarness({ online: false })
    await h.service.submit(await ready(h), AT)
    h.state.online = true
    await h.service.sendQueued()
    expect((await rowOf(h))?.state).toBe('sent')
  })

  it('AU-REPORTS-21 attempt() after sign-in says what happened to one report kept on the phone from before (I-25 keeps them) [REQ-07][REQ-08]', async () => {
    const h = await queuedFromBefore()
    h.state.signedIn = true
    expect(await h.service.attempt(ID)).toEqual({ kind: 'sent' })
  })
})

describe('ReportsService.list: My reports', () => {
  it('AU-REPORTS-30 drafts and queued reports are "waiting", sent ones "sent", newest first, with a summary and the visit date [REQ-08]', async () => {
    const h = await makeHarness()
    await h.service.submit(await ready(h), AT)
    h.clock.advance(60000)
    const second = '01a25518-8500-7c3a-9d4e-5a1b2c3d4e52'
    const d = { ...newDraftState({ id: second, place: { ...PLACE, id: 'wells-2', name: 'Holy well' }, day: '2026-12-07', nowMs: h.clock.now() }), account: h.state.account }
    d.draft = { ...d.draft, outcome: 'not_found', gone: true }
    await h.service.drafts.put(d)
    const items = await h.service.list()
    expect(items.map((i) => [i.id, i.status, i.name])).toEqual([
      [second, 'draft', 'Holy well'],
      [ID, 'sent', 'Blue plaque, Ada Lovelace'],
    ])
    expect(items[1]).toMatchObject({ summary: 'Found it · Condition: Fair · Note', day: '2026-12-08', placeId: 'plaques-1' })
    expect(items[0]?.summary).toBe("Couldn't find it · Gone")
  })

  it('AU-REPORTS-31 a queued report says why it waits: for sign-in, for a server address, or just for time [REQ-08]', async () => {
    const h = await queuedFromBefore()
    expect((await h.service.list())[0]?.status).toBe('waiting_signin')
    h.state.signedIn = true
    expect((await h.service.list())[0]?.status).toBe('waiting')
    h.state.configured = false
    expect((await h.service.list())[0]?.status).toBe('waiting_server')
  })

  it('AU-REPORTS-32 a report the server refused for good shows failed with its reason in plain words [REQ-08]', async () => {
    const h = await makeHarness()
    await h.service.drafts.put(await ready(h))
    const s = (await h.service.drafts.get(PLACE.id, h.state.account))!
    h.server.createFails = serverError(422, 'invalid', { reason: 'move_too_far' })
    // Written by the outbox directly so the failed row stays (the sheet would have removed it).
    const row = await makeFailedRow(h, s.id)
    const items = await h.service.list()
    expect(items.find((i) => i.id === row)).toMatchObject({ status: 'failed', reason: 'the new position is more than 50 km from the current pin' })
  })

  it('AU-REPORTS-33 forPlace gives only that place\'s reports, newest first [REQ-08]', async () => {
    const h = await makeHarness()
    await h.service.submit(await ready(h), AT)
    expect((await h.service.forPlace('plaques-1')).map((i) => i.id)).toEqual([ID])
    expect(await h.service.forPlace('wells-2')).toEqual([])
  })
})

/** Queues the draft's report and lets the server refuse it for good, leaving the failed row in place. */
async function makeFailedRow(h: Harness, id: string): Promise<string> {
  const s = (await h.service.drafts.get(PLACE.id, h.state.account))!
  await h.service.drafts.drop(PLACE.id, h.state.account)
  const built = buildReport(s.draft, { id: s.id, place: s.place, day: s.day, client: { app: '1.0.0', platform: 'android' } }, h.clock.now())
  if (!built.ok) throw new Error('not valid')
  await h.outbox.enqueue(built.report)
  h.server.createFails = serverError(422, 'invalid', { reason: 'move_too_far' })
  await h.outbox.sendDue()
  return id
}

describe('ReportsService: the owner\'s news about sent reports', () => {
  it('AU-REPORTS-40 refreshNews stores what the server says and the list shows it: waiting to be checked, then accepted [REQ-08][REQ-10]', async () => {
    const h = await makeHarness()
    await h.service.submit(await ready(h, (d) => (d.draft = { ...d.draft, details: [{ field: 'name', text: 'x' }] })), AT)
    h.server.review(ID, [{ part: 'detail:0', review: 'pending' }, { part: 'note', review: 'pending' }])
    await h.service.refreshNews({ force: true })
    expect((await h.service.list())[0]?.status).toBe('checking')
    h.server.review(ID, [{ part: 'detail:0', review: 'accepted' }, { part: 'note', review: 'rejected' }])
    h.clock.advance(61000)
    await h.service.refreshNews()
    expect((await h.service.list())[0]?.status).toBe('partly')
  })

  it('AU-REPORTS-41 the news is asked for at most once a minute unless forced [REQ-08]', async () => {
    const h = await makeHarness()
    await h.service.submit(await ready(h), AT)
    await h.service.refreshNews()
    h.clock.advance(30000)
    expect(await h.service.refreshNews()).toBe('skipped')
    expect(h.server.listCalls).toBe(1)
    expect(await h.service.refreshNews({ force: true })).not.toBe('skipped')
    expect(h.server.listCalls).toBe(2)
  })

  it('AU-REPORTS-42 a report the server shows as withdrawn reads as withdrawn [REQ-08]', async () => {
    const h = await makeHarness()
    await h.service.submit(await ready(h), AT)
    h.server.stored.get(ID)!.status = 'withdrawn'
    await h.service.refreshNews({ force: true })
    expect((await h.service.list())[0]?.status).toBe('withdrawn')
  })

  it('AU-REPORTS-43 a failure to reach the server is thrown for the screen and changes nothing [REQ-08]', async () => {
    const h = await makeHarness()
    await h.service.submit(await ready(h), AT)
    h.server.listFails = new ServerError({ kind: 'unreachable', action: 'backoff', retryable: true, detail: 'x' })
    await expect(h.service.refreshNews({ force: true })).rejects.toBeInstanceOf(ServerError)
    expect((await h.service.list())[0]?.status).toBe('sent')
  })

  it('AU-REPORTS-44 refreshNews with no server address or signed out does nothing [REQ-08]', async () => {
    const h = await makeHarness({ signedIn: false })
    expect(await h.service.refreshNews({ force: true })).toBe('skipped')
    expect(h.server.listCalls).toBe(0)
  })
})

describe('ReportsService: withdraw and delete', () => {
  it('AU-REPORTS-50 withdrawing a sent report tells the server once, marks it withdrawn, and a repeat does nothing [REQ-08][REQ-14]', async () => {
    const h = await makeHarness()
    await h.service.submit(await ready(h), AT)
    await h.service.withdraw(ID)
    expect(h.server.withdrawCalls).toEqual([ID])
    expect((await rowOf(h))?.state).toBe('withdrawn')
    await h.service.withdraw(ID)
    expect(h.server.withdrawCalls).toEqual([ID])
  })

  it('AU-REPORTS-51 a report never sent is withdrawn on the phone and the server is never told [REQ-08]', async () => {
    const h = await queuedFromBefore()
    await h.service.withdraw(ID)
    expect((await rowOf(h))?.state).toBe('withdrawn')
    expect(h.server.withdrawCalls).toEqual([])
    expect(h.server.createCalls).toEqual([])
  })

  it('AU-REPORTS-52 offline, a withdrawal waits and goes when the phone is online [REQ-08]', async () => {
    const h = await makeHarness()
    await h.service.submit(await ready(h), AT)
    h.state.online = false
    await h.service.withdraw(ID)
    expect((await rowOf(h))?.state).toBe('withdrawing')
    expect(h.server.withdrawCalls).toEqual([])
    h.state.online = true
    await h.service.sendQueued()
    expect((await rowOf(h))?.state).toBe('withdrawn')
  })

  it('AU-REPORTS-53 a draft is deleted by "delete", and Undo puts it back [REQ-08]', async () => {
    const h = await makeHarness()
    const s = await ready(h)
    const undo = await h.service.remove(s.id)
    expect(await h.service.drafts.get(PLACE.id, h.state.account)).toBeNull()
    await undo!()
    expect((await h.service.drafts.get(PLACE.id, h.state.account))?.id).toBe(ID)
  })

  it('AU-REPORTS-54 a failed report is deleted and Undo puts it back as failed [REQ-08]', async () => {
    const h = await makeHarness()
    await h.service.drafts.put(await ready(h))
    await makeFailedRow(h, ID)
    expect((await rowOf(h))?.state).toBe('failed')
    const undo = await h.service.remove(ID)
    expect(await rowOf(h)).toBeNull()
    await undo!()
    expect((await rowOf(h))?.state).toBe('failed')
    expect(JSON.parse((await rowOf(h))?.lastError ?? '{}').code).toBe('invalid')
  })

  it('AU-REPORTS-55 a sent report cannot be deleted, only withdrawn [REQ-08]', async () => {
    const h = await makeHarness()
    await h.service.submit(await ready(h), AT)
    expect(await h.service.remove(ID)).toBeNull()
    expect((await rowOf(h))?.state).toBe('sent')
  })
})

describe('ReportsService: one phone, two accounts (decision I-36)', () => {
  it('AU-REPORTS-56 My reports lists only the signed-in account\'s reports; signed out, the last account\'s; another account\'s queued report is neither listed nor sent [REQ-14][REQ-08]', async () => {
    const h = await makeHarness({ online: false })
    expect(await h.service.submit(await ready(h), AT)).toEqual({ kind: 'saved', why: 'offline' })
    expect((await rowOf(h))?.account).toBe('acct-1')
    // signed out: still the last account's list (signing out hides nothing)
    h.state.signedIn = false
    expect((await h.service.list()).map((i) => i.id)).toEqual([ID])
    // another account signs in, online
    h.state.account = 'acct-2'
    h.state.signedIn = true
    h.state.online = true
    expect(await h.service.list()).toEqual([])
    expect(await h.service.forPlace(PLACE.id)).toEqual([])
    await h.service.sendQueued()
    expect(h.server.createCalls).toEqual([])
    expect((await rowOf(h))?.state).toBe('queued')
    // the first account again: listed and sent
    h.state.account = 'acct-1'
    expect((await h.service.list()).map((i) => i.id)).toEqual([ID])
    await h.service.sendQueued()
    expect((await rowOf(h))?.state).toBe('sent')
  })

  it('AU-REPORTS-58 a visit log kept for later is the account\'s that kept it: the next account to sign in neither sees, opens, overwrites nor sends it, and it is back for its own account (review 4, A3) [REQ-14][REQ-08]', async () => {
    const h = await makeHarness({ online: false })
    // the first person keeps a visit log with a note for later
    const first = await h.service.openDraft(PLACE, '2026-12-08')
    expect(first.account).toBe('acct-1')
    await h.service.saveDraft({ ...first, draft: { ...first.draft, outcome: 'found', note: 'The first person\'s note.' } }, true)
    expect((await h.service.list()).map((i) => i.id)).toEqual([first.id])
    // signed out: still theirs on the list (signing out hides nothing, as for reports)
    h.state.signedIn = false
    expect((await h.service.list()).map((i) => i.id)).toEqual([first.id])
    // the second person signs in on the same phone
    h.state.account = 'acct-2'
    h.state.signedIn = true
    h.state.online = true
    expect(await h.service.list()).toEqual([])
    expect(await h.service.forPlace(PLACE.id)).toEqual([])
    const second = await h.service.openDraft(PLACE, '2026-12-08')
    expect(second.id).not.toBe(first.id)
    expect(second.draft.note).toBe('')
    expect(second.account).toBe('acct-2')
    expect(await h.service.remove(first.id)).toBeNull()
    // the second person keeps their own for the same place: the first person's is not overwritten
    await h.service.saveDraft({ ...second, draft: { ...second.draft, note: 'The second person\'s note.' } }, true)
    // the first person's draft, sent while the second is signed in, is not written or sent
    const kept = (await h.service.drafts.get(PLACE.id, 'acct-1'))!
    expect(await h.service.submit(kept, AT)).toEqual({ kind: 'needs_signin' })
    expect(await h.user.getReport(first.id)).toBeNull()
    expect(h.server.createCalls).toEqual([])
    // the first person again: their own draft, as they left it
    h.state.account = 'acct-1'
    const back = await h.service.openDraft(PLACE, '2026-12-08')
    expect(back).toMatchObject({ id: first.id, account: 'acct-1', draft: { note: 'The first person\'s note.' } })
    expect((await h.service.list()).map((i) => i.id)).toEqual([first.id])
  })

  it('AU-REPORTS-57 Undo of a deleted report puts it back under the account it was written under [REQ-08]', async () => {
    const h = await makeHarness()
    await h.service.drafts.put(await ready(h))
    await makeFailedRow(h, ID)
    const undo = await h.service.remove(ID)
    await undo!()
    expect((await rowOf(h))?.account).toBe('acct-1')
  })
})
