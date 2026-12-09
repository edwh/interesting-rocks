// The first-start offer of nearby alerts (decision I-27, ux.md S-01): after the Welcome sheet, one screen offers
// exploring in the words of the explanation, with "Turn it on" and "Not now". "Not now" is remembered, and the offer
// comes once more, as a small card, the first time the person uses Locate; the menu row stays. Someone who already has
// the app (an install with no record of the offer) meets it once after the update. Pure rules and the stored record;
// the alerts store asks them and opens the screens.
import type { AlertMode, AppLog, Prefs } from '@rocks/core/ports'

export const OFFER_KEY = 'ir.alerts.offer.v1'

/** `new`: never answered (a new install, or one from before the offer). `not_now`: the card at Locate is still due. `done`: never again. */
export type OfferRecord = 'new' | 'not_now' | 'done'

const RECORDS: readonly OfferRecord[] = ['new', 'not_now', 'done']

/** Never throws. Nothing stored is `new`; a value that cannot be read counts as answered, so nobody is asked twice. */
export async function loadOffer(prefs: Prefs, log: Pick<AppLog, 'warn'>): Promise<OfferRecord> {
  try {
    const raw = await prefs.get<unknown>(OFFER_KEY, undefined)
    if (raw === undefined || raw === null) return 'new'
    if (RECORDS.includes(raw as OfferRecord)) return raw as OfferRecord
    log.warn('alerts', 'the record of the alerts offer could not be read; it is not shown again')
    return 'done'
  } catch (e) {
    log.warn('alerts', 'the record of the alerts offer could not be loaded', { error: e instanceof Error ? e.message : String(e) })
    return 'done'
  }
}

export async function saveOffer(prefs: Prefs, r: OfferRecord): Promise<void> {
  await prefs.set(OFFER_KEY, r)
}

/** What the store knows at a moment when the offer could be shown. */
export interface OfferMoment {
  record: OfferRecord
  /** The phone can explore (the plugin said so); without it there is nothing to offer. */
  exploringAvailable: boolean
  mode: AlertMode
  /** The Welcome sheet has been seen (a new install shows it first). */
  welcomeSeen: boolean
  /** Layers open now, the Welcome sheet among them. */
  layers: number
  /** The map is the screen in front. */
  onMap: boolean
  /** A link or a notification opened the app, or a place in it, during this start. */
  fromOutside: boolean
}

/**
 * `wait`: not yet (the Welcome sheet comes first). `offer`: show it now. `skip`: not in this start (asked again at the
 * next one while the record is `new`). `settled`: the person already uses alerts; the offer is never needed.
 */
export type OfferDecision = 'wait' | 'offer' | 'skip' | 'settled'

/** Decided once per start, at the first moment that is not `wait`. */
export function decideOffer(m: OfferMoment): OfferDecision {
  if (m.record !== 'new') return 'skip'
  if (!m.welcomeSeen) return 'wait'
  if (m.mode !== 'off') return 'settled'
  if (!m.exploringAvailable) return 'skip'
  // Never over a place a link or a notification opened, never on top of another layer, and only on the map.
  if (m.fromOutside || m.layers > 0 || !m.onMap) return 'skip'
  return 'offer'
}

/** The small card at the first Locate after "Not now": once, while alerts are still off and the phone can explore. */
export const cardDue = (m: Pick<OfferMoment, 'record' | 'exploringAvailable' | 'mode'>): boolean =>
  m.record === 'not_now' && m.exploringAvailable && m.mode === 'off'
