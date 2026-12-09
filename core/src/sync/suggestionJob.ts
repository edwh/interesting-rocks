// Suggest a data source (api.md 10, ux.md S-22): the checks the server makes, the form as the request, and the sender over the
// outbox table. A suggestion follows the same row rules as a report: it is stored under a client-made id, sent oldest first one at
// a time, a repeat of the same content is answered as already stored (so a lost answer never makes two), a refusal for good fails
// that row with its reason, and any other failure puts it back in the queue and is thrown for the engine's one retry policy.
// A row is never moved to `sending` on the phone: the outbox table cannot be searched for it, and a crash mid-send leaves it
// queued, which is safe because the id makes the second send a repeat.

import type { SuggestionFormat, SuggestionLicence, SuggestionRequest } from '../api/types'
import type { Clock } from '../ports/clock'
import type { AppLog } from '../ports/log'
import type { UserStore } from '../ports/storage'
import { reportIdTime } from '../reports/id'
import { cleanText, codePointLength } from '../reports/text'
import type { ServerApi } from '../server/api'
import { ServerError } from '../server/error'
import type { JobResult, SyncJob, SyncJobContext } from './engine'

export type OutboxStore = Pick<UserStore, 'insertOutbox' | 'dueOutbox' | 'updateOutbox'>

export const SUGGESTION_KIND = 'suggestion'
export const SUGGESTION_LIMITS = { name: 120, covers: 200, url: 300, size: 60, why: 500 } as const
export const SUGGESTION_FORMATS: readonly SuggestionFormat[] = ['csv', 'geojson', 'api', 'web_page', 'other', 'unknown']
export const SUGGESTION_LICENCES: readonly SuggestionLicence[] = ['ogl', 'cc0', 'cc_by', 'cc_by_sa', 'odbl', 'public_domain', 'unknown', 'other']

export type SuggestionValidation = { ok: true; request: SuggestionRequest } | { ok: false; field: string; reason: string }

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/

function text(value: unknown, field: string, o: { required: boolean; max: number }): { ok: true; value: string | undefined } | { ok: false; field: string; reason: string } {
  if (value === undefined || value === null) return o.required ? { ok: false, field, reason: 'missing' } : { ok: true, value: undefined }
  if (typeof value !== 'string') return { ok: false, field, reason: 'wrong_type' }
  const s = cleanText(value.normalize('NFC'))
  if (CONTROL.test(s)) return { ok: false, field, reason: 'control_char' }
  if (s === '') return o.required ? { ok: false, field, reason: 'bad_length' } : { ok: true, value: undefined }
  if (codePointLength(s) > o.max) return { ok: false, field, reason: 'bad_length' }
  return { ok: true, value: s }
}

/** http or https, a host (with an optional port), no user name or password, no spaces. Core has no URL class to lean on. */
function urlOk(s: string): boolean {
  return /^https?:\/\/[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:\d{1,5})?([/?#]\S*)?$/i.test(s) && !/\s/.test(s)
}

/** The server's rules for a suggestion (api.md 10.1), told before the server has to. Trims text; leaves blank optional fields out. */
export function validateSuggestion(raw: SuggestionRequest): SuggestionValidation {
  if (typeof raw.id !== 'string' || reportIdTime(raw.id) === null) return { ok: false, field: 'id', reason: 'bad_format' }
  const out: SuggestionRequest = { id: raw.id, name: '', covers: '' }
  const name = text(raw.name, 'name', { required: true, max: SUGGESTION_LIMITS.name })
  if (!name.ok) return name
  out.name = name.value as string
  const covers = text(raw.covers, 'covers', { required: true, max: SUGGESTION_LIMITS.covers })
  if (!covers.ok) return covers
  out.covers = covers.value as string
  const url = text(raw.url, 'url', { required: false, max: SUGGESTION_LIMITS.url })
  if (!url.ok) return url
  if (url.value !== undefined) {
    if (!urlOk(url.value)) return { ok: false, field: 'url', reason: 'bad_format' }
    out.url = url.value
  }
  const layer = text(raw.layer, 'layer', { required: false, max: 60 })
  if (!layer.ok) return layer
  if (layer.value !== undefined) out.layer = layer.value
  const size = text(raw.size, 'size', { required: false, max: SUGGESTION_LIMITS.size })
  if (!size.ok) return size
  if (size.value !== undefined) out.size = size.value
  const why = text(raw.why, 'why', { required: false, max: SUGGESTION_LIMITS.why })
  if (!why.ok) return why
  if (why.value !== undefined) out.why = why.value
  if (raw.format !== undefined) {
    if (!SUGGESTION_FORMATS.includes(raw.format)) return { ok: false, field: 'format', reason: 'bad_value' }
    out.format = raw.format
  }
  if (raw.licence !== undefined) {
    if (!SUGGESTION_LICENCES.includes(raw.licence)) return { ok: false, field: 'licence', reason: 'bad_value' }
    out.licence = raw.licence
  }
  for (const flag of ['iRunIt', 'contactOk'] as const) {
    if (raw[flag] === undefined) continue
    if (typeof raw[flag] !== 'boolean') return { ok: false, field: flag, reason: 'wrong_type' }
    out[flag] = raw[flag]
  }
  return { ok: true, request: out }
}

/** What the form holds: every box as text, the two choices as codes. */
export interface SuggestionForm {
  name: string
  url: string
  covers: string
  /** '' (not sure), 'new' (a new kind of place) or a layer key. */
  layer: string
  size: string
  format: SuggestionFormat
  licence: SuggestionLicence
  why: string
  iRunIt: boolean
  contactOk: boolean
}

export function emptySuggestionForm(): SuggestionForm {
  return { name: '', url: '', covers: '', layer: '', size: '', format: 'unknown', licence: 'unknown', why: '', iRunIt: false, contactOk: false }
}

/** The request for a form: boxes left blank are left out, and "not sure" for the layer is no layer. */
export function buildSuggestion(f: SuggestionForm, id: string): SuggestionRequest {
  const req: SuggestionRequest = { id, name: cleanText(f.name), covers: cleanText(f.covers) }
  const url = cleanText(f.url)
  if (url !== '') req.url = url
  if (f.layer !== '') req.layer = f.layer
  const size = cleanText(f.size)
  if (size !== '') req.size = size
  req.format = f.format
  req.licence = f.licence
  const why = cleanText(f.why)
  if (why !== '') req.why = why
  req.iRunIt = f.iRunIt
  req.contactOk = f.contactOk
  return req
}

export type SuggestResult = { ok: true } | { ok: false; status: number; field: string; reason: string }
export type SubmitResult =
  | { state: 'sent' }
  /** Stored; a failure that may pass left it in the queue for the job. */
  | { state: 'queued' }
  | { state: 'invalid'; field: string; reason: string }
  /** The server refused it for good: the screen words the error and the row is failed. */
  | { state: 'refused'; error: ServerError }

export interface SuggestionDeps {
  store: OutboxStore
  api: Pick<ServerApi, 'suggestions'>
  clock: Clock
  log: Pick<AppLog, 'debug' | 'info' | 'warn' | 'error'>
}

export interface SuggestionRun {
  sent: number
  failed: number
}

function errorText(code: string, e: ServerError | undefined, at: number): string {
  const o: Record<string, unknown> = { code, at }
  if (e?.status !== undefined) o.status = e.status
  if (e?.reason !== undefined) o.reason = e.reason
  if (e?.field !== undefined) o.field = e.field
  return JSON.stringify(o)
}

export class SuggestionOutbox {
  private readonly d: SuggestionDeps
  constructor(deps: SuggestionDeps) {
    this.d = deps
  }

  /** Validates and stores a queued row. The same id with the same content again is a no-op; a different content under a used id is refused. */
  async enqueue(req: SuggestionRequest): Promise<SuggestResult> {
    const v = validateSuggestion(req)
    if (!v.ok) return { ok: false, status: 422, field: v.field, reason: v.reason }
    const body = JSON.stringify(v.request)
    try {
      await this.d.store.insertOutbox({ clientId: v.request.id, kind: SUGGESTION_KIND, state: 'queued', createdAt: this.d.clock.now(), body })
    } catch (e) {
      const waiting = (await this.d.store.dueOutbox(this.d.clock.now(), 20)).find((r) => r.clientId === v.request.id)
      if (waiting !== undefined) return waiting.body === body ? { ok: true } : { ok: false, status: 409, field: 'id', reason: 'id_in_use' }
      // Not waiting any more: it was sent, or failed for good, and the row is still there. A different failure is a real one.
      if (e instanceof Error && /unique|constraint/i.test(e.message)) return { ok: true }
      throw e
    }
    return { ok: true }
  }

  /** The form's one tap: stores the suggestion and sends it now. */
  async submit(req: SuggestionRequest): Promise<SubmitResult> {
    const stored = await this.enqueue(req)
    if (!stored.ok) return { state: 'invalid', field: stored.field, reason: stored.reason }
    try {
      const run = await this.drain({ only: req.id })
      if (run.refused) return { state: 'refused', error: run.refused }
      return run.sent > 0 || !(await this.stillQueued(req.id)) ? { state: 'sent' } : { state: 'queued' }
    } catch (e) {
      if (e instanceof ServerError) {
        this.d.log.info('suggestions', `a suggestion is waiting to be sent: ${e.code ?? e.kind}`)
        return { state: 'queued' }
      }
      throw e
    }
  }

  /**
   * Sends every queued suggestion, oldest first, one at a time. A refusal for good fails that row and carries on. Any other
   * failure leaves the row queued and throws the ServerError.
   */
  async sendDue(): Promise<SuggestionRun> {
    const { sent, failed } = await this.drain({})
    return { sent, failed }
  }

  private async drain(o: { only?: string }): Promise<SuggestionRun & { refused?: ServerError }> {
    const run: SuggestionRun & { refused?: ServerError } = { sent: 0, failed: 0 }
    const store = this.d.store
    for (const row of await this.queued()) {
      if (o.only !== undefined && row.clientId !== o.only) continue
      const now = this.d.clock.now()
      let body: SuggestionRequest
      try {
        body = JSON.parse(row.body) as SuggestionRequest
      } catch {
        await store.updateOutbox(row.clientId, { state: 'failed', lastError: errorText('local_corrupt', undefined, now) }, now)
        run.failed++
        continue
      }
      await store.updateOutbox(row.clientId, { attempts: row.attempts + 1 }, now)
      try {
        await this.d.api.suggestions.create(body)
        await store.updateOutbox(row.clientId, { state: 'sent', lastError: null }, this.d.clock.now())
        run.sent++
      } catch (e) {
        const at = this.d.clock.now()
        if (!(e instanceof ServerError)) throw e
        if (e.action === 'permanent') {
          await store.updateOutbox(row.clientId, { state: 'failed', lastError: errorText(e.code ?? e.kind, e, at) }, at)
          run.failed++
          run.refused = e
          this.d.log.info('suggestions', `a suggestion was refused: ${e.code ?? e.kind}${e.reason ? ' ' + e.reason : ''}`)
          continue
        }
        await store.updateOutbox(row.clientId, { lastError: errorText(e.code ?? e.kind, e, at) }, at)
        throw e
      }
    }
    return run
  }

  async pendingCount(): Promise<number> {
    return (await this.queued()).length
  }

  private async queued() {
    return (await this.d.store.dueOutbox(this.d.clock.now(), 20)).filter((r) => r.kind === SUGGESTION_KIND)
  }
  private async stillQueued(id: string): Promise<boolean> {
    return (await this.queued()).some((r) => r.clientId === id)
  }
}

/** The `suggestions` job: sends what is queued. Needs the network and a sign-in. */
export class SuggestionJob implements SyncJob {
  readonly name = 'suggestions'
  readonly needsNetwork = true
  readonly needsSignIn = true
  private readonly outbox: Pick<SuggestionOutbox, 'sendDue' | 'pendingCount'>
  constructor(outbox: Pick<SuggestionOutbox, 'sendDue' | 'pendingCount'>) {
    this.outbox = outbox
  }
  async hasWork(): Promise<boolean> {
    return (await this.outbox.pendingCount()) > 0
  }
  async run(_ctx: SyncJobContext): Promise<JobResult> {
    await this.outbox.sendDue()
    return {}
  }
}
