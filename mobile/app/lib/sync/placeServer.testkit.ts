// The places half of the server as new-places.md 4.2 describes it, for the place outbox tests: E39 (idempotent on the
// record's id, compared by its canonical text: the same id and content from the same account is 200 with the stored one,
// anything else under a stored id is 409 id_conflict), E40 (own proposals, newest first, in pages) and E41 (a pending or
// refused one is deleted, an accepted one released; unknown or another's is 404), each proposal kept with the bearer that
// sent it. A switch loses the answer after the proposal was stored; answers can be scripted. Test support only.
import { TransportError } from '@rocks/core/ports'
import type { MyPlaceItem, MyPlaceListResponse, OkResponse, ProposePlaceResponse } from '@rocks/core/api'
import { canonicalise } from '@rocks/core/reports'
import { ServerError, classifyResponse } from '@rocks/core/server'
import type { ServerApi } from '@rocks/core/server'

export interface StoredPlace {
  id: string
  by: string | null
  text: string
  record: Record<string, unknown>
  state: string
  reason: string | null
  decidedDay: string | null
  final: { layer: string; name: string; pos: { lat: number; lon: number } } | null
  /** Released (I-45): kept with nothing linking it to the sender, never listed. */
  released: boolean
  seq: number
}

export class FakePlaceServer {
  /** The server has places switched off: the route is missing, so DELETE answers 404 whatever the id (decision I-79). */
  switchedOff = false
  readonly stored = new Map<string, StoredPlace>()
  /** The next n proposals are stored, then their answers are lost. */
  loseAnswers = 0
  /** Answers given instead of the next E39 calls, in order (status and body). */
  readonly scripted: { status: number; body: Record<string, unknown>; headers?: Record<string, string> }[] = []
  /** Every call, in order: "POST /v1/places <id>", "GET /v1/me/places", "DELETE /v1/places/<id>". */
  readonly calls: string[] = []
  /** The bearer the calls go under. */
  bearer: string | null = 'tok-a'
  /** E40 page size the server uses at most (to prove the phone reads to the last page). */
  pageMax = 500
  /** The next E40 calls fail with this. */
  failList: ServerError | null = null
  /** Each item carries `agreement: { version }` from its record, as the server does from 0.6.1 (review 4, P4); false: as before. */
  listAgreement = true
  private seq = 0

  item(p: StoredPlace): MyPlaceItem {
    const r = p.record as { layer?: string; name: string; note: string; pos: MyPlaceItem['pos']; fix?: MyPlaceItem['fix']; day: string; agreement?: { version?: number } }
    const version = r.agreement?.version
    return {
      ...(this.listAgreement && typeof version === 'number' ? { agreement: { version } } : {}),
      id: p.id,
      placeId: `ir-${p.id}`,
      state: p.state,
      reason: p.reason,
      layer: r.layer ?? null,
      name: r.name,
      note: r.note,
      pos: r.pos,
      fix: r.fix ?? null,
      day: r.day,
      createdDay: '2026-12-08',
      decidedDay: p.decidedDay,
      final: p.final,
    }
  }

  /** The owner decides (E43), as the review page would. */
  decide(id: string, state: 'accepted' | 'rejected' | 'expired' | 'taken_down' | 'pending', o: { reason?: string; final?: StoredPlace['final'] } = {}): void {
    const p = this.stored.get(id)!
    p.state = state
    p.reason = o.reason ?? null
    p.decidedDay = state === 'pending' ? null : '2026-12-09'
    if (o.final !== undefined) p.final = o.final
  }

  /** A proposal sent from another phone of the bearer's account. */
  storeFromElsewhere(record: Record<string, unknown>, by: string | null = this.bearer): void {
    const id = String(record.id)
    this.stored.set(id, { id, by, text: canonicalise(record), record, state: 'pending', reason: null, decidedDay: null, final: null, released: false, seq: ++this.seq })
  }

  api(): Pick<ServerApi, 'places'> {
    return {
      places: {
        create: async (record: unknown): Promise<ProposePlaceResponse> => {
          const rec = record as Record<string, unknown>
          const id = String(rec.id)
          this.calls.push(`POST /v1/places ${id}`)
          const s = this.scripted.shift()
          if (s !== undefined) throw classifyResponse(s.status, s.headers ?? {}, JSON.stringify(s.body))!
          const text = canonicalise(rec)
          const existing = this.stored.get(id)
          let res: ProposePlaceResponse
          if (existing) {
            if (existing.text !== text || existing.by !== this.bearer) throw classifyResponse(409, {}, JSON.stringify({ error: 'id_conflict' }))!
            res = { place: this.item(existing) }
          } else {
            const p: StoredPlace = { id, by: this.bearer, text, record: rec, state: 'pending', reason: null, decidedDay: null, final: null, released: false, seq: ++this.seq }
            this.stored.set(id, p)
            res = { place: this.item(p) }
          }
          if (this.loseAnswers > 0) {
            this.loseAnswers--
            throw new ServerError({ kind: 'timeout', action: 'backoff', retryable: true, detail: 'the answer was lost' })
          }
          return res
        },
        mine: async (o?: { cursor?: string; limit?: number }): Promise<MyPlaceListResponse> => {
          this.calls.push('GET /v1/me/places')
          if (this.failList !== null) throw this.failList
          const mine = [...this.stored.values()].filter((p) => p.by === this.bearer && !p.released).sort((a, b) => b.seq - a.seq)
          const start = Number(o?.cursor ?? 0)
          const limit = Math.min(o?.limit ?? 50, this.pageMax)
          const page = mine.slice(start, start + limit)
          return { places: page.map((p) => this.item(p)), next: start + limit < mine.length ? String(start + limit) : null }
        },
        remove: async (id: string): Promise<OkResponse> => {
          this.calls.push(`DELETE /v1/places/${id}`)
          if (this.switchedOff) throw new ServerError({ kind: 'not_found', action: 'permanent', retryable: false, status: 404, code: 'not_found', detail: '404' })
          const p = this.stored.get(id)
          if (!p || p.by !== this.bearer || p.released) throw classifyResponse(404, {}, JSON.stringify({ error: 'not_found' }))!
          if (p.state === 'accepted' || p.state === 'taken_down') {
            p.released = true
            p.by = null
          } else {
            this.stored.delete(id)
          }
          return { ok: true }
        },
      },
    }
  }
}

/** A lost connection, for tests that need one thrown by the transport rather than the server. */
export const lostConnection = (): TransportError => new TransportError('unreachable', 'no connection')
