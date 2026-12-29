// The place outbox (new-places.md sections 3.1 to 3.4): a state machine over the user database's my_places rows. A place
// the person adds is written at once under the account signed in now (I-36), drawn and listed offline, and sent by the
// `places` job, one at a time, oldest first, only under that account, with its client id as the idempotency key (E39), so a
// repeat after a lost answer is answered 200 and never makes a second place. Removals go by E41. The refresh from E40 brings
// the person's proposals from their other phones and the server's decisions back. `syncOnMap` works out from the active
// places database which proposals the public data now holds (on_map), so their square pins are never drawn beside the
// public ones, and carries out "mark it visited" once a place has arrived. With the server's feature flag off nothing is
// sent or asked. Row states: queued, sending, sent, failed, removing. Nothing here logs a position, a note or a token.

import type { MyPlaceItem, MyPlaceListResponse, PlaceItemPos, ProposePlaceResponse } from '../api/types'
import type { Clock } from '../ports/clock'
import type { AppLog } from '../ports/log'
import type { MyPlaceRow, PlaceSnap, PlacesStore, UserStore } from '../ports/storage'
import { reportIdTime } from '../reports/id'
import type { StoredError } from '../reports/outbox'
import type { ServerApi } from '../server/api'
import { badResponse, classifyTransport, ServerError } from '../server/error'
import { featureKnownOn } from '../server/featureOn'
import { nearbyPlaces, type NearbyPlace } from './nearby'
import { buildProposal, proposalPlaceId, proposalText, type ProposalInput } from './record'

export type PlaceStore = Pick<
  UserStore,
  'insertMyPlace' | 'getMyPlace' | 'listMyPlaces' | 'nextMyPlaceToSend' | 'updateMyPlace' | 'deleteMyPlace' | 'getSync' | 'setSync' | 'setVisited' | 'visitedIds'
>

/** Own proposals are read again from the server (E40) at most this often (new-places.md 3.2). */
export const PLACE_NEWS_MIN_GAP_MS = 10 * 60000
/** 20 proposals already waiting to be checked: the rest wait this long before the next try. */
export const PLACE_PENDING_WAIT_MS = 6 * 3600000
/** A Retry-After longer than the engine's longest back-off is kept here, so the next tries are not refused for nothing. */
export const PLACE_NOT_BEFORE_KEY = 'places.notBefore'
/** The visited mark written when a proposal arrives in the public data carries this source, as any mark made on the phone. */
export const PLACE_VISITED_SOURCE = 'local'
const ENGINE_LONGEST_WAIT_MS = 900000
const E40_PAGE = 100
/** The server holds at most 500 per account: 5 pages; more than 10 is a listing that is not to be trusted to be complete. */
const E40_PAGES = 10
const LIST_MAX = 500
/** The states a person sees; a row being removed has left their map and lists already. */
const VISIBLE = ['queued', 'sending', 'sent', 'failed'] as const

export interface PlaceOutboxDeps {
  store: PlaceStore
  api: Pick<ServerApi, 'places'>
  clock: Clock
  log: Pick<AppLog, 'debug' | 'info' | 'warn' | 'error'>
  /** The syncId of the account signed in now, or null. */
  account: () => string | null
  /** The server's `features.places` as last read (E03). False, or not yet known: nothing is sent or asked. */
  enabled: () => boolean
  /** E39 answered 404: the server has places switched off. */
  onDisabled?: () => void
  /**
   * Reads E03 again and says whether `features.places` is on now. A removal answered 404 counts as done only when this says
   * yes (decision I-79): with the feature off the route is missing and also answers 404. Without it, such a removal is kept.
   */
  confirmEnabled?: () => Promise<boolean>
  /** Ask the engine for a run (a place was queued or removed, news was asked for, a mark was written). */
  trigger?: () => void
  /** Milliseconds to add to the phone clock to get server time (D-API-26), for the validation of ids and days. */
  clockCorrectionMs?: () => number
  /** A visited mark was written for a place that arrived (the marks store reads them again). */
  onMarksWritten?: () => void | Promise<void>
  /**
   * The active places database, or null while none is open. After each read of E40 the rows are matched with it (syncOnMap),
   * so a proposal first learnt of from the server that the data already holds is never drawn beside its public pin.
   */
  places?: () => Pick<PlacesStore, 'numbersForIds' | 'byId' | 'info'> | null
}

export interface PlaceRun {
  sent: number
  failed: number
  removed: number
  refreshed: boolean
}

export type PlaceSaveResult = { ok: true; clientId: string; placeId: string } | { ok: false; status: number; field: string; reason: string }

/** What the form hands over: the record's input and the tick "Mark it visited when it is on the map". */
export interface PlaceAddInput extends ProposalInput {
  alsoVisited: boolean
}

export class PlaceOutbox {
  private readonly d: PlaceOutboxDeps
  /** At start the refresh is due (new-places.md 3.2: "at start"). */
  private newsAsked = true
  private lastNewsAt: number | null = null
  private listeners: (() => void)[] = []

  constructor(deps: PlaceOutboxDeps) {
    this.d = deps
  }

  /** The server has places switched on, as far as this phone knows. */
  isEnabled(): boolean {
    return this.d.enabled()
  }

  // ---- the person's actions ----

  /**
   * Saves a proposal (Send on the form): builds and checks the record as the server will, and writes the row `queued` under
   * the account signed in now; the job sends it. The same id with the same record again is a no-op.
   */
  async add(input: PlaceAddInput): Promise<PlaceSaveResult> {
    const acct = this.d.account()
    if (acct === null) return { ok: false, status: 403, field: '', reason: 'not_signed_in' }
    const built = buildProposal(input, { nowMs: this.serverNow() })
    if (!built.ok) return { ok: false, status: built.status, field: built.field, reason: built.error === 'agreement_outdated' ? 'agreement_outdated' : built.reason }
    const rec = built.record
    const body = proposalText(rec)
    const placeId = proposalPlaceId(rec.id)
    const existing = await this.d.store.getMyPlace(rec.id)
    if (existing) return existing.body === body ? { ok: true, clientId: rec.id, placeId } : { ok: false, status: 409, field: 'id', reason: 'id_in_use' }
    await this.d.store.insertMyPlace({
      clientId: rec.id,
      account: acct,
      state: 'queued',
      body,
      name: rec.name,
      layer: rec.layer ?? null,
      lat5: Math.round(rec.pos.lat * 1e5),
      lon5: Math.round(rec.pos.lon * 1e5),
      markVisited: input.alsoVisited ? rec.day : null,
      createdAt: this.d.clock.now(),
    })
    this.changed()
    this.d.trigger?.()
    return { ok: true, clientId: rec.id, placeId }
  }

  /**
   * "Remove this place" (new-places.md 2.8): one never sent goes from the phone at once ('deleted'); one the server may hold
   * (sent in any state, being sent, or tried before and possibly stored with its answer lost) is marked `removing` and the
   * removal (E41) is sent by the next run ('queued'). Either way it leaves the person's map and lists at once. Only the
   * signed-in account's own rows; null for any other or an unknown id.
   */
  async remove(clientId: string): Promise<'deleted' | 'queued' | null> {
    // The delete holds only while the row is as read: one the job has just marked as being sent is read again and removed as
    // one the server may hold (review 4, A4).
    for (let tries = 0; tries < 3; tries++) {
      const row = await this.d.store.getMyPlace(clientId)
      const acct = this.d.account()
      if (!row || acct === null || row.account !== acct) return null
      let done: 'deleted' | 'queued'
      if (row.state === 'failed' || (row.state === 'queued' && row.attempts === 0)) {
        if (!(await this.d.store.deleteMyPlace(clientId, { state: row.state, attempts: row.attempts }))) continue
        done = 'deleted'
      } else if (row.state === 'queued' || row.state === 'sending' || row.state === 'sent') {
        await this.d.store.updateMyPlace(clientId, { state: 'removing', markVisited: null }, this.d.clock.now())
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
   * The person's own places, newest first, in every state they can see: the signed-in account's, or signed out the last
   * account's (new-places.md 3.1). Rows whose place is in the public data (onMap 1) are included: the screens draw them
   * as public places and list them in "Added by you".
   */
  async mine(): Promise<MyPlaceRow[]> {
    return this.d.store.listMyPlaces({ account: this.d.account() ?? null, states: VISIBLE, limit: LIST_MAX })
  }

  /** One of the person's own places in a state they can see; null otherwise (another account's, being removed, gone). */
  async one(clientId: string): Promise<MyPlaceRow | null> {
    const row = await this.d.store.getMyPlace(clientId)
    if (row === null || !(VISIBLE as readonly string[]).includes(row.state)) return null
    const acct = this.d.account()
    if (acct !== null) return row.account === acct ? row : null
    const shown = await this.mine()
    return shown.some((r) => r.clientId === clientId) ? row : null
  }

  /** The form's "Already on the map nearby": the public places and the person's own within 150 m (CU-PLACE-03). */
  async nearby(places: Pick<PlacesStore, 'within' | 'info'>, at: { lat5: number; lon5: number }): Promise<NearbyPlace[]> {
    return nearbyPlaces(places, at, await this.mine())
  }

  /**
   * Your places or a proposal's card was opened, or the person signed in: read E40 on the next run (at most once in ten
   * minutes; `fresh` lifts that, for a sign-in, when the last read was another account's).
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

  /** The account was deleted: its proposals were deleted or released on the server (I-45), and its rows go from this phone. */
  async forgetAccount(account: string): Promise<number> {
    let n = 0
    for (;;) {
      const rows = await this.d.store.listMyPlaces({ account, limit: LIST_MAX })
      if (rows.length === 0) break
      for (const r of rows) {
        await this.d.store.deleteMyPlace(r.clientId)
        n++
      }
    }
    this.changed()
    return n
  }

  // ---- the public data (new-places.md 3.4) ----

  /**
   * Works out `on_map` from the active places database: 1 while it holds 'ir-' and the client id, else 0. Run at start and by
   * the data service after it swaps in new places and before the stores read them, so the square pin of a place never shows
   * beside its public pin. Then carries out "mark it visited" for the places that have arrived, for the account signed in
   * now (a row of another account waits for it). The phone trusts the data over E40. Returns how many rows changed.
   */
  async syncOnMap(places: Pick<PlacesStore, 'numbersForIds' | 'byId' | 'info'>): Promise<number> {
    const acct = this.d.account()
    const seen = new Map<string, MyPlaceRow>()
    // the signed-in (or last) account's first, so a phone holding many accounts' rows never leaves its own out
    for (const r of await this.d.store.listMyPlaces({ account: acct ?? null, limit: LIST_MAX })) seen.set(r.clientId, r)
    for (const r of await this.d.store.listMyPlaces({ limit: LIST_MAX })) if (!seen.has(r.clientId)) seen.set(r.clientId, r)
    const rows = [...seen.values()]
    if (rows.length === 0) return 0
    const inData = await places.numbersForIds(rows.map((r) => proposalPlaceId(r.clientId)))
    const now = this.d.clock.now()
    let changed = 0
    for (const r of rows) {
      const want: 0 | 1 = inData.has(proposalPlaceId(r.clientId)) ? 1 : 0
      if (r.onMap === want) continue
      await this.d.store.updateMyPlace(r.clientId, { onMap: want }, now)
      r.onMap = want
      changed++
    }
    const marked = await this.markArrived(rows, places, acct)
    if (changed > 0 || marked > 0) this.changed()
    return changed
  }

  /** "Mark it visited" (new-places.md 2.5 and 3.4): written once, on the day seen, for a place now in the data. */
  private async markArrived(rows: readonly MyPlaceRow[], places: Pick<PlacesStore, 'byId' | 'info'>, acct: string | null): Promise<number> {
    if (acct === null) return 0
    const due = rows.filter((r) => r.onMap === 1 && r.markVisited !== null && r.account === acct && r.state !== 'removing')
    if (due.length === 0) return 0
    const visited = await this.d.store.visitedIds()
    const keys = new Map(places.info.layers.map((l) => [l.idx, l.key]))
    let wrote = 0
    for (const r of due) {
      const id = proposalPlaceId(r.clientId)
      const now = this.d.clock.now()
      try {
        if (!visited.has(id)) {
          const p = await places.byId(id)
          const layer = p === null ? undefined : keys.get(p.layer)
          if (p === null || layer === undefined) continue
          const snap: PlaceSnap = { placeId: id, name: p.name, layer, lat5: p.lat5, lon5: p.lon5 }
          await this.d.store.setVisited(snap, r.markVisited as string, PLACE_VISITED_SOURCE, now, acct)
          wrote++
        }
        await this.d.store.updateMyPlace(r.clientId, { markVisited: null }, now)
      } catch (e) {
        this.d.log.warn('places', 'a place that arrived could not be marked visited', { error: e instanceof Error ? e.name : 'error' })
      }
    }
    if (wrote > 0) {
      this.d.log.info('places', `${wrote} added places were marked visited on arrival`)
      try {
        await this.d.onMarksWritten?.()
      } catch (e) {
        this.d.log.warn('places', 'the marks could not be read again', { error: e instanceof Error ? e.name : 'error' })
      }
      this.d.trigger?.()
    }
    return wrote
  }

  // ---- sending ----

  /** Proposals, removals and news a run could do: for the engine's tick. */
  async hasWork(): Promise<boolean> {
    const acct = this.d.account()
    if (acct === null || !this.d.enabled()) return false
    if (this.newsAsked && (this.lastNewsAt === null || this.d.clock.now() - this.lastNewsAt >= PLACE_NEWS_MIN_GAP_MS)) return true
    if ((await this.d.store.listMyPlaces({ account: acct, states: ['sending', 'removing'], limit: 1 })).length > 0) return true
    const notBefore = Number((await this.d.store.getSync(PLACE_NOT_BEFORE_KEY)) ?? 0) || 0
    return this.d.clock.now() >= notBefore && (await this.d.store.nextMyPlaceToSend(acct, this.d.clock.now())) !== null
  }

  /** A row found `sending` at start was interrupted: it is queued again (the id makes a repeat safe). */
  async recover(): Promise<number> {
    const rows = await this.d.store.listMyPlaces({ states: ['sending'], limit: LIST_MAX })
    for (const r of rows) await this.d.store.updateMyPlace(r.clientId, { state: 'queued' }, this.d.clock.now())
    return rows.length
  }

  /**
   * Sends every queued proposal of the signed-in account, oldest first, one at a time; then every queued removal; then, when
   * asked, reads the account's proposals from the server. A permanent refusal fails that proposal and carries on. Any
   * other failure puts it back to queued and throws the ServerError for the engine to time (the one retry policy).
   */
  async sendDue(): Promise<PlaceRun> {
    const run: PlaceRun = { sent: 0, failed: 0, removed: 0, refreshed: false }
    const acct = this.d.account()
    if (acct === null || !this.d.enabled()) return run
    await this.recover()
    // Removals go first: a send that keeps failing must not hold back a removal (decision I-79).
    if (!(await this.removeDue(acct, run))) return run
    const notBefore = Number((await this.d.store.getSync(PLACE_NOT_BEFORE_KEY)) ?? 0) || 0
    if (this.d.clock.now() >= notBefore) {
      for (;;) {
        if (this.d.account() !== acct || !this.d.enabled()) return run
        const row = await this.d.store.nextMyPlaceToSend(acct, this.d.clock.now())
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
        this.d.log.info('places', `queued removals could not be sent: ${e instanceof ServerError ? (e.code ?? e.kind) : String(e)}`)
      }
    }
    return (await this.d.store.listMyPlaces({ account: acct, states: ['removing'], limit: LIST_MAX })).length
  }

  // ---- internals ----

  private serverNow(): number {
    return this.d.clock.now() + (this.d.clockCorrectionMs?.() ?? 0)
  }

  private changed(): void {
    for (const cb of this.listeners) cb()
  }

  private async fail(row: MyPlaceRow, code: string, run: PlaceRun, e?: ServerError): Promise<void> {
    const now = this.d.clock.now()
    await this.d.store.updateMyPlace(row.clientId, { state: 'failed', lastError: errorText(code, e, now), nextAttemptAt: null }, now)
    run.failed++
    this.d.log.info('places', `a place was refused: ${code}${e?.reason ? ' ' + e.reason : ''}`)
    this.changed()
  }

  /** 'stop' ends this run's sending (the server will not take more now); 'next' goes on to the next proposal. */
  private async sendOne(row: MyPlaceRow, run: PlaceRun): Promise<'next' | 'stop'> {
    let record: unknown
    try {
      record = JSON.parse(row.body)
    } catch {
      await this.fail(row, 'local_corrupt', run)
      return 'next'
    }
    const store = this.d.store
    // Marked as being sent only while it is still queued as picked: a place removed in between is not sent (review 4, A4).
    if (!(await store.updateMyPlace(row.clientId, { state: 'sending', attempts: row.attempts + 1 }, this.d.clock.now(), { state: 'queued', attempts: row.attempts }))) return 'next'
    this.changed()
    let err: ServerError | null = null
    let answer: MyPlaceItem | null = null
    try {
      answer = itemOf(await this.d.api.places.create(record))
      if (answer === null || answer.id !== row.clientId) err = badResponse('the answer to a place is not { place: { id, state } } for this id')
    } catch (e) {
      err = e instanceof ServerError ? e : classifyTransport(e)
    }
    const now = this.d.clock.now()
    // The person may have removed it while it was going: it stays `removing`, and the removal goes after.
    const removing = (await store.getMyPlace(row.clientId))?.state === 'removing'
    if (err === null && answer !== null) {
      await store.updateMyPlace(row.clientId, { ...serverPatch(answer), state: removing ? 'removing' : 'sent', lastError: null, nextAttemptAt: null }, now)
      run.sent++
      this.changed()
      return 'next'
    }
    const e = err as ServerError
    if (removing) {
      await store.updateMyPlace(row.clientId, { lastError: errorText(e.code ?? e.kind, e, now) }, now)
      this.changed()
      if (e.retryable) throw e
      return 'next'
    }
    if (e.kind === 'not_found' && e.status === 404) {
      // E39 is 404 while the server has places switched off: keep the place, stop asking until the flag is on again.
      await store.updateMyPlace(row.clientId, { state: 'queued', lastError: errorText('places_off', e, now) }, now)
      this.d.onDisabled?.()
      this.changed()
      return 'stop'
    }
    if (e.code === 'place_limit' && e.reason === 'pending') {
      // 20 places wait to be checked: the rest are kept and tried again in 6 hours, without failing.
      const at = now + PLACE_PENDING_WAIT_MS
      await store.updateMyPlace(row.clientId, { state: 'queued', lastError: errorText(e.code, e, now), nextAttemptAt: at }, now)
      await store.setSync(PLACE_NOT_BEFORE_KEY, String(at))
      this.changed()
      return 'stop'
    }
    if (e.action === 'permanent') {
      await this.fail(row, e.code ?? e.kind, run, e)
      return 'next'
    }
    await store.updateMyPlace(row.clientId, { state: 'queued', lastError: errorText(e.code ?? e.kind, e, now) }, now)
    if (e.retryAfterMs !== undefined && e.retryAfterMs > ENGINE_LONGEST_WAIT_MS) await store.setSync(PLACE_NOT_BEFORE_KEY, String(now + e.retryAfterMs))
    this.changed()
    throw e
  }

  /** Sends the account's queued removals, oldest first. False when the account changed under it (the run stops). */
  private async removeDue(acct: string, run: PlaceRun): Promise<boolean> {
    const removing = (await this.d.store.listMyPlaces({ account: acct, states: ['removing'], limit: LIST_MAX })).reverse()
    for (const row of removing) {
      if (this.d.account() !== acct) return false
      if ((await this.removeOne(row, acct, run)) === 'stop') break
    }
    return this.d.account() === acct
  }

  private async removeOne(row: MyPlaceRow, acct: string, run: PlaceRun): Promise<'next' | 'stop'> {
    try {
      await this.d.api.places.remove(row.clientId)
    } catch (e) {
      if (!(e instanceof ServerError)) throw e
      const now = this.d.clock.now()
      if (e.kind === 'not_found') {
        // Not on the server under this account (never arrived, or already gone): nothing to remove, unless the account
        // changed while the request was out.
        if (this.d.account() !== acct) return 'next'
        // ...and only while places are known to be on: with them off the route is missing and answers 404 too (I-79).
        const on = await featureKnownOn(this.d.confirmEnabled)
        if (on !== true) {
          await this.d.store.updateMyPlace(row.clientId, { lastError: errorText('places_off', e, now) }, now)
          this.d.log.info('places', 'a removal answered 404 is kept: places are not known to be on')
          if (on === false) this.d.onDisabled?.()
          else if (on.retryable) throw on
          return 'stop'
        }
      } else {
        await this.d.store.updateMyPlace(row.clientId, { lastError: errorText(e.code ?? e.kind, e, now) }, now)
        if (e.retryable || e.action === 'sign_in' || e.action === 're_register' || e.action === 'upgrade') throw e
        this.d.log.warn('places', `a removal was refused: ${e.code ?? e.kind}`)
        return 'next'
      }
    }
    await this.d.store.deleteMyPlace(row.clientId)
    run.removed++
    this.changed()
    return 'next'
  }

  /**
   * Reads the account's proposals from E40 to the last page when asked, at most once in ten minutes: the server's word and the
   * owner's final values for each, a proposal made on another phone inserted as `sent`, and, when the listing is complete, a
   * `sent` row it does not name deleted (removed on another phone). Quiet: a failure is only logged and asked again later.
   */
  private async refresh(acct: string, run: PlaceRun): Promise<void> {
    if (!this.newsAsked) return
    const now = this.d.clock.now()
    if (this.lastNewsAt !== null && now - this.lastNewsAt < PLACE_NEWS_MIN_GAP_MS) return
    this.newsAsked = false
    this.lastNewsAt = now
    const listed = new Set<string>()
    let complete = false
    let cursor: string | undefined
    try {
      for (let page = 0; page < E40_PAGES; page++) {
        const res: MyPlaceListResponse = await this.d.api.places.mine({ ...(cursor !== undefined ? { cursor } : {}), limit: E40_PAGE })
        if (this.d.account() !== acct) return
        for (const raw of Array.isArray(res.places) ? res.places : []) {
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
        for (const r of await this.d.store.listMyPlaces({ account: acct, states: ['sent'], limit: LIST_MAX })) {
          if (!listed.has(r.clientId)) await this.d.store.deleteMyPlace(r.clientId)
        }
      }
      run.refreshed = true
      // rows learnt of just now (made on another phone) may already be in the public data (new-places.md 3.4)
      const data = this.d.places?.() ?? null
      if (data !== null) await this.syncOnMap(data)
      this.changed()
    } catch (e) {
      this.newsAsked = true
      this.d.log.debug('places', `own places could not be read: ${e instanceof ServerError ? e.kind : 'error'}`)
    }
  }

  private async apply(item: MyPlaceItem, acct: string): Promise<void> {
    const now = this.d.clock.now()
    const local = await this.d.store.getMyPlace(item.id)
    if (local) {
      if (local.account !== acct || local.state === 'removing') return
      await this.d.store.updateMyPlace(
        item.id,
        {
          ...serverPatch(item),
          // a row learnt from the list keeps the list's item as its body, read again each time (its note and the version of
          // the rules it was sent under, which the card's note line reads; review 4, P4); a row sent from here keeps its record
          ...(isSentRecord(local) ? {} : { body: JSON.stringify(item) }),
          // the server has it: an answer was lost on the way back
          ...(local.state === 'queued' || local.state === 'failed' ? { state: 'sent', lastError: null, nextAttemptAt: null } : {}),
        },
        now,
      )
      return
    }
    // proposed on another phone of the same account: the person sees it here too
    const pos = posOf(item.pos)
    if (pos === null) return
    await this.d.store.insertMyPlace({
      clientId: item.id,
      account: acct,
      state: 'sent',
      body: JSON.stringify(item),
      name: item.name,
      layer: typeof item.layer === 'string' && item.layer !== '' ? item.layer : null,
      lat5: pos.lat5,
      lon5: pos.lon5,
      ...serverPatch(item),
      createdAt: reportIdTime(item.id) ?? now,
    })
  }
}

/** The row holds the record it was sent with from this phone (ProposalRecord, `v: 1`), not an item learnt from E40. */
function isSentRecord(row: Pick<MyPlaceRow, 'body'>): boolean {
  return (placeBodyOf(row) as { v?: unknown } | null)?.v === 1
}

/** The server's word on a proposal, as the row keeps it: its state, reason, day of decision and the owner's final values. */
function serverPatch(item: MyPlaceItem): Pick<MyPlaceRow, 'serverState' | 'reason' | 'decidedDay' | 'finalName' | 'finalLayer' | 'finalLat5' | 'finalLon5'> {
  const f = item.final
  const fpos = f ? posOf(f.pos) : null
  return {
    serverState: item.state,
    reason: typeof item.reason === 'string' && item.reason !== '' ? item.reason : null,
    decidedDay: typeof item.decidedDay === 'string' && item.decidedDay !== '' ? item.decidedDay : null,
    finalName: f && typeof f.name === 'string' && f.name !== '' ? f.name : null,
    finalLayer: f && typeof f.layer === 'string' && f.layer !== '' ? f.layer : null,
    finalLat5: fpos?.lat5 ?? null,
    finalLon5: fpos?.lon5 ?? null,
  }
}

/** A position as the server writes it: { lat, lon } (E39's shape), or [lat, lon] as places elsewhere in the API. */
function posOf(p: PlaceItemPos | readonly number[] | null | undefined): { lat5: number; lon5: number } | null {
  let lat: unknown
  let lon: unknown
  if (Array.isArray(p)) [lat, lon] = p
  else if (p !== null && typeof p === 'object') ({ lat, lon } = p as PlaceItemPos)
  if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) return null
  return { lat5: Math.round(lat * 1e5), lon5: Math.round(lon * 1e5) }
}

const UUID7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
function validItem(raw: unknown): MyPlaceItem | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const i = raw as Partial<MyPlaceItem>
  if (typeof i.id !== 'string' || !UUID7.test(i.id) || typeof i.state !== 'string' || typeof i.name !== 'string') return null
  return i as MyPlaceItem
}

function itemOf(res: ProposePlaceResponse | unknown): MyPlaceItem | null {
  const p = (res as { place?: unknown } | null)?.place
  return validItem(p)
}

function errorText(code: string, e: ServerError | undefined, at: number): string {
  const o: StoredError = { code, at }
  if (e?.status !== undefined) o.status = e.status
  if (e?.reason !== undefined) o.reason = e.reason
  if (e?.field !== undefined) o.field = e.field
  return JSON.stringify(o)
}

/** The record of a proposal as sent (or as E40 listed it), for the card's note and position line; null when unreadable. */
export function placeBodyOf(row: Pick<MyPlaceRow, 'body'>): { note?: string; pos?: PlaceItemPos; day?: string; agreement?: { version?: number } } | null {
  try {
    const v = JSON.parse(row.body) as unknown
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as { note?: string; pos?: PlaceItemPos; day?: string; agreement?: { version?: number } }) : null
  } catch {
    return null
  }
}
