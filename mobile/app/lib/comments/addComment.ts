// A new comment (comments.md section 2, ux.md S-27): the agreement before the first one and whenever its version rose
// (LAYER.AGREE with the comments words), the question asked when a typed comment would be thrown away, and the card's scroll
// to its Comments section from My reports. The box itself is a part of the visit flow (LogVisitLayer, useAddComment); a
// comment has no other way in since 28 December 2026.
import { shallowRef } from 'vue'
import { COMMENT_AGREEMENT_PREF, needsCommentAgreement, type CommentAgreement } from '@rocks/core/comments'
import { LAYER } from '@rocks/core/nav'
import type { Prefs } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import type { AccountAccess } from '~/lib/account/access'
import type { DialogSpec, useUiStore } from '~/stores/ui'

type Ui = Pick<ReturnType<typeof useUiStore>, 'openLayer'>

/** The place a comment is about, as its record needs it (comments.md 4.2, E45's `place`). */
export interface CommentPlace {
  id: string
  layer: string
  name: string
  /** Degrees; the record keeps 5 decimals. */
  pos: readonly [number, number]
}

/** The key of the agreement's layer for one place's new comment. */
export const commentKey = (placeId: string): string => `comment:${placeId}`

/** Opens the agreement for comments and waits for "I agree" (the agreement) or "Not now" (null). */
export function askCommentAgreement(ui: Ui, placeId: string): Promise<CommentAgreement | null> {
  return new Promise((resolve) => ui.openLayer(LAYER.AGREE, { key: commentKey(placeId), props: { topic: 'comments', onAnswer: resolve } }))
}

/**
 * The kept agreement when it is the signed-in account's and current (review 4, A2: another account's, or one of no account,
 * counts as absent); otherwise asks for it. null: not agreed, nothing is to be made.
 */
export async function ensureCommentAgreement(d: { ui: Ui; prefs: Pick<Prefs, 'get'>; access: Pick<AccountAccess, 'accountId'> }, placeId: string): Promise<CommentAgreement | null> {
  const kept = await d.prefs.get<unknown>(COMMENT_AGREEMENT_PREF, null)
  if (!needsCommentAgreement(kept, d.access.accountId())) return kept as CommentAgreement
  return askCommentAgreement(d.ui, placeId)
}

/** "Throw this comment away?" */
export function discardCommentSpec(): DialogSpec {
  return {
    title: t('comment_add.discard_title'),
    body: t('comment_add.discard_body'),
    confirmLabel: t('comment_add.discard_drop'),
    cancelLabel: t('comment_add.discard_back'),
    destructive: true,
  }
}

/**
 * Where the card should scroll once it shows a place's Comments section: from a row of My reports' Comments tab, to the
 * section, or to one comment by its client id. The card clears it once done.
 */
export const commentsFocus = shallowRef<{ placeId: string; clientId?: string } | null>(null)
export function focusComments(placeId: string, clientId?: string): void {
  commentsFocus.value = { placeId, ...(clientId !== undefined ? { clientId } : {}) }
}
