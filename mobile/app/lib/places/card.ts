// The card of a place the person added (MyPlaceCard, ux.md S-08 "Places added through the app", new-places.md 2.6 and 2.8)
// as plain data: the name and layer as shown (the owner's once accepted), the badge, the state line with what explains it and
// what was changed, the day it was added, how it was placed, and the person's note. And the record a failed place is added
// again with by Send again (a new id: a new agreement changes the record). Pure.
import { fmtDate } from '@rocks/core/format'
import { localDay } from '@rocks/core/places'
import type { LayerRow, MyPlaceRow } from '@rocks/core/ports'
import { PLACE_NOTE_PUBLIC_FROM, PLACE_POST_REVIEW_FROM, placeBodyOf, placeStatus, shownPlace, type PlaceAddInput, type PlaceAgreement, type ProposalRecord } from '@rocks/core/proposals'
import { t } from '@rocks/core/text'
import type { ClientPlatform } from '@rocks/core/api'

export interface MyPlaceCardView {
  clientId: string
  name: string
  layerName: string
  /** The layer's colour for the eyebrow's dot; the muted colour for "I am not sure". */
  colour: string
  lat5: number
  lon5: number
  layerKey: string | null
  stateText: string
  explainText: string | null
  changedText: string | null
  action: 'send_again' | null
  addedText: string
  posText: string | null
  note: string | null
  /**
   * Who sees the note, by the rules the place was sent under: published with the place (version 2 or later), or only the
   * person and the checker (version 1); null when the version is not known.
   */
  noteLine: string | null
}

/** The card, or null for a row that is not shown (being removed). */
export function myPlaceCard(row: MyPlaceRow, layers: readonly LayerRow[], offsetMinutes: (ms: number) => number): MyPlaceCardView | null {
  const st = placeStatus(row)
  if (st === null) return null
  const s = shownPlace(row)
  const layer = s.layer === null ? undefined : layers.find((l) => l.key === s.layer)
  const body = placeBodyOf(row)
  const pos = body?.pos
  return {
    clientId: row.clientId,
    name: s.name,
    layerName: layer?.name ?? t('place_mine.layer_none'),
    colour: layer?.color ?? 'var(--muted)',
    lat5: s.lat5,
    lon5: s.lon5,
    layerKey: s.layer,
    stateText: t(st.word.key, st.word.params),
    explainText: st.explain === null ? null : t(st.explain.key, st.explain.params),
    changedText: st.changed === null ? null : t(st.changed.key, st.changed.params),
    action: st.action,
    addedText: t('place_mine.added_on', { date: fmtDate(localDay(row.createdAt, offsetMinutes(row.createdAt)), 'long') }),
    posText: pos === undefined ? null : pos.method === 'gps' ? t('place_mine.pos_gps', { n: pos.accuracyM ?? 0 }) : t('place_mine.pos_map'),
    note: typeof body?.note === 'string' && body.note !== '' ? body.note : null,
    noteLine: noteLineOf(body?.agreement?.version),
  }
}

/**
 * Who sees the note, by the version of the rules the place was sent under (review 4, P4): from version 2 it is published
 * with the place; under version 1 it stayed private; with the version not known (a row learnt from a list that gave none)
 * neither is said.
 */
function noteLineOf(version: unknown): string | null {
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) return null
  if (version >= PLACE_POST_REVIEW_FROM) return t('place_mine.note_public_now')
  return t(version >= PLACE_NOTE_PUBLIC_FROM ? 'place_mine.note_public' : 'place_mine.note_private')
}

/**
 * Send again (new-places.md 2.9): the place as it was sent, with a new id and the agreement just given; null when the
 * record kept on the phone cannot be read back.
 */
export function resendInput(
  row: MyPlaceRow,
  o: { id: string; agreement: PlaceAgreement; client: { app: string; platform: ClientPlatform } },
): PlaceAddInput | null {
  let rec: Partial<ProposalRecord>
  try {
    rec = JSON.parse(row.body) as Partial<ProposalRecord>
  } catch {
    return null
  }
  if (typeof rec.note !== 'string' || rec.pos === undefined || typeof rec.day !== 'string') return null
  return {
    id: o.id,
    layer: row.layer,
    name: row.name,
    note: rec.note,
    pos: rec.pos,
    fix: rec.fix ?? null,
    day: rec.day,
    nearby: Array.isArray(rec.nearby) ? rec.nearby : [],
    dataVersion: rec.dataVersion ?? null,
    agreement: { version: o.agreement.version, atMs: o.agreement.atMs },
    client: o.client,
    alsoVisited: row.markVisited !== null,
  }
}
