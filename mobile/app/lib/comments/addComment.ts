// The way in to Add a comment (comments.md section 2 steps 1 to 5, ux.md S-27 "The way in"): only from the button at the foot
// of the card's Comments section. Signed out, the person is told and taken to sign-in, and carries on after it (I-25); before
// the first comment, and whenever its version rose, the agreement (LAYER.AGREE with the comments words); then the form
// (LAYER.COMMENT) over the card. "Not now" ends it with nothing made. Also the question asked when a typed comment would be
// thrown away, and the card's scroll to its Comments section after Send or from My reports.
import { shallowRef } from 'vue'
import { COMMENT_AGREEMENT_PREF, needsCommentAgreement, type CommentAgreement } from '@rocks/core/comments'
import { LAYER } from '@rocks/core/nav'
import type { Prefs } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import type { AccountAccess } from '~/lib/account/access'
import type { DialogSpec, useUiStore } from '~/stores/ui'

type Ui = Pick<ReturnType<typeof useUiStore>, 'openLayer' | 'toast' | 'has'>

/** The place a comment is about, as the form and its record need it (comments.md 4.2, E45's `place`). */
export interface CommentPlace {
  id: string
  layer: string
  name: string
  /** Degrees; the record keeps 5 decimals. */
  pos: readonly [number, number]
}

export interface AddCommentDeps {
  ui: Ui
  access: Pick<AccountAccess, 'configured' | 'signedIn' | 'requireSignIn' | 'accountId'>
  prefs: Pick<Prefs, 'get'>
}

/** The key of the layers of one place's new comment (the agreement and the form). */
export const commentKey = (placeId: string): string => `comment:${placeId}`

/** Opens the agreement for comments and waits for "I agree" (the agreement) or "Not now" (null). */
export function askCommentAgreement(ui: Ui, placeId: string): Promise<CommentAgreement | null> {
  return new Promise((resolve) => ui.openLayer(LAYER.AGREE, { key: commentKey(placeId), props: { topic: 'comments', onAnswer: resolve } }))
}

/**
 * The kept agreement when it is the signed-in account's and current (review 4, A2: another account's, or one of no account,
 * counts as absent); otherwise asks for it. null: not agreed, nothing is to be made.
 */
export async function ensureCommentAgreement(d: Pick<AddCommentDeps, 'ui' | 'prefs'> & { access: Pick<AccountAccess, 'accountId'> }, placeId: string): Promise<CommentAgreement | null> {
  const kept = await d.prefs.get<unknown>(COMMENT_AGREEMENT_PREF, null)
  if (!needsCommentAgreement(kept, d.access.accountId())) return kept as CommentAgreement
  return askCommentAgreement(d.ui, placeId)
}

// Back on the form with anything typed asks comment_add.discard_* (ux.md S-27 "Closing"). The guard is given when the layer is
// opened, before the form exists, so the form registers here whether anything is typed.
let formEntered: () => boolean = () => false
/** The form tells the guard whether anything is typed. Returns the function that stops it. */
export function registerCommentGuard(entered: () => boolean): () => void {
  formEntered = entered
  return () => {
    if (formEntered === entered) formEntered = () => false
  }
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

/** Opens the form over the card. */
export function openCommentForm(ui: Ui, place: CommentPlace): void {
  ui.openLayer(LAYER.COMMENT, {
    key: commentKey(place.id),
    props: { placeId: place.id, place },
    guard: () => (formEntered() ? 'confirm' : 'ok'),
    guardSpec: { dialog: discardCommentSpec() },
  })
}

/** Starts Add a comment from the card. Resolves once the form is open, or when the person stopped before. */
export async function startAddComment(d: AddCommentDeps, place: CommentPlace): Promise<'open' | 'noserver' | 'signed_out' | 'not_agreed'> {
  if (!d.access.configured.value) return 'noserver'
  if (!d.access.signedIn.value) {
    d.ui.toast(t('comment_add.signin_needed'))
    if (!(await d.access.requireSignIn('comment'))) return 'signed_out'
    // The sign-in screen is a page of its own and closed the place's card. Open it again, under the agreement and the
    // form, so that the person is back on the place whatever they answer and Send lands on the new comment, not on the map.
    if (!d.ui.has(LAYER.CARD, place.id)) d.ui.openLayer(LAYER.CARD, { key: place.id, props: { placeId: place.id } })
  }
  if ((await ensureCommentAgreement(d, place.id)) === null) return 'not_agreed'
  openCommentForm(d.ui, place)
  return 'open'
}

/**
 * Where the card should scroll once it shows a place's Comments section: after Send (to the new comment, by its client id)
 * and from a row of My reports' Comments tab (to the section). The card clears it once done.
 */
export const commentsFocus = shallowRef<{ placeId: string; clientId?: string } | null>(null)
export function focusComments(placeId: string, clientId?: string): void {
  commentsFocus.value = { placeId, ...(clientId !== undefined ? { clientId } : {}) }
}
