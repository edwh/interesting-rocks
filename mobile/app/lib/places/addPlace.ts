// The way in to Add a place (new-places.md section 2 steps 1 to 4, ux.md S-26 "The way in"): from the Menu row, the button on
// Your places or the list's line. A copy with no server address says so and nothing else; signed out, the person is told and
// taken to sign-in, and carries on after (I-25); before the first proposal, and whenever its version rose, the agreement
// (LAYER.AGREE with the places words); then pick mode (LAYER.PICK in its new-place mode) places it, and the form
// (LAYER.PROPOSE) opens on that position. "Not now" or Back from pick mode ends it with nothing made.
import { LAYER } from '@rocks/core/nav'
import type { Prefs } from '@rocks/core/ports'
import { PLACE_AGREEMENT_PREF, needsPlaceAgreement, type PlaceAgreement, type ProposalPos } from '@rocks/core/proposals'
import { t } from '@rocks/core/text'
import type { AccountAccess } from '~/lib/account/access'
import type { DialogSpec, useUiStore } from '~/stores/ui'

type Ui = Pick<ReturnType<typeof useUiStore>, 'openLayer' | 'toast'>

/** The key of the layers of one new place (the agreement, pick mode, the form). */
export const NEW_PLACE_KEY = 'new-place'

export interface AddPlaceDeps {
  ui: Ui
  access: Pick<AccountAccess, 'configured' | 'signedIn' | 'requireSignIn' | 'accountId'>
  prefs: Pick<Prefs, 'get'>
}

/** Opens the agreement for places and waits for "I agree" (the agreement) or "Not now" (null). */
export function askPlaceAgreement(ui: Ui): Promise<PlaceAgreement | null> {
  return new Promise((resolve) => ui.openLayer(LAYER.AGREE, { key: NEW_PLACE_KEY, props: { topic: 'places', onAnswer: resolve } }))
}

/**
 * The kept agreement when it is the signed-in account's and current (review 4, A2: another account's, or one of no account,
 * counts as absent); otherwise asks for it. null: not agreed, nothing is to be made.
 */
export async function ensurePlaceAgreement(d: AddPlaceDeps): Promise<PlaceAgreement | null> {
  const kept = await d.prefs.get<unknown>(PLACE_AGREEMENT_PREF, null)
  if (!needsPlaceAgreement(kept, d.access.accountId())) return kept as PlaceAgreement
  return askPlaceAgreement(d.ui)
}

/** Pick mode for a new place; `onPlaced` gets the position chosen (the cross, or the phone's own within 50 m). */
export function pickNewPlace(ui: Ui, onPlaced: (pos: ProposalPos) => void, start?: readonly [number, number]): void {
  ui.openLayer(LAYER.PICK, { key: NEW_PLACE_KEY, props: { mode: 'new', start, onPlaced } })
}

// Back on the form with anything typed asks propose.discard_* (ux.md S-26 "Closing"). The guard is given when the layer is
// opened, before the form exists, so the form registers what it has entered here.
let formEntered: () => boolean = () => false
/** The form tells the guard whether anything is entered. Returns the function that stops it. */
export function registerProposeGuard(entered: () => boolean): () => void {
  formEntered = entered
  return () => {
    if (formEntered === entered) formEntered = () => false
  }
}

/** "Throw this place away?" */
export function discardPlaceSpec(): DialogSpec {
  return {
    title: t('propose.discard_title'),
    body: t('propose.discard_body'),
    confirmLabel: t('propose.discard_drop'),
    cancelLabel: t('propose.discard_back'),
    destructive: true,
  }
}

/** Opens the form on a position placed in pick mode. */
export function openProposeForm(ui: Ui, pos: ProposalPos): void {
  ui.openLayer(LAYER.PROPOSE, {
    key: NEW_PLACE_KEY,
    props: { pos },
    guard: () => (formEntered() ? 'confirm' : 'ok'),
    guardSpec: { dialog: discardPlaceSpec() },
  })
}

/** Starts Add a place. Resolves once pick mode is open ('picking'; the form follows it), or when the person stopped before. */
export async function startAddPlace(d: AddPlaceDeps): Promise<'picking' | 'noserver' | 'signed_out' | 'not_agreed'> {
  if (!d.access.configured.value) {
    d.ui.toast(t('propose.noserver'))
    return 'noserver'
  }
  if (!d.access.signedIn.value) {
    d.ui.toast(t('propose.signin_needed'))
    if (!(await d.access.requireSignIn('place'))) return 'signed_out'
  }
  if ((await ensurePlaceAgreement(d)) === null) return 'not_agreed'
  pickNewPlace(d.ui, (pos) => openProposeForm(d.ui, pos))
  return 'picking'
}
