import { describe, expect, it } from 'vitest'
import { reasonWords } from '../reports/display'
import { hasText, t } from '../text/text'
import { PLACE_LOCAL_STATES, PLACE_REASONS, PLACE_SERVER_STATES, changedLine, placeReasonWords, placeStatus, removeBody, shownPlace, type PlaceStatusRow } from './status'

const err = (o: Record<string, unknown>): string => JSON.stringify({ at: 1, ...o })
function row(o: Partial<PlaceStatusRow> = {}): PlaceStatusRow {
  return { state: 'sent', serverState: null, reason: null, lastError: null, onMap: 0, name: 'Harbour wall plaque', layer: 'plaques', lat5: 5412345, lon5: -323456, finalName: null, finalLayer: null, finalLat5: null, finalLon5: null, ...o }
}
const said = (w: { key: string; params: Record<string, string | number> } | null): string | null => (w === null ? null : t(w.key as never, w.params))

describe('the words of a place the person added (new-places.md 2.6, 2.9, 3.4; ux.md S-08)', () => {
  it('CU-PLACE-04 every local state and every server state has its word; one being removed has none; once in the public data it is "on the map" whatever the server said [REQ-23]', () => {
    const seen = new Map<string, string>()
    for (const state of PLACE_LOCAL_STATES) {
      const v = placeStatus(row({ state }))
      if (state === 'removing') {
        expect(v).toBeNull()
        continue
      }
      seen.set(state, v!.shown)
      expect(hasText(v!.word.key), state).toBe(true)
    }
    expect(Object.fromEntries(seen)).toEqual({ queued: 'waiting', sending: 'sending', sent: 'pending', failed: 'failed' })
    for (const serverState of PLACE_SERVER_STATES) {
      const v = placeStatus(row({ serverState, reason: 'exists' }))!
      expect(v.shown, serverState).toBe(serverState)
      expect(v.word.key).toBe(`place_mine.state.${serverState}`)
    }
    expect(said(placeStatus(row({ serverState: 'rejected', reason: 'private' }))!.word)).toBe(t('place_mine.state.rejected', { reason: t('place_mine.reason.private') }))
    expect(said(placeStatus(row({ serverState: 'taken_down', reason: 'copied' }))!.word)).toBe(t('place_mine.state.taken_down', { reason: t('place_mine.reason.copied') }))
    // the data trumps the server: a place in the data is on the map, and its square is not drawn
    for (const serverState of [null, 'pending', 'accepted', 'rejected']) {
      const v = placeStatus(row({ serverState, onMap: 1 }))!
      expect(v, String(serverState)).toMatchObject({ shown: 'on_map', square: false, word: { key: 'place_mine.state.on_map' } })
    }
    expect(placeStatus(row({ onMap: 1, state: 'removing' }))).toBeNull()
    // every other state draws the square: dashed while it waits, plain once accepted, faded once refused
    expect(Object.fromEntries(['queued', 'sending', 'failed'].map((state) => [state, placeStatus(row({ state }))!.look]))).toEqual({ queued: 'waiting', sending: 'waiting', failed: 'faded' })
    expect(Object.fromEntries(PLACE_SERVER_STATES.map((s) => [s, placeStatus(row({ serverState: s }))!.look]))).toEqual({ pending: 'waiting', shown: 'waiting', accepted: 'accepted', rejected: 'faded', expired: 'faded', taken_down: 'faded' })
    expect(PLACE_SERVER_STATES.every((s) => placeStatus(row({ serverState: s }))!.square)).toBe(true)
  })

  it('CU-PLACE-04 every reviewer\'s reason has words, an unknown one reads as the rules; waits and failures say why, and an outdated agreement offers Send again [REQ-23]', () => {
    for (const r of PLACE_REASONS) expect(hasText(`place_mine.reason.${r}`), r).toBe(true)
    expect(placeReasonWords('something_new')).toBe(t('place_mine.reason.rules'))
    expect(placeReasonWords(null)).toBe(t('place_mine.reason.rules'))
    const q = (o: Record<string, unknown> | null) => placeStatus(row({ state: 'queued', lastError: o === null ? null : err(o) }))!
    expect(q(null).explain).toBeNull()
    expect(q({ code: 'timeout' }).explain).toBeNull()
    expect(q({ code: 'rate_limited', status: 429 }).explain!.key).toBe('propose.limit.day')
    expect(q({ code: 'place_limit', status: 409, reason: 'pending' }).explain!.key).toBe('propose.limit.pending')
    const f = (o: Record<string, unknown>) => placeStatus(row({ state: 'failed', lastError: err(o) }))!
    expect(f({ code: 'place_limit', reason: 'total' }).explain!.key).toBe('propose.limit.total')
    expect(f({ code: 'place_exists' }).explain!.key).toBe('propose.err.exists')
    expect(f({ code: 'agreement_outdated' })).toMatchObject({ explain: { key: 'place_agree.changed' }, action: 'send_again' })
    expect(f({ code: 'place_exists' }).action).toBeNull()
    expect(said(f({ code: 'invalid', reason: 'bad_length', field: 'name' }).explain)).toBe(t('propose.err.invalid', { reason: reasonWords('bad_length') }))
    expect(said(f({ code: 'id_conflict' }).explain)).toBe(t('propose.err.invalid', { reason: reasonWords(undefined) }))
  })

  it('CU-PLACE-04 the changed-on-acceptance line names what the owner changed, one, two or three; the final values are what is drawn [REQ-23]', () => {
    expect(changedLine(row())).toBeNull()
    expect(changedLine(row({ finalName: 'Harbour wall plaque', finalLayer: 'plaques', finalLat5: 5412345, finalLon5: -323456 }))).toBeNull()
    expect(said(changedLine(row({ finalName: 'The harbour plaque' })))).toBe(t('place_mine.changed', { what: t('place_mine.changed_name') }))
    expect(said(changedLine(row({ finalLayer: 'artwork', finalLat5: 5412300, finalLon5: -323456 })))).toBe(
      t('place_mine.changed', { what: t('place_mine.and', { first: t('place_mine.changed_layer'), second: t('place_mine.changed_pos') }) }),
    )
    const all = changedLine(row({ finalName: 'X plaque', finalLayer: 'artwork', finalLat5: 5412300, finalLon5: -323400 }))
    expect(said(all)).toBe(t('place_mine.changed', { what: t('place_mine.list', { items: `${t('place_mine.changed_name')}, ${t('place_mine.changed_layer')}`, last: t('place_mine.changed_pos') }) }))
    // a "not sure" proposal given a layer by the owner: the layer changed
    expect(said(changedLine(row({ layer: null, finalLayer: 'plaques' })))).toBe(t('place_mine.changed', { what: t('place_mine.changed_layer') }))
    const accepted = placeStatus(row({ serverState: 'accepted', finalName: 'The harbour plaque' }))!
    expect(accepted.changed!.key).toBe('place_mine.changed')
    expect(shownPlace(row({ finalName: 'The harbour plaque', finalLat5: 5412300, finalLon5: -323400 }))).toEqual({ name: 'The harbour plaque', layer: 'plaques', lat5: 5412300, lon5: -323400 })
    expect(shownPlace(row({ layer: null }))).toEqual({ name: 'Harbour wall plaque', layer: null, lat5: 5412345, lon5: -323456 })
  })

  it('CU-PLACE-04 Remove asks with the body for its state: not sent, sent and not accepted, accepted [REQ-23]', () => {
    expect(removeBody({ state: 'queued', serverState: null, onMap: 0 })).toBe('place_mine.remove_unsent')
    expect(removeBody({ state: 'failed', serverState: null, onMap: 0 })).toBe('place_mine.remove_unsent')
    for (const s of ['pending', 'rejected', 'expired', 'taken_down']) expect(removeBody({ state: 'sent', serverState: s, onMap: 0 }), s).toBe('place_mine.remove_sent')
    expect(removeBody({ state: 'sent', serverState: 'accepted', onMap: 0 })).toBe('place_mine.remove_accepted')
    expect(removeBody({ state: 'sent', serverState: 'pending', onMap: 1 })).toBe('place_mine.remove_accepted')
  })
})
