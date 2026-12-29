// The photo outbox (photos.md section 3): a state machine over the user database's my_photos rows. Photos go one at a time,
// oldest first, each under the account it was written under (I-36), and only once the visit log it belongs to has left the
// phone (its report is sent, failed or withdrawn). The record's client id is the idempotency key and the record carries the
// file's SHA-256, so a repeat after a lost answer is answered 200 and never makes a second photo. The upload port never
// retries; the engine owns the timing (one retry policy). With the server's feature flag off nothing is sent at all.
// Row states: waiting, sending, sent, failed, removing, removed. Nothing here logs a position, a token or a name.

import type { MyPhotoItem, MyPhotoListResponse, UploadPhotoResponse } from '../api/types'
import type { Clock } from '../ports/clock'
import type { AppLog } from '../ports/log'
import type { MyPhotoRow, MyRowWhen, UserStore } from '../ports/storage'
import { photoFileName, photoIdOfFile, photoThumbName, type PhotoData, type PhotoFilesPort, type UploadPort } from '../ports/upload'
import type { StoredError } from '../reports/outbox'
import { sha256HexOfBytes } from '../reports/sha256'
import type { ServerApi } from '../server/api'
import { badResponse, classifyResponse, classifyTransport, notConfigured, ServerError } from '../server/error'
import { featureKnownOn } from '../server/featureOn'
import type { RedrawFn } from './prepare'
import { buildPhotoRecord, photoRecordText, type PhotoRecord, type PhotoRecordInput } from './record'

export type PhotoStore = Pick<UserStore, 'insertMyPhoto' | 'getMyPhoto' | 'listMyPhotos' | 'nextMyPhotoToSend' | 'updateMyPhoto' | 'deleteMyPhoto' | 'getSync' | 'setSync'>

/** No progress for this long ends an upload as a timeout (photos.md section 3). */
export const PHOTO_STALL_MS = 60000
/** Own photos are read again from the server (E30) at most this often. */
export const PHOTO_NEWS_MIN_GAP_MS = 60000
/** 30 photos already waiting to be checked: the rest wait this long before the next try. */
export const PHOTO_PENDING_WAIT_MS = 6 * 3600000
/** A Retry-After longer than the engine's longest back-off is kept here, so the next tries do not send a whole photo to be refused. */
export const PHOTO_NOT_BEFORE_KEY = 'photos.notBefore'
const ENGINE_LONGEST_WAIT_MS = 900000
const E30_PAGE = 100
const E30_PAGES = 5

export interface PhotoOutboxDeps {
  store: PhotoStore
  files: PhotoFilesPort
  upload: UploadPort
  api: Pick<ServerApi, 'photos'>
  clock: Clock
  log: Pick<AppLog, 'debug' | 'info' | 'warn' | 'error'>
  /** The syncId of the account signed in now, or null. */
  account: () => string | null
  /** The server address from the runtime config, or null when none is set. */
  baseUrl: () => string | null
  /** The device token, read for each send. */
  token: () => Promise<string | null>
  /** The server's `features.photos` as last read (E03). False, or not yet known: nothing is sent or asked. */
  enabled: () => boolean
  /** E29 answered 404: the server has photos switched off. */
  onDisabled?: () => void
  /**
   * Reads E03 again and says whether `features.photos` is on now. A removal answered 404 counts as done only when this says
   * yes (decision I-79): with the feature off the route is missing and also answers 404. Without it, such a removal is kept.
   */
  confirmEnabled?: () => Promise<boolean>
  /** Ask the engine for a run (a photo was queued or removed, or news was asked for). */
  trigger?: () => void
  /** Milliseconds to add to the phone clock to get server time (D-API-26), for the validation of ids and days. */
  clockCorrectionMs?: () => number
  /**
   * Draws a picture smaller (the WebView's canvas): once the server has decided on a photo, the phone's full copy is replaced
   * by a small one (photos.md section 2 step 10). Absent, or failing, the full copy stays and it is tried at the next news.
   */
  redraw?: RedrawFn
}

/** The long side of the small copy kept once the server has decided, and its JPEG quality (the server's thumb's). */
export const PHOTO_KEPT_SIDE = 480
const PHOTO_KEPT_QUALITY = 0.75
/** The server's word for a photo it has decided on: the phone keeps only a small copy from then on. */
const DECIDED = ['accepted', 'rejected', 'expired', 'taken_down']

export interface PhotoRun {
  sent: number
  failed: number
  removed: number
  refreshed: boolean
}

export type PhotoSaveResult = { ok: true } | { ok: false; status: number; field: string; reason: string }

/** The place as the person saw it, kept with the row (data.md D-DATA-16's snapshot rule). */
export interface PhotoPlaceSnapshot {
  id: string
  layer?: string
  name?: string
  lat5?: number
  lon5?: number
}

const NOT_SENDABLE = 'local_corrupt'

export class PhotoOutbox {
  private readonly d: PhotoOutboxDeps
  private newsAsked = false
  private lastNewsAt: number | null = null
  private readonly progressById = new Map<string, number>()
  private listeners: (() => void)[] = []
  private readonly pictures = new Map<string, Promise<PhotoData | null>>()
  private readonly pictureTriedAt = new Map<string, number>()

  constructor(deps: PhotoOutboxDeps) {
    this.d = deps
  }

  /** The server has photos switched on, as far as this phone knows. */
  isEnabled(): boolean {
    return this.d.enabled()
  }

  // ---- the person's actions ----

  /**
   * Queues a photo of a visit log: hashes the file, builds and checks the record as the server will, keeps the file in the
   * app's own storage and writes the row `waiting`. The same id with the same file again is a no-op.
   */
  async add(input: Omit<PhotoRecordInput, 'sha256' | 'bytes'>, data: PhotoData): Promise<PhotoSaveResult> {
    const acct = this.d.account()
    if (acct === null) return { ok: false, status: 403, field: '', reason: 'not_signed_in' }
    const bytes = new Uint8Array(await data.arrayBuffer())
    const sha256 = sha256HexOfBytes(bytes)
    const built = buildPhotoRecord({ ...input, sha256, bytes: bytes.length }, { nowMs: this.serverNow() })
    if (!built.ok) return { ok: false, status: built.status, field: built.field, reason: built.error === 'agreement_outdated' ? 'agreement_outdated' : built.reason }
    const rec = built.record
    const existing = await this.d.store.getMyPhoto(rec.id)
    if (existing) return existing.sha256 === sha256 ? { ok: true } : { ok: false, status: 409, field: 'id', reason: 'id_in_use' }
    const file = photoFileName(rec.id)
    await this.d.files.write(file, data)
    const snapshot: PhotoPlaceSnapshot = { id: rec.place.id, layer: rec.place.layer, name: rec.place.name, lat5: Math.round(rec.place.pos[0] * 1e5), lon5: Math.round(rec.place.pos[1] * 1e5) }
    await this.d.store.insertMyPhoto({
      clientId: rec.id,
      account: acct,
      reportClientId: rec.report ?? null,
      placeId: rec.place.id,
      placeSnapshot: JSON.stringify(snapshot),
      file,
      record: photoRecordText(rec),
      sha256,
      state: 'waiting',
      createdAt: this.d.clock.now(),
    })
    this.changed()
    this.d.trigger?.()
    return { ok: true }
  }

  /**
   * "Remove this photo": one never sent (waiting and never tried, or refused) is deleted from the phone at once; one the server
   * may hold (sent, being sent, or waiting after a try whose answer may have been lost) is marked `removing` (it leaves the
   * place on this phone at once) and the removal is sent by the next run. The delete holds only while the row is as read, so
   * a row the job has just marked as being sent is never deleted from under it: it is read again and removed as one the
   * server may hold (review 4, A4).
   */
  async remove(clientId: string): Promise<void> {
    for (let tries = 0; tries < 3; tries++) {
      const row = await this.d.store.getMyPhoto(clientId)
      if (!row) return
      if ((row.state === 'waiting' && row.attempts === 0) || row.state === 'failed') {
        if (!(await this.d.store.deleteMyPhoto(clientId, { state: row.state, attempts: row.attempts }))) continue
        await this.dropFiles(row)
      } else if (row.state === 'waiting' || row.state === 'sending' || row.state === 'sent') {
        await this.d.store.updateMyPhoto(clientId, { state: 'removing' }, this.d.clock.now())
        this.d.trigger?.()
      } else {
        return
      }
      this.changed()
      return
    }
  }

  /**
   * The signed-in person's own photos of a place or of one visit log, newest first, in every state they can see (not those
   * being removed or removed). None when signed out.
   */
  async mine(o: { placeId?: string; reportClientId?: string }): Promise<MyPhotoRow[]> {
    const account = this.d.account()
    if (account === null) return []
    return this.d.store.listMyPhotos({ account, ...o, states: ['waiting', 'sending', 'sent', 'failed'], limit: 200 })
  }

  /**
   * The server's keys of the signed-in person's own photos of a place, in every state (those being removed or removed too:
   * a public list kept in memory may still hold them). The card leaves these out of people's photos (review 4).
   */
  async ownKeys(placeId: string): Promise<Set<string>> {
    const account = this.d.account()
    if (account === null) return new Set()
    const rows = await this.d.store.listMyPhotos({ account, placeId, limit: 500 })
    return new Set(rows.flatMap((r) => (r.serverKey === null ? [] : [r.serverKey])))
  }

  /** One of the signed-in person's own photos, in a state they can see; null otherwise (another account's, removed, gone). */
  async one(clientId: string): Promise<MyPhotoRow | null> {
    const account = this.d.account()
    if (account === null) return null
    const row = await this.d.store.getMyPhoto(clientId)
    return row !== null && row.account === account && ['waiting', 'sending', 'sent', 'failed'].includes(row.state) ? row : null
  }

  /** My reports or a place card wants to know what became of the person's photos: read E30 on the next run (at most once a minute). */
  askForNews(): void {
    this.newsAsked = true
    this.d.trigger?.()
  }

  /** The upload's progress, 0 to 100, while a photo is sending; undefined otherwise. */
  progress(clientId: string): number | undefined {
    return this.progressById.get(clientId)
  }

  /** Called whenever a row or a progress figure changes. Returns the function that stops it. */
  subscribe(cb: () => void): () => void {
    this.listeners.push(cb)
    return () => {
      this.listeners = this.listeners.filter((x) => x !== cb)
    }
  }

  /**
   * The picture to show for one of the person's own photos (photos.md section 2 step 7): the phone's own copy; else the
   * small copy kept before; else, for one sent from another phone and still pending or accepted, the author's small copy
   * from the server (E31), fetched the first time it is shown and kept with the row. null when there is none (a grey tile).
   */
  picture(row: Pick<MyPhotoRow, 'clientId' | 'account' | 'file' | 'thumb' | 'serverState' | 'state'>): Promise<PhotoData | null> {
    const running = this.pictures.get(row.clientId)
    if (running) return running
    const p = this.readPicture(row).finally(() => this.pictures.delete(row.clientId))
    this.pictures.set(row.clientId, p)
    return p
  }

  private async readPicture(row: Pick<MyPhotoRow, 'clientId' | 'account' | 'file' | 'thumb' | 'serverState' | 'state'>): Promise<PhotoData | null> {
    for (const name of [row.file, row.thumb]) {
      if (name === null) continue
      try {
        const d = await this.d.files.read(name)
        if (d !== null) return d
      } catch (e) {
        this.d.log.warn('photos', 'a photo file could not be read', { error: e instanceof Error ? e.name : 'error' })
      }
    }
    if (row.state !== 'sent' || (row.serverState !== 'pending' && row.serverState !== 'shown' && row.serverState !== 'accepted')) return null
    const base = this.d.baseUrl()
    if (base === null || base.trim() === '' || this.d.account() !== row.account || !this.d.enabled()) return null
    const tried = this.pictureTriedAt.get(row.clientId)
    if (tried !== undefined && this.d.clock.now() - tried < PHOTO_NEWS_MIN_GAP_MS) return null
    this.pictureTriedAt.set(row.clientId, this.d.clock.now())
    const res = await this.d.upload.fetchImage({
      url: `${base.replace(/\/+$/, '')}/v1/me/photos/${encodeURIComponent(row.clientId)}/image?size=t`,
      token: await this.d.token(),
      timeoutMs: 30000,
    })
    if (res.data === null) {
      this.d.log.debug('photos', `a small copy could not be fetched: ${res.status}`)
      return null
    }
    const name = photoThumbName(row.clientId)
    try {
      await this.d.files.write(name, res.data)
      const now = await this.d.store.getMyPhoto(row.clientId)
      if (now !== null && now.state !== 'removing' && now.state !== 'removed') await this.d.store.updateMyPhoto(row.clientId, { thumb: name }, this.d.clock.now())
      else await this.d.files.remove(name)
    } catch (e) {
      this.d.log.warn('photos', 'a small copy could not be kept', { error: e instanceof Error ? e.name : 'error' })
    }
    return res.data
  }

  /**
   * Deletes every kept photo file whose row is gone or no longer names it (after the 90-day rule of I-36 has deleted an
   * account's rows, or anything else left a file behind). `keep` names files to leave whatever the rows say (the photos of a
   * visit log kept for later, which have no row until it is sent). Returns how many went.
   */
  async sweepFiles(keep: ReadonlySet<string> = new Set()): Promise<number> {
    let gone = 0
    for (const name of await this.d.files.list()) {
      if (keep.has(name)) continue
      const id = photoIdOfFile(name)
      const row = id === null ? null : await this.d.store.getMyPhoto(id)
      if (row !== null && (row.file === name || row.thumb === name)) continue
      await this.d.files.remove(name)
      gone++
    }
    if (gone > 0) this.d.log.info('photos', `${gone} photo files with no photo were deleted`)
    return gone
  }

  /** The account was deleted (the server deleted every photo with it, I-43): its rows and files go from this phone too. */
  async forgetAccount(account: string): Promise<number> {
    let n = 0
    for (;;) {
      const rows = await this.d.store.listMyPhotos({ account, limit: 500 })
      if (rows.length === 0) break
      for (const r of rows) {
        await this.dropFiles(r)
        await this.d.store.deleteMyPhoto(r.clientId)
        n++
      }
    }
    this.changed()
    return n
  }

  // ---- sending ----

  /**
   * Photos, removals and news a run could do: for the engine's tick. A photo waiting out a limit (the kept wait of
   * PHOTO_NOT_BEFORE_KEY) or for its visit log is no work yet, and news asked within the minute is none either (review 4, A5).
   */
  async hasWork(): Promise<boolean> {
    const acct = this.d.account()
    if (acct === null || !this.d.enabled()) return false
    const now = this.d.clock.now()
    if (this.newsAsked && (this.lastNewsAt === null || now - this.lastNewsAt >= PHOTO_NEWS_MIN_GAP_MS)) return true
    if ((await this.d.store.listMyPhotos({ account: acct, states: ['sending', 'removing'], limit: 1 })).length > 0) return true
    const notBefore = Number((await this.d.store.getSync(PHOTO_NOT_BEFORE_KEY)) ?? 0) || 0
    return now >= notBefore && (await this.d.store.nextMyPhotoToSend(acct)) !== null
  }

  /** A row found `sending` at start was interrupted: it is waiting again (the id makes a repeat safe). */
  async recover(): Promise<number> {
    const rows = await this.d.store.listMyPhotos({ states: ['sending'], limit: 500 })
    for (const r of rows) await this.d.store.updateMyPhoto(r.clientId, { state: 'waiting' }, this.d.clock.now())
    return rows.length
  }

  /**
   * Sends every waiting photo of the signed-in account whose visit log has left the phone, oldest first, one at a time; then
   * every queued removal; then, when asked, reads the account's photos from the server. A permanent refusal fails that photo
   * and carries on. Any other failure puts the photo back to waiting and throws the ServerError for the engine to time.
   */
  async sendDue(): Promise<PhotoRun> {
    const run: PhotoRun = { sent: 0, failed: 0, removed: 0, refreshed: false }
    const acct = this.d.account()
    if (acct === null || !this.d.enabled()) return run
    await this.recover()
    // Removals go first: a send that keeps failing must not hold back a removal (decision I-79).
    if (!(await this.removeDue(acct, run))) return run
    const notBefore = Number((await this.d.store.getSync(PHOTO_NOT_BEFORE_KEY)) ?? 0) || 0
    if (this.d.clock.now() >= notBefore) {
      for (;;) {
        if (this.d.account() !== acct || !this.d.enabled()) return run
        const row = await this.d.store.nextMyPhotoToSend(acct)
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
        this.d.log.info('photos', `queued removals could not be sent: ${e instanceof ServerError ? (e.code ?? e.kind) : String(e)}`)
      }
    }
    return (await this.d.store.listMyPhotos({ account: acct, states: ['removing'], limit: 500 })).length
  }

  // ---- internals ----

  private serverNow(): number {
    return this.d.clock.now() + (this.d.clockCorrectionMs?.() ?? 0)
  }

  private changed(): void {
    for (const cb of this.listeners) cb()
  }

  private async dropFiles(row: Pick<MyPhotoRow, 'file' | 'thumb'>): Promise<void> {
    for (const name of [row.file, row.thumb]) {
      if (name === null) continue
      try {
        await this.d.files.remove(name)
      } catch (e) {
        this.d.log.warn('photos', 'a photo file could not be deleted', { error: e instanceof Error ? e.name : 'error' })
      }
    }
  }

  private async fail(row: MyPhotoRow, code: string, run: PhotoRun, e?: ServerError, when?: MyRowWhen): Promise<void> {
    const now = this.d.clock.now()
    if (!(await this.d.store.updateMyPhoto(row.clientId, { state: 'failed', lastError: errorText(code, e, now) }, now, when))) return
    run.failed++
    this.d.log.info('photos', `a photo was refused: ${code}${e?.reason ? ' ' + e.reason : ''}`)
    this.changed()
  }

  /** 'stop' ends this run's sending (the server will not take more now); 'next' goes on to the next photo. */
  private async sendOne(row: MyPhotoRow, run: PhotoRun): Promise<'next' | 'stop'> {
    if (row.record === null || row.file === null) {
      await this.fail(row, NOT_SENDABLE, run)
      return 'next'
    }
    const base = this.d.baseUrl()
    if (base === null || base.trim() === '') throw notConfigured()
    const store = this.d.store
    // Marked as being sent before its file is read, and only while it is still waiting: a Remove in between is never
    // overtaken (it finds the row sending and queues the removal), and a row removed already is not sent (review 4, A4).
    if (!(await store.updateMyPhoto(row.clientId, { state: 'sending', attempts: row.attempts + 1 }, this.d.clock.now(), { state: 'waiting', attempts: row.attempts }))) return 'next'
    let data: PhotoData | null
    try {
      data = await this.d.files.read(row.file)
    } catch (e) {
      await store.updateMyPhoto(row.clientId, { state: 'waiting', attempts: row.attempts }, this.d.clock.now(), { state: 'sending' })
      throw e
    }
    if (data === null) {
      // it can never be sent; unless it was removed while its file was read (then it stays removing, the removal goes after)
      await this.fail(row, 'local_missing', run, undefined, { state: 'sending' })
      return 'next'
    }
    this.progressById.set(row.clientId, 0)
    this.changed()
    let err: ServerError | null
    let answer: UploadPhotoResponse | null = null
    try {
      const res = await this.d.upload.send({
        url: `${base.replace(/\/+$/, '')}/v1/photos`,
        token: await this.d.token(),
        record: row.record,
        file: data,
        fileName: photoFileName(row.clientId),
        stallMs: PHOTO_STALL_MS,
        onProgress: (sent, total) => {
          this.progressById.set(row.clientId, total > 0 ? Math.min(100, Math.floor((sent / total) * 100)) : 0)
          this.changed()
        },
      })
      err = classifyResponse(res.status, res.headers, res.text)
      if (err === null) {
        answer = parseAnswer(res.text)
        if (answer === null) err = badResponse('the answer to a photo is not { photo: { id, key, state } }')
      }
    } catch (e) {
      err = classifyTransport(e)
    } finally {
      this.progressById.delete(row.clientId)
    }
    const now = this.d.clock.now()
    // The person may have removed it while it was going: it stays `removing`, and the removal goes after.
    const removing = (await store.getMyPhoto(row.clientId))?.state === 'removing'
    if (err === null && answer !== null) {
      await store.updateMyPhoto(
        row.clientId,
        { state: removing ? 'removing' : 'sent', serverKey: answer.photo.key, serverState: answer.photo.state, reason: answer.photo.reason ?? null, lastError: null },
        now,
      )
      run.sent++
      this.changed()
      return 'next'
    }
    const e = err as ServerError
    if (removing) {
      await store.updateMyPhoto(row.clientId, { lastError: errorText(e.code ?? e.kind, e, now) }, now)
      this.changed()
      if (e.retryable) throw e
      return 'next'
    }
    if (e.kind === 'not_found' && e.status === 404) {
      // E29 is 404 while the server has photos switched off: keep the photo, stop asking until the flag is on again.
      await store.updateMyPhoto(row.clientId, { state: 'waiting', lastError: errorText('photos_off', e, now) }, now)
      this.d.onDisabled?.()
      this.changed()
      return 'stop'
    }
    if (e.code === 'photo_limit' && e.reason === 'pending') {
      // 30 photos wait to be checked: the rest are kept and tried again later, without failing.
      await store.updateMyPhoto(row.clientId, { state: 'waiting', lastError: errorText(e.code, e, now) }, now)
      await store.setSync(PHOTO_NOT_BEFORE_KEY, String(now + PHOTO_PENDING_WAIT_MS))
      this.changed()
      return 'stop'
    }
    if (e.action === 'permanent') {
      await this.fail(row, e.code ?? e.kind, run, e)
      return 'next'
    }
    await store.updateMyPhoto(row.clientId, { state: 'waiting', lastError: errorText(e.code ?? e.kind, e, now) }, now)
    if (e.retryAfterMs !== undefined && e.retryAfterMs > ENGINE_LONGEST_WAIT_MS) await store.setSync(PHOTO_NOT_BEFORE_KEY, String(now + e.retryAfterMs))
    this.changed()
    throw e
  }

  /** Sends the account's queued removals, oldest first. False when the account changed under it (the run stops). */
  private async removeDue(acct: string, run: PhotoRun): Promise<boolean> {
    const removing = (await this.d.store.listMyPhotos({ account: acct, states: ['removing'], limit: 500 })).reverse()
    for (const row of removing) {
      if (this.d.account() !== acct) return false
      if ((await this.removeOne(row, acct, run)) === 'stop') break
    }
    return this.d.account() === acct
  }

  private async removeOne(row: MyPhotoRow, acct: string, run: PhotoRun): Promise<'next' | 'stop'> {
    try {
      await this.d.api.photos.remove(row.clientId)
    } catch (e) {
      if (!(e instanceof ServerError)) throw e
      const now = this.d.clock.now()
      if (e.kind === 'not_found') {
        // Not on the server under this account: nothing to remove, unless the account changed while the request was out.
        if (this.d.account() !== acct) return 'next'
        // ...and only while photos are known to be on: with them off the route is missing and answers 404 too (I-79).
        const on = await featureKnownOn(this.d.confirmEnabled)
        if (on !== true) {
          await this.d.store.updateMyPhoto(row.clientId, { lastError: errorText('photos_off', e, now) }, now)
          this.d.log.info('photos', 'a removal answered 404 is kept: photos are not known to be on')
          if (on === false) this.d.onDisabled?.()
          else if (on.retryable) throw on
          return 'stop'
        }
      } else {
        await this.d.store.updateMyPhoto(row.clientId, { lastError: errorText(e.code ?? e.kind, e, now) }, now)
        if (e.retryable || e.action === 'sign_in' || e.action === 're_register' || e.action === 'upgrade') throw e
        this.d.log.warn('photos', `a removal was refused: ${e.code ?? e.kind}`)
        return 'next'
      }
    }
    await this.dropFiles(row)
    await this.d.store.updateMyPhoto(row.clientId, { state: 'removed', file: null, thumb: null, record: null, lastError: null }, this.d.clock.now())
    run.removed++
    this.changed()
    return 'next'
  }

  /**
   * Reads the account's photos from E30 when asked, at most once a minute: and, when every page was read, a `sent` row of the
   * account that the listing does not name goes from the phone with its files (removed on another phone, and forgotten by
   * the server 30 days later; review 4, A6). A listing cut short or failed deletes nothing. Quiet: a failure is only logged.
   */
  private async refresh(acct: string, run: PhotoRun): Promise<void> {
    if (!this.newsAsked) return
    const now = this.d.clock.now()
    if (this.lastNewsAt !== null && now - this.lastNewsAt < PHOTO_NEWS_MIN_GAP_MS) return
    this.newsAsked = false
    this.lastNewsAt = now
    const listed = new Set<string>()
    let complete = false
    let cursor: string | undefined
    try {
      for (let page = 0; page < E30_PAGES; page++) {
        const res: MyPhotoListResponse = await this.d.api.photos.mine({ ...(cursor !== undefined ? { cursor } : {}), limit: E30_PAGE })
        if (this.d.account() !== acct) return
        for (const item of Array.isArray(res.photos) ? res.photos : []) {
          if (item && typeof item.id === 'string') listed.add(item.id)
          await this.apply(item, acct)
        }
        if (typeof res.next !== 'string' || res.next === '') {
          complete = true
          break
        }
        cursor = res.next
      }
      if (complete && this.d.account() === acct) {
        for (const r of await this.d.store.listMyPhotos({ account: acct, states: ['sent'], limit: 500 })) {
          if (listed.has(r.clientId)) continue
          if (await this.d.store.deleteMyPhoto(r.clientId, { state: 'sent' })) await this.dropFiles(r)
        }
      }
      run.refreshed = true
      this.changed()
    } catch (e) {
      this.d.log.debug('photos', `own photos could not be read: ${e instanceof ServerError ? e.kind : 'error'}`)
    }
  }

  private async apply(item: MyPhotoItem, acct: string): Promise<void> {
    if (!item || typeof item.id !== 'string' || typeof item.key !== 'string' || typeof item.placeId !== 'string' || typeof item.state !== 'string') return
    const now = this.d.clock.now()
    const local = await this.d.store.getMyPhoto(item.id)
    if (local) {
      if (local.account !== acct || local.state === 'removing' || local.state === 'removed') return
      if (item.state === 'removed') {
        // removed on another phone
        await this.dropFiles(local)
        await this.d.store.updateMyPhoto(item.id, { state: 'removed', serverKey: item.key, serverState: 'removed', file: null, thumb: null, record: null }, now)
        return
      }
      await this.d.store.updateMyPhoto(
        item.id,
        {
          serverKey: item.key,
          serverState: item.state,
          reason: item.reason ?? null,
          ...(typeof item.credit === 'string' && item.credit !== '' ? { credit: item.credit } : {}),
          // the server has it: an answer was lost on the way back
          ...(local.state === 'waiting' || local.state === 'failed' ? { state: 'sent', lastError: null } : {}),
        },
        now,
      )
      if (DECIDED.includes(item.state) && local.file !== null) await this.keepSmall(local)
      return
    }
    if (item.state === 'removed') return
    // sent from another phone of the same account: the person sees it here too (E30)
    await this.d.store.insertMyPhoto({
      clientId: item.id,
      account: acct,
      reportClientId: typeof item.report === 'string' ? item.report : null,
      placeId: item.placeId,
      placeSnapshot: JSON.stringify({ id: item.placeId }),
      file: null,
      record: null,
      sha256: null,
      state: 'sent',
      serverKey: item.key,
      serverState: item.state,
      reason: item.reason ?? null,
      ...(typeof item.credit === 'string' && item.credit !== '' ? { credit: item.credit } : {}),
      createdAt: dayMs(item.createdDay) ?? now,
    })
  }

  /**
   * The server has decided on a photo (accepted, not used, expired, taken down): the phone's full copy is replaced by a small
   * one kept with the row (photos.md section 2 step 10). A small copy already kept (E31's) is kept and the full copy goes.
   * With no way to draw, or a failure, nothing changes and it is tried at the next news.
   */
  private async keepSmall(row: Pick<MyPhotoRow, 'clientId' | 'file' | 'thumb'>): Promise<void> {
    if (row.file === null) return
    const name = photoThumbName(row.clientId)
    try {
      if (row.thumb === null) {
        if (this.d.redraw === undefined) return
        const full = await this.d.files.read(row.file)
        if (full === null) return
        const small = await this.d.redraw(full, { maxSide: PHOTO_KEPT_SIDE, quality: PHOTO_KEPT_QUALITY, turn: false })
        if (small === null) return
        await this.d.files.write(name, small.data)
      }
      const now = await this.d.store.getMyPhoto(row.clientId)
      if (now === null || now.state === 'removing' || now.state === 'removed') {
        if (row.thumb === null) await this.d.files.remove(name)
        return
      }
      await this.d.store.updateMyPhoto(row.clientId, { file: null, thumb: row.thumb ?? name }, this.d.clock.now())
      await this.d.files.remove(row.file)
    } catch (e) {
      this.d.log.warn('photos', 'a small copy could not be made', { error: e instanceof Error ? e.name : 'error' })
    }
  }
}

function parseAnswer(text: string): UploadPhotoResponse | null {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return null
  }
  const p = (v as { photo?: unknown } | null)?.photo as Partial<MyPhotoItem> | undefined
  if (!p || typeof p !== 'object' || typeof p.key !== 'string' || typeof p.state !== 'string') return null
  return { photo: p as MyPhotoItem }
}

function dayMs(day: string | undefined): number | null {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const ms = Date.parse(`${day}T12:00:00Z`)
  return Number.isFinite(ms) ? ms : null
}

function errorText(code: string, e: ServerError | undefined, at: number): string {
  const o: StoredError = { code, at }
  if (e?.status !== undefined) o.status = e.status
  if (e?.reason !== undefined) o.reason = e.reason
  if (e?.field !== undefined) o.field = e.field
  return JSON.stringify(o)
}

/** The record of a queued photo, for the screens (its credit, day and position line); null when unreadable or gone. */
export function photoRecordOf(row: Pick<MyPhotoRow, 'record'>): PhotoRecord | null {
  if (row.record === null) return null
  try {
    return JSON.parse(row.record) as PhotoRecord
  } catch {
    return null
  }
}
