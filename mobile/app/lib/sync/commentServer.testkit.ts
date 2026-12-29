// The comments half of the server as comments.md 4.2 describes it, for the comment outbox tests: E45 (idempotent on the
// record's id, compared by its canonical text: the same id and content from the same account is 200 with the stored item,
// anything else under a stored id is 409 id_conflict), E46 (accepted, not hidden, newest day first, at most 20, `more`),
// E47 (own comments in every state, newest first, in pages; a removed one listed with its text cleared) and E48 (any state
// to removed, text cleared; unknown or another's is 404), each comment kept with the bearer that sent it. A switch loses
// the answer after the comment was stored; answers can be scripted. Test support only.
import type { CommentResponse, MyCommentItem, MyCommentListResponse, PlaceCommentsResponse } from '@rocks/core/api'
import { canonicalise } from '@rocks/core/reports'
import { ServerError, classifyResponse } from '@rocks/core/server'
import type { ServerApi } from '@rocks/core/server'

export interface StoredComment {
  id: string
  key: string
  by: string | null
  /** The same for every comment of one bearer (E33's and E46's author). */
  author: string
  text: string
  record: Record<string, unknown>
  state: string
  reason: string | null
  decidedDay: string | null
  hidden: boolean
  seq: number
}

export class FakeCommentServer {
  /** The server has comments switched off: the route is missing, so DELETE answers 404 whatever the id (decision I-79). */
  switchedOff = false
  readonly stored = new Map<string, StoredComment>()
  /** The next n comments are stored, then their answers are lost. */
  loseAnswers = 0
  /** Answers given instead of the next E45 calls, in order (status and body). */
  readonly scripted: { status: number; body: Record<string, unknown>; headers?: Record<string, string> }[] = []
  /** Every call, in order: "POST /v1/comments <id>", "GET /v1/places/<id>/comments", "GET /v1/me/comments", "DELETE /v1/comments/<id>". */
  readonly calls: string[] = []
  /** The bearer the calls go under. */
  bearer: string | null = 'tok-a'
  /** E47 page size the server uses at most (to prove the phone reads to the last page). */
  pageMax = 500
  /** The next E47 calls fail with this. */
  failList: ServerError | null = null
  /** The next E46 calls fail with these, in order. */
  readonly failPlace: Error[] = []
  private seq = 0

  item(c: StoredComment): MyCommentItem {
    const r = c.record as { place: { id: string; layer: string; name: string }; day: string; credit: string }
    return {
      id: c.id,
      key: c.key,
      placeId: r.place.id,
      place: { name: r.place.name, layer: r.place.layer },
      day: r.day,
      text: c.state === 'removed' ? '' : c.text,
      credit: r.credit,
      state: c.state,
      reason: c.reason,
      createdDay: '2026-12-08',
      decidedDay: c.decidedDay,
    }
  }

  /** The owner decides (E51), as the review page would; `hidden` as three phones' reports would. */
  decide(id: string, state: 'accepted' | 'rejected' | 'expired' | 'taken_down' | 'pending' | 'removed', o: { reason?: string; hidden?: boolean } = {}): void {
    const c = this.stored.get(id)!
    c.state = state
    c.reason = o.reason ?? null
    c.decidedDay = state === 'pending' ? null : '2026-12-09'
    if (o.hidden !== undefined) c.hidden = o.hidden
  }

  /** A comment sent from another phone of `by`'s account (the bearer's by default). */
  storeFromElsewhere(record: Record<string, unknown>, by: string | null = this.bearer): StoredComment {
    const id = String(record.id)
    const c: StoredComment = { id, key: `key-${++this.seq}`, by, author: `author-${by}`, text: String(record.text), record, state: 'pending', reason: null, decidedDay: null, hidden: false, seq: this.seq }
    this.stored.set(id, c)
    return c
  }

  api(): Pick<ServerApi, 'comments'> {
    return {
      comments: {
        create: async (record: unknown): Promise<CommentResponse> => {
          const rec = record as Record<string, unknown>
          const id = String(rec.id)
          this.calls.push(`POST /v1/comments ${id}`)
          const s = this.scripted.shift()
          if (s !== undefined) throw classifyResponse(s.status, s.headers ?? {}, JSON.stringify(s.body))!
          const text = canonicalise(rec)
          const existing = this.stored.get(id)
          let res: CommentResponse
          if (existing) {
            if (canonicalise(existing.record) !== text || existing.by !== this.bearer) throw classifyResponse(409, {}, JSON.stringify({ error: 'id_conflict' }))!
            res = { comment: this.item(existing) }
          } else {
            res = { comment: this.item(this.storeFromElsewhere(rec)) }
          }
          if (this.loseAnswers > 0) {
            this.loseAnswers--
            throw new ServerError({ kind: 'timeout', action: 'backoff', retryable: true, detail: 'the answer was lost' })
          }
          return res
        },
        place: async (placeId: string): Promise<PlaceCommentsResponse> => {
          this.calls.push(`GET /v1/places/${placeId}/comments`)
          const f = this.failPlace.shift()
          if (f !== undefined) throw f
          const shown = [...this.stored.values()]
            .filter((c) => c.state === 'accepted' && !c.hidden && (c.record as { place: { id: string } }).place.id === placeId)
            .sort((a, b) => String((b.record as { day: string }).day).localeCompare(String((a.record as { day: string }).day)) || b.seq - a.seq)
          return {
            comments: shown.slice(0, 20).map((c) => ({ key: c.key, text: c.text, credit: String((c.record as { credit: string }).credit), licence: 'CC-BY-SA-4.0', day: String((c.record as { day: string }).day), author: c.author })),
            more: shown.length > 20,
            day: '2026-12-08',
          }
        },
        mine: async (o?: { cursor?: string; limit?: number }): Promise<MyCommentListResponse> => {
          this.calls.push('GET /v1/me/comments')
          if (this.failList !== null) throw this.failList
          const mine = [...this.stored.values()].filter((c) => c.by === this.bearer).sort((a, b) => b.seq - a.seq)
          const start = Number(o?.cursor ?? 0)
          const limit = Math.min(o?.limit ?? 100, this.pageMax)
          const page = mine.slice(start, start + limit)
          return { comments: page.map((c) => this.item(c)), next: start + limit < mine.length ? String(start + limit) : null }
        },
        remove: async (id: string): Promise<CommentResponse> => {
          this.calls.push(`DELETE /v1/comments/${id}`)
          if (this.switchedOff) throw new ServerError({ kind: 'not_found', action: 'permanent', retryable: false, status: 404, code: 'not_found', detail: '404' })
          const c = this.stored.get(id)
          if (!c || c.by !== this.bearer) throw classifyResponse(404, {}, JSON.stringify({ error: 'not_found' }))!
          c.state = 'removed'
          c.text = ''
          return { comment: this.item(c) }
        },
        flag: async (key: string): Promise<{ ok: true }> => {
          this.calls.push(`POST /v1/comments/${key}/flags`)
          const c = [...this.stored.values()].find((x) => x.key === key)
          if (!c || c.state !== 'accepted') throw classifyResponse(404, {}, JSON.stringify({ error: 'not_found' }))!
          return { ok: true }
        },
      },
    }
  }
}
