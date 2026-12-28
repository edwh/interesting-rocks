// ServerApi: one typed method per endpoint of api.md over ServerClient (names settle N-API-02). Callers handle
// ServerError; nothing here retries.

import type {
  ApproveResponse,
  CommentFlagRequest,
  CommentResponse,
  CreateReportResponse,
  DeleteAccountResponse,
  DeletionRequestResponse,
  DevicesResponse,
  HealthResponse,
  AppVersionResponse,
  MeResponse,
  MyCommentListResponse,
  MyPhotoListResponse,
  MyPlaceListResponse,
  OkResponse,
  ProposePlaceResponse,
  PhotoFlagRequest,
  PlaceCommentsResponse,
  PlacePhotosResponse,
  PollResponse,
  RegisterDeviceRequest,
  RegisterDeviceResponse,
  Report,
  ReportListResponse,
  ReportSummary,
  ShareVisitRequest,
  ShareVisitResponse,
  SignInStartResponse,
  StatusChangesResponse,
  StatusResponse,
  StoredReport,
  SuggestionListResponse,
  SuggestionRequest,
  SuggestionResponse,
  SyncRequest,
  SyncResponse,
} from '../api/types'
import { POLL_TIMEOUT_MS, type ServerClient } from './client'
import { ServerError } from './error'

export interface ServerApi {
  health(): Promise<HealthResponse>
  /** E53: never refused, sends no token. */
  appVersion(): Promise<AppVersionResponse>
  devices: { register(req: RegisterDeviceRequest): Promise<RegisterDeviceResponse> }
  me(): Promise<MeResponse>
  signIn: {
    start(email: string): Promise<SignInStartResponse>
    poll(request: string): Promise<PollResponse>
    /** asDevice false sends no bearer, as for a link opened by someone else. */
    approve(link: string, o?: { asDevice?: boolean }): Promise<ApproveResponse>
    signOut(): Promise<OkResponse>
  }
  account: {
    devices(): Promise<DevicesResponse>
    signOutDevice(deviceId: string): Promise<OkResponse>
    requestDeletion(): Promise<DeletionRequestResponse>
    deleteAccount(code: string): Promise<DeleteAccountResponse>
  }
  sync(req: SyncRequest): Promise<SyncResponse>
  reports: {
    /** 201 or 200; both are success (idempotent on the id). */
    create(report: Report): Promise<CreateReportResponse>
    list(o?: { cursor?: string; limit?: number; place?: string }): Promise<ReportListResponse>
    get(id: string): Promise<StoredReport>
    withdraw(id: string): Promise<StoredReport | ReportSummary>
  }
  status(ids: readonly string[]): Promise<StatusResponse>
  statusChanges(o?: { since?: string; limit?: number }): Promise<StatusChangesResponse>
  suggestions: {
    create(req: SuggestionRequest): Promise<SuggestionResponse>
    list(): Promise<SuggestionListResponse>
  }
  visits: {
    /** E54: the address of the visit's page, the same one each time. 404: the server has no page for that place. */
    share(req: ShareVisitRequest): Promise<ShareVisitResponse>
  }
  /** The person's own photos (photos.md 6.2). The upload itself (E29) is multipart and goes through UploadPort. */
  photos: {
    /** E30: own photos in every state, newest first. */
    mine(o?: { cursor?: string; limit?: number; place?: string }): Promise<MyPhotoListResponse>
    /** E32: the author removes one; idempotent (an unknown id is 404, which the caller takes as done). */
    remove(id: string): Promise<OkResponse>
    /** E33: the place's accepted photos, any device. */
    place(placeId: string): Promise<PlacePhotosResponse>
    /** E34: a report of a photo, any device, signed in or not; a repeat is 200; a key that is not an accepted photo is 404. */
    flag(key: string, body: PhotoFlagRequest): Promise<OkResponse>
  }
  /** The places the person proposes (new-places.md 4.2). 404 while the server has places switched off. */
  places: {
    /** E39: the record (its id is the idempotency key); the same id and content again is 200 with the stored one. */
    create(record: unknown): Promise<ProposePlaceResponse>
    /** E40: own proposals in every state, newest first. */
    mine(o?: { cursor?: string; limit?: number }): Promise<MyPlaceListResponse>
    /** E41: the sender removes one; idempotent (an unknown id is 404, which the caller takes as done). */
    remove(id: string): Promise<OkResponse>
  }
  /** Comments on a place (comments.md 4.2). 404 while the server has comments switched off. */
  comments: {
    /** E45: the record (its id is the idempotency key); the same id and content again is 200 with the stored one. */
    create(record: unknown): Promise<CommentResponse>
    /** E46: the place's accepted comments, any device, newest day first, at most 20. */
    place(placeId: string): Promise<PlaceCommentsResponse>
    /** E47: own comments in every state, newest first. */
    mine(o?: { cursor?: string; limit?: number }): Promise<MyCommentListResponse>
    /** E48: the writer removes one, in any state; idempotent (an unknown id is 404, which the caller takes as done). */
    remove(id: string): Promise<CommentResponse>
    /** E49: a report of a comment, any device, signed in or not; a repeat is 200; a key that is not an accepted comment is 404. */
    flag(key: string, body: CommentFlagRequest): Promise<OkResponse>
  }
}

const enc = encodeURIComponent

function query(pairs: [string, string | number | undefined][]): string {
  const parts = pairs.filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${enc(String(v))}`)
  return parts.length ? `?${parts.join('&')}` : ''
}

export function createServerApi(c: ServerClient): ServerApi {
  return {
    health: () => c.request({ method: 'GET', path: '/v1/health' }),
    appVersion: () => c.request({ method: 'GET', path: '/v1/app-version', auth: 'none' }),
    devices: { register: (req) => c.request({ method: 'POST', path: '/v1/devices', body: req, auth: 'none' }) },
    me: () => c.request({ method: 'GET', path: '/v1/me' }),
    signIn: {
      start: (email) => c.request({ method: 'POST', path: '/v1/auth/start', body: { email } }),
      poll: (request) => c.request({ method: 'GET', path: `/v1/auth/poll/${enc(request)}`, timeoutMs: POLL_TIMEOUT_MS }),
      approve: (link, o) => c.request({ method: 'POST', path: '/v1/auth/approve', body: { link }, auth: o?.asDevice === false ? 'none' : 'device' }),
      signOut: () => c.request({ method: 'POST', path: '/v1/auth/signout' }),
    },
    account: {
      devices: () => c.request({ method: 'GET', path: '/v1/me/devices' }),
      signOutDevice: (id) => c.request({ method: 'POST', path: `/v1/me/devices/${enc(id)}/signout` }),
      requestDeletion: () => c.request({ method: 'POST', path: '/v1/me/deletion' }),
      deleteAccount: (code) => c.request({ method: 'POST', path: '/v1/me/delete', body: { code } }),
    },
    sync: (req) => c.request({ method: 'POST', path: '/v1/sync', body: req }),
    reports: {
      create: (report) => c.request({ method: 'POST', path: '/v1/reports', body: report }),
      list: (o) => c.request({ method: 'GET', path: `/v1/reports${query([['cursor', o?.cursor], ['limit', o?.limit], ['place', o?.place]])}` }),
      get: (id) => c.request({ method: 'GET', path: `/v1/reports/${enc(id)}` }),
      withdraw: (id) => c.request({ method: 'DELETE', path: `/v1/reports/${enc(id)}` }),
    },
    async status(ids) {
      if (ids.length < 1 || ids.length > 100) {
        throw new ServerError({ kind: 'invalid', action: 'permanent', retryable: false, detail: 'status takes 1 to 100 ids' })
      }
      return c.request({ method: 'GET', path: `/v1/status?ids=${ids.map(enc).join(',')}` })
    },
    statusChanges: (o) => c.request({ method: 'GET', path: `/v1/status/changes${query([['since', o?.since], ['limit', o?.limit]])}` }),
    suggestions: {
      create: (req) => c.request({ method: 'POST', path: '/v1/suggestions', body: req }),
      list: () => c.request({ method: 'GET', path: '/v1/suggestions' }),
    },
    visits: { share: (req) => c.request({ method: 'POST', path: '/v1/visits/share', body: req }) },
    photos: {
      mine: (o) => c.request({ method: 'GET', path: `/v1/me/photos${query([['cursor', o?.cursor], ['limit', o?.limit], ['place', o?.place]])}` }),
      remove: (id) => c.request({ method: 'DELETE', path: `/v1/photos/${enc(id)}` }),
      place: (placeId) => c.request({ method: 'GET', path: `/v1/places/${enc(placeId)}/photos` }),
      flag: (key, body) => c.request({ method: 'POST', path: `/v1/photos/${enc(key)}/flags`, body }),
    },
    places: {
      create: (record) => c.request({ method: 'POST', path: '/v1/places', body: record }),
      mine: (o) => c.request({ method: 'GET', path: `/v1/me/places${query([['cursor', o?.cursor], ['limit', o?.limit]])}` }),
      remove: (id) => c.request({ method: 'DELETE', path: `/v1/places/${enc(id)}` }),
    },
    comments: {
      create: (record) => c.request({ method: 'POST', path: '/v1/comments', body: record }),
      place: (placeId) => c.request({ method: 'GET', path: `/v1/places/${enc(placeId)}/comments` }),
      mine: (o) => c.request({ method: 'GET', path: `/v1/me/comments${query([['cursor', o?.cursor], ['limit', o?.limit]])}` }),
      remove: (id) => c.request({ method: 'DELETE', path: `/v1/comments/${enc(id)}` }),
      flag: (key, body) => c.request({ method: 'POST', path: `/v1/comments/${enc(key)}/flags`, body }),
    },
  }
}
