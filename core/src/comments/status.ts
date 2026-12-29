// What a person is told about one of their own comments (comments.md sections 2.6, 2.8 and 2.9; ux.md S-08 comment.*, S-27
// comment_add.*; CU-COMMENT-02): one state word for every local state of my_comments and every state the server reports, the
// line that explains a wait, a decision or a failure, the action a failed one offers, and the body Remove asks with. Pure;
// the screens render it.

import { reasonWords } from '../reports/display'
import { parseLastError } from '../reports/outbox'
import { hasText, t, type TextKey, type TextParams } from '../text/text'
import type { MyCommentRow } from '../ports/storage'

/** The states of a row in my_comments (comments.md 3.1). */
export const COMMENT_LOCAL_STATES = ['queued', 'sending', 'sent', 'failed', 'removing'] as const
export type CommentLocalState = (typeof COMMENT_LOCAL_STATES)[number]
/** The states of a comment on the server (comments.md 4.3), as E47 reports them. */
export const COMMENT_SERVER_STATES = ['pending', 'shown', 'accepted', 'rejected', 'removed', 'taken_down', 'expired'] as const
/** The reasons a reviewer chooses from (E51), each with its words comment.reason.<code>. */
export const COMMENT_REASONS = ['personal', 'offensive', 'advert', 'off_topic', 'unsafe', 'copied', 'rules'] as const

export type CommentShown = 'waiting' | 'sending' | 'failed' | 'pending' | 'shown' | 'accepted' | 'rejected' | 'expired' | 'taken_down'

export interface CommentWords {
  key: TextKey
  params: TextParams
}
export interface CommentStatusView {
  shown: CommentShown
  /** The state word (comment.state.*). */
  word: CommentWords
  /** Why it waits, what was decided, or why it failed (comment.explain.*, comment_add.limit.*, comment_add.err.*). */
  explain: CommentWords | null
  /** The failed row's action besides Remove: `send_again` (through the agreement, with a new id) when the rules changed. */
  action: 'send_again' | null
}

export type CommentStatusRow = Pick<MyCommentRow, 'state' | 'serverState' | 'reason' | 'lastError' | 'credit'>

const words = (key: TextKey, params: TextParams = {}): CommentWords => ({ key, params })

/** The words of a reviewer's reason; an unknown one reads as "it breaks the rules for comments". */
export function commentReasonWords(reason: string | null): string {
  const key = `comment.reason.${reason ?? ''}`
  return t((hasText(key) ? key : 'comment.reason.rules') as TextKey)
}

/** Why a queued comment still waits: the day's ten, or twenty waiting to be checked; otherwise it goes when online. */
function waitingExplain(lastError: string | null): CommentWords {
  const e = parseLastError(lastError)
  if (e?.code === 'rate_limited') return words('comment_add.limit.day')
  if (e?.code === 'comment_limit' && e.reason === 'pending') return words('comment_add.limit.pending')
  return words('comment.explain.waiting')
}

/** Why a comment could not be sent, and whether Send again is offered (comments.md 2.9). */
function failedExplain(lastError: string | null): { explain: CommentWords | null; action: 'send_again' | null } {
  const e = parseLastError(lastError)
  if (e === null) return { explain: null, action: null }
  if (e.code === 'agreement_outdated') return { explain: words('comment_agree.changed'), action: 'send_again' }
  if (e.code === 'comment_limit') return { explain: words(e.reason === 'per_place' ? 'comment_add.limit.per_place' : 'comment_add.limit.total'), action: null }
  if (e.code === 'comment_exists') return { explain: words('comment_add.err.exists'), action: null }
  return { explain: words('comment.explain.failed', { reason: reasonWords(e.reason) }), action: null }
}

/**
 * The status of one own comment, or null for one being removed or removed on the server (it has left the card and the list
 * on this phone). `credit` in the accepted line is the name the comment was sent with.
 */
export function commentStatus(row: CommentStatusRow): CommentStatusView | null {
  switch (row.state) {
    case 'queued':
      return { shown: 'waiting', word: words('comment.state.waiting'), explain: waitingExplain(row.lastError), action: null }
    case 'sending':
      return { shown: 'sending', word: words('comment.state.sending'), explain: null, action: null }
    case 'failed': {
      const f = failedExplain(row.lastError)
      return { shown: 'failed', word: words('comment.state.failed'), explain: f.explain, action: f.action }
    }
    case 'removing':
      return null
    default:
      break
  }
  switch (row.serverState) {
    // shown on the place before it is checked (decision I-92); one the server's checks held back stays pending
    case 'shown':
      return { shown: 'shown', word: words('comment.state.shown'), explain: words('comment.explain.shown', { name: row.credit }), action: null }
    case 'accepted':
      return { shown: 'accepted', word: words('comment.state.accepted'), explain: words('comment.explain.accepted', { name: row.credit }), action: null }
    case 'rejected':
      return { shown: 'rejected', word: words('comment.state.rejected'), explain: words('comment.explain.rejected', { reason: commentReasonWords(row.reason) }), action: null }
    case 'expired':
      return { shown: 'expired', word: words('comment.state.expired'), explain: words('comment.explain.expired'), action: null }
    case 'taken_down':
      return { shown: 'taken_down', word: words('comment.state.taken_down'), explain: words('comment.explain.taken_down'), action: null }
    case 'removed':
      return null
    default:
      // sent, and the server's word not yet known (or pending): waiting to be checked
      return { shown: 'pending', word: words('comment.state.pending'), explain: words('comment.explain.pending'), action: null }
  }
}

/**
 * Which body Remove asks with (comments.md 2.8): not sent yet, it only goes from the phone (`comment.remove_unsent`); sent, in
 * any server state, or tried before with its answer possibly lost, it is removed from the server too (`comment.remove_sent`).
 * The same split CommentOutbox.remove makes.
 */
export function commentRemoveBody(row: Pick<MyCommentRow, 'state' | 'attempts'>): TextKey {
  return isUnsent(row) ? 'comment.remove_unsent' : 'comment.remove_sent'
}

/** Never reached the server: failed (refused), or queued and never tried. */
export function isUnsent(row: Pick<MyCommentRow, 'state' | 'attempts'>): boolean {
  return row.state === 'failed' || (row.state === 'queued' && row.attempts === 0)
}

/** The longest first line My reports' Comments tab shows (comments.md 2.6), in code points, before "…". */
export const COMMENT_ROW_CHARS = 80

/** The row's text in My reports' Comments tab: the first line of the comment, at most 80 code points, then "…". */
export function commentFirstLine(text: string): string {
  const lines = text.split('\n')
  const first = lines[0] ?? ''
  const cps = [...first]
  if (cps.length > COMMENT_ROW_CHARS) return `${cps.slice(0, COMMENT_ROW_CHARS).join('').trimEnd()}…`
  return lines.length > 1 && lines.slice(1).some((l) => l.trim() !== '') ? `${first}…` : first
}
