// "Already on the map nearby" (new-places.md section 2 step 5, CU-PLACE-03): the places within 150 m of the proposed
// position from the places database (PlacesStore.within: every layer, whatever the filters) and the person's own proposals
// within 150 m, nearest first, at most five. The list the person saw is sent with the proposal as `nearby`.

import { distanceMetres } from '../geo/distance'
import type { MyPlaceRow, PlacesStore } from '../ports/storage'
import { cleanText } from '../reports/text'
import { PROPOSAL_NEARBY_MAX, PROPOSAL_NEARBY_RADIUS_M, proposalPlaceId, type ProposalNearby } from './record'
import { shownPlace } from './status'

/** One row of the form's nearby list. */
export interface NearbyPlace {
  /** The place id: a public place's, or `ir-` and the client id for one of the person's own. */
  id: string
  name: string
  /** The layer key; null for an own proposal marked "I am not sure". */
  layer: string | null
  /** Whole metres, 0 to 150. */
  distM: number
  /** The public row number, for opening its card ("This is the one"); absent for an own proposal. */
  n?: number
  /** Set for one of the person's own proposals (`propose.near_mine`, opens its own card). */
  clientId?: string
}

export type NearbyMine = Pick<MyPlaceRow, 'clientId' | 'state' | 'onMap' | 'name' | 'layer' | 'lat5' | 'lon5' | 'finalName' | 'finalLayer' | 'finalLat5' | 'finalLon5'>

const NAME_MAX = 200
/** The first 200 code points of a name, trimmed: a nearby entry's name is at most that (E39). */
function cut(name: string): string {
  const c = cleanText(name)
  const cps = Array.from(c)
  return cps.length <= NAME_MAX ? c : cleanText(cps.slice(0, NAME_MAX).join(''))
}

/**
 * The places within 150 m of `at`, public and own, nearest first (a tie: public first, then by id), at most five. An own
 * proposal already in the public data (on_map) is the public row and not listed twice; one being removed is not listed.
 */
export async function nearbyPlaces(
  places: Pick<PlacesStore, 'within' | 'info'>,
  at: { lat5: number; lon5: number },
  mine: readonly NearbyMine[],
): Promise<NearbyPlace[]> {
  const keys = new Map(places.info.layers.map((l) => [l.idx, l.key]))
  const out: NearbyPlace[] = []
  for (const r of await places.within(at, PROPOSAL_NEARBY_RADIUS_M, 50)) {
    const layer = keys.get(r.layer)
    if (layer === undefined) continue
    out.push({ id: r.id, name: cut(r.name), layer, distM: Math.min(PROPOSAL_NEARBY_RADIUS_M, Math.max(0, Math.round(r.distM))), n: r.n })
  }
  const here: [number, number] = [at.lat5 / 1e5, at.lon5 / 1e5]
  for (const m of mine) {
    if (m.onMap === 1 || m.state === 'removing') continue
    const s = shownPlace(m)
    const d = distanceMetres(here, [s.lat5 / 1e5, s.lon5 / 1e5])
    if (!(d <= PROPOSAL_NEARBY_RADIUS_M)) continue
    out.push({ id: proposalPlaceId(m.clientId), name: cut(s.name), layer: s.layer, distM: Math.min(PROPOSAL_NEARBY_RADIUS_M, Math.round(d)), clientId: m.clientId })
  }
  out.sort((a, b) => a.distM - b.distM || Number(a.clientId !== undefined) - Number(b.clientId !== undefined) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return out.slice(0, PROPOSAL_NEARBY_MAX)
}

/**
 * The list as sent (E39 `nearby`), in the order shown. An own proposal marked "I am not sure" has no layer key to send
 * (each entry needs one) and is left out of what is sent; the reviewer sees it among `others` anyway.
 */
export function nearbyToSend(list: readonly NearbyPlace[]): ProposalNearby[] {
  const out: ProposalNearby[] = []
  for (const p of list) if (p.layer !== null && p.name !== '') out.push({ id: p.id, name: p.name, layer: p.layer, distM: p.distM })
  return out
}
