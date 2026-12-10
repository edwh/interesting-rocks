// The person's own places as rows (new-places.md section 2 step 6, ux.md S-07 and S-11): in the list's view and near modes,
// merged in by distance with the public places, and on Your places' tab "Added by you", newest first. Each row carries the
// square mini pin, place_mine.badge and the state word. Pure.
import type { NearArea } from '@rocks/core/filters'
import { distanceMetres } from '@rocks/core/geo'
import type { Box, LayerRow, MyPlaceRow } from '@rocks/core/ports'
import { placeStatus, proposalPlaceId, shownPlace } from '@rocks/core/proposals'
import { t } from '@rocks/core/text'
import type { ListPlace } from '~/lib/list/model'
import { ownLook, type OwnLook } from './look'

/** What a list row of one's own place carries besides a place's fields. */
export interface OwnListInfo {
  clientId: string
  /** The state word (place_mine.state.*). */
  stateText: string
  look: OwnLook
  faded: boolean
}

/** The layer idx an own place is listed under; -1 for "I am not sure" or a layer the data does not have. */
export const NO_LAYER_IDX = -1

/**
 * The person's places not yet on the map for everyone that lie in the view (`box`) or within the circle of Places near
 * (`near`, with their distance), as list places: negative row numbers, the `ir-` place id, and `own` set.
 */
export function ownListPlaces(
  rows: readonly MyPlaceRow[],
  layers: readonly LayerRow[],
  area: { box: Box } | { near: NearArea },
): ListPlace[] {
  const out: ListPlace[] = []
  rows.forEach((r, i) => {
    const st = placeStatus(r)
    if (st === null || !st.square) return
    const s = shownPlace(r)
    let distM: number | undefined
    if ('box' in area) {
      const b = area.box
      if (s.lat5 < b.la0 || s.lat5 > b.la1 || s.lon5 < b.lo0 || s.lon5 > b.lo1) return
    } else {
      distM = distanceMetres(area.near.centre, [s.lat5 / 1e5, s.lon5 / 1e5])
      if (!(distM <= area.near.radiusM)) return
    }
    const layer = s.layer === null ? undefined : layers.find((l) => l.key === s.layer)
    out.push({
      n: -(i + 1),
      id: proposalPlaceId(r.clientId),
      layer: layer?.idx ?? NO_LAYER_IDX,
      tier: 2,
      access: 0,
      approx: 0,
      photos: 0,
      lat5: s.lat5,
      lon5: s.lon5,
      name: s.name,
      kind: null,
      grade: null,
      place: null,
      seen: null,
      ...(distM !== undefined ? { distM } : {}),
      own: { clientId: r.clientId, stateText: t(st.word.key, st.word.params), look: ownLook(s.layer, layers), faded: st.look === 'faded' },
    })
  })
  return out
}

/** A row of Your places' tab "Added by you". */
export interface AddedRow {
  /** The place id (`ir-` and the client id): the proposal's own card, or the public card once it is on the map. */
  id: string
  clientId: string
  name: string
  /** The layer's name, or place_mine.layer_none. */
  layerName: string
  stateText: string
  look: OwnLook
  /** Not yet on the map for everyone: the square mini pin. */
  square: boolean
  faded: boolean
}

/** The tab's rows, newest first (the store keeps them so). */
export function addedRows(rows: readonly MyPlaceRow[], layers: readonly LayerRow[]): AddedRow[] {
  const out: AddedRow[] = []
  for (const r of [...rows].sort((a, b) => b.createdAt - a.createdAt || (a.clientId < b.clientId ? 1 : -1))) {
    const st = placeStatus(r)
    if (st === null) continue
    const s = shownPlace(r)
    const layer = s.layer === null ? undefined : layers.find((l) => l.key === s.layer)
    out.push({
      id: proposalPlaceId(r.clientId),
      clientId: r.clientId,
      name: s.name,
      layerName: layer?.name ?? t('place_mine.layer_none'),
      stateText: t(st.word.key, st.word.params),
      look: ownLook(s.layer, layers),
      square: st.square,
      faded: st.look === 'faded',
    })
  }
  return out
}
