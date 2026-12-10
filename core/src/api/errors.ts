// The error codes of api.md section 2 and the shape of an error body (decisions I-01).

/** Every `error` code the server may send, with its HTTP status. error-codes.json holds the same table. */
export const API_ERROR_STATUS = {
  bad_request: 400,
  bad_email: 400,
  link_invalid: 400,
  code_invalid: 400,
  invalid_token: 401,
  not_signed_in: 403,
  forbidden: 403,
  not_found: 404,
  method_not_allowed: 405,
  id_conflict: 409,
  cursor_mismatch: 409,
  sync_full: 409,
  too_many_for_place: 409,
  report_limit: 409,
  too_large: 413,
  bad_content_type: 415,
  invalid: 422,
  upgrade_required: 426,
  rate_limited: 429,
  internal: 500,
  mail_failed: 502,
  busy: 503,
  // Photos (docs/app/design/photos.md 6.2).
  photo_limit: 409,
  bad_image: 422,
  agreement_outdated: 422,
  photos_full: 503,
  // New places (docs/app/design/new-places.md 4.4).
  place_limit: 409,
  place_exists: 409,
  // Comments (docs/app/design/comments.md 4.4).
  comment_limit: 409,
  comment_exists: 409,
} as const

export type ApiErrorCode = keyof typeof API_ERROR_STATUS

export function isApiErrorCode(s: unknown): s is ApiErrorCode {
  return typeof s === 'string' && Object.prototype.hasOwnProperty.call(API_ERROR_STATUS, s)
}

/** The body of every non-2xx answer. `message` is for people and may change; clients branch on `error`. */
export interface ApiErrorBody {
  error: string
  message?: string
  /** Dotted path of the offending value; 400 and 422 only. */
  field?: string | null
  /** Short code; 400 and 422 only. */
  reason?: string
  /** 429 and 503; equals the Retry-After header. */
  retryAfterS?: number
}

/** Reads an error body; null when the text is not JSON or has no string `error`. Unknown fields are ignored (D-API-03). */
export function parseErrorBody(text: string): ApiErrorBody | null {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return null
  }
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  if (typeof o.error !== 'string' || o.error === '') return null
  const out: ApiErrorBody = { error: o.error }
  if (typeof o.message === 'string') out.message = o.message
  if (typeof o.field === 'string' || o.field === null) out.field = o.field
  if (typeof o.reason === 'string') out.reason = o.reason
  if (typeof o.retryAfterS === 'number' && Number.isFinite(o.retryAfterS) && o.retryAfterS >= 0) out.retryAfterS = o.retryAfterS
  return out
}

/** The `reason` values the report validator gives (fixtures/reports/README.md). */
export const REPORT_REASONS = [
  'missing',
  'wrong_type',
  'bad_value',
  'bad_format',
  'bad_length',
  'out_of_range',
  'in_future',
  'too_old',
  'duplicate',
  'too_many',
  'too_many_lines',
  'control_char',
  'part_not_allowed',
  'accuracy_required',
  'accuracy_not_allowed',
  'move_too_small',
  'move_too_far',
  'presence_inconsistent',
  'report_version_unsupported',
] as const
export type ReportReason = (typeof REPORT_REASONS)[number]

/** Why a pushed sync row is rejected (api.md section 7). */
export const SYNC_REJECT_REASONS = ['bad_place_id', 'bad_layer', 'bad_day', 'bad_pos', 'bad_at', 'at_in_future', 'bad_kind', 'bad_name'] as const
export type SyncRejectReason = (typeof SYNC_REJECT_REASONS)[number]
