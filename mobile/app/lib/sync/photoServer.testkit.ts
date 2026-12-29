// The photo half of the server as photos.md 6.2 describes it, for the photo outbox tests: E29 (idempotent on the record's id,
// compared by the file's SHA-256: a repeat is 200 with the stored photo, another file under the same id is 409), E30 and E32,
// each photo kept with the bearer that sent it. A switch loses the answer after the photo was stored. Test support only.
import { TransportError } from '@rocks/core/ports'
import type { HttpResponse, UploadRequest } from '@rocks/core/ports'
import type { MyPhotoItem, MyPhotoListResponse, OkResponse } from '@rocks/core/api'
import { ServerError } from '@rocks/core/server'
import type { ServerApi } from '@rocks/core/server'

export interface StoredPhoto {
  id: string
  key: string
  sha256: string
  by: string | null
  placeId: string
  report: string | null
  state: string
  reason: string | null
  createdDay: string
  /** The name it is credited with (E30's credit), when the test gives one. */
  credit?: string
}

const json = (status: number, body: unknown): HttpResponse => ({ status, headers: { 'content-type': 'application/json' }, text: JSON.stringify(body) })

export class FakePhotoServer {
  /** The server has photos switched off: the route is missing, so DELETE answers 404 whatever the id (decision I-79). */
  switchedOff = false
  readonly stored = new Map<string, StoredPhoto>()
  /** The next n uploads are stored, then their answers are lost. */
  loseAnswers = 0
  /** Calls to E30 and E32, in order: "GET /v1/me/photos", "DELETE /v1/photos/<id>". */
  readonly calls: string[] = []
  /** The bearer the API calls (E30, E32) go under. */
  bearer: string | null = 'tok-1'
  /** E30 fails (no connection) when asked for the page of this index (0 the first), once. */
  failMinePage: number | null = null
  private n = 0

  /** E29: the UploadPort's view of POST /v1/photos. */
  upload(r: UploadRequest): HttpResponse {
    const rec = JSON.parse(r.record) as { id: string; sha256: string; place: { id: string }; report?: string; takenDay: string }
    const existing = this.stored.get(rec.id)
    let res: HttpResponse
    if (existing) {
      res = existing.sha256 === rec.sha256 && existing.by === r.token ? json(200, { photo: this.item(existing) }) : json(409, { error: 'id_conflict' })
    } else {
      const p: StoredPhoto = {
        id: rec.id,
        key: `k${String(++this.n).padStart(21, '0')}`,
        sha256: rec.sha256,
        by: r.token,
        placeId: rec.place.id,
        report: rec.report ?? null,
        state: 'pending',
        reason: null,
        createdDay: rec.takenDay,
      }
      this.stored.set(p.id, p)
      res = json(201, { photo: this.item(p) })
    }
    if (this.loseAnswers > 0) {
      this.loseAnswers--
      throw new TransportError('timeout', 'the answer was lost')
    }
    return res
  }

  item(p: StoredPhoto): MyPhotoItem {
    return { id: p.id, key: p.key, placeId: p.placeId, report: p.report, state: p.state, reason: p.reason, createdDay: p.createdDay, ...(p.credit !== undefined ? { credit: p.credit } : {}) }
  }

  /** E30 and E32 as ServerApi methods (the rest of ServerApi is not the outbox's). */
  api(): Pick<ServerApi, 'photos'> {
    return {
      photos: {
        mine: async (o?: { cursor?: string; limit?: number }): Promise<MyPhotoListResponse> => {
          this.calls.push('GET /v1/me/photos')
          const mine = [...this.stored.values()].filter((p) => p.by === this.bearer).reverse()
          const start = Number(o?.cursor ?? 0)
          const limit = o?.limit ?? 50
          if (this.failMinePage !== null && start === this.failMinePage * limit) {
            this.failMinePage = null
            throw new ServerError({ kind: 'unreachable', action: 'backoff', retryable: true, detail: 'no connection' })
          }
          const page = mine.slice(start, start + limit)
          return { photos: page.map((p) => this.item(p)), next: start + limit < mine.length ? String(start + limit) : null }
        },
        remove: async (id: string): Promise<OkResponse> => {
          this.calls.push(`DELETE /v1/photos/${id}`)
          if (this.switchedOff) throw new ServerError({ kind: 'not_found', action: 'permanent', retryable: false, status: 404, code: 'not_found', detail: '404' })
          const p = this.stored.get(id)
          if (!p || p.by !== this.bearer) throw new ServerError({ kind: 'not_found', action: 'permanent', retryable: false, status: 404, code: 'not_found', detail: '404' })
          p.state = 'removed'
          return { ok: true }
        },
        // E33 and E34 are the card's and the viewer's, never the outbox's
        place: async (placeId: string) => {
          this.calls.push(`GET /v1/places/${placeId}/photos`)
          return { photos: [] }
        },
        flag: async (key: string) => {
          this.calls.push(`POST /v1/photos/${key}/flags`)
          return { ok: true }
        },
      },
    }
  }
}
