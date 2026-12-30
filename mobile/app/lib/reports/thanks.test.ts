import { describe, expect, it } from 'vitest'
import type { Report, ReportPartStatus } from '@rocks/core/api'
import type { PlaceCard } from '@rocks/core/ports'
import type { ReportItem } from './service'
import { addThanked, holds, readThanked, thanksFor, worthAsking } from './thanks'

const card = (o: Partial<PlaceCard['place']> = {}, d: Partial<PlaceCard['detail']> = {}): PlaceCard =>
  ({ place: { access: 2, lat5: 5150730, lon5: -12760, name: 'Mill', kind: null, ...o }, detail: { note: null, year: null, artist: null, about: null, ...d }, photos: [] }) as unknown as PlaceCard

function sent(id: string, placeId: string, parts: ReportPartStatus[], report: Partial<Report> = { access: 'open' }, o: Partial<ReportItem> = {}): ReportItem {
  return { id, kind: 'report', placeId, name: `Name of ${placeId}`, layer: 'mills', at: 1, day: '2026-12-08', status: 'accepted', summary: '', reason: null, report, news: { status: 'active', parts, maps: true }, state: 'sent', ...o }
}
const live = (part: string): ReportPartStatus => ({ part, review: 'accepted', map: 'live' })

describe('thanks for a correction', () => {
  it('AU-THANKS-01 this phone has a correction when its own record says what the report said [REQ-08][REQ-05]', () => {
    expect(holds('access', { access: 'open' }, card({ access: 0 }))).toBe(true)
    expect(holds('access', { access: 'open' }, card())).toBe(false)
    expect(holds('access', { access: 'limited' }, card({ access: 1 }))).toBe(true)
    expect(holds('access', { access: 'restricted' }, card({ access: 1 }))).toBe(true)
    expect(holds('gone', { gone: true }, card({ access: 3 }))).toBe(true)
    expect(holds('gone', { gone: true }, card({ access: 0 }))).toBe(false)
    const position = { lat: 51.50741, lon: -0.12771, method: 'gps' } as Report['position']
    expect(holds('position', { position }, card())).toBe(false)
    expect(holds('position', { position }, card({ lat5: 5150741, lon5: -12771 }))).toBe(true)
    expect(holds('note', { note: 'By the gate.' }, card({}, { note: 'Seen in 2012. Reported 28 December 2026: By the gate.' }))).toBe(true)
    expect(holds('note', { note: 'By the gate.' }, card())).toBe(false)
    const details = [{ field: 'name', text: 'Mill' }, { field: 'year', text: '1790' }, { field: 'other', text: 'x' }] as Report['details']
    expect(holds('detail:0', { details }, card())).toBe(true)
    expect(holds('detail:1', { details }, card({}, { year: '1791' }))).toBe(false)
    expect(holds('detail:1', { details }, card({}, { year: '1790' }))).toBe(true)
    expect(holds('detail:2', { details }, card())).toBe(false)
    expect(holds('detail:9', { details }, card())).toBe(false)
    expect(holds('access', { access: 'open' }, null)).toBe(false)
  })

  it('AU-THANKS-02 each live correction not thanked for yet is named once by its place, under the name the map has; one not on this phone changes the words for all [REQ-08]', async () => {
    const cards: Record<string, PlaceCard> = { a: card({ access: 0, name: 'Old Mill' }), b: card() }
    const of = async (id: string) => cards[id] ?? null
    const a = sent('r1', 'a', [live('access'), { part: 'note', review: 'accepted' }])
    expect(await thanksFor([a], new Set(), of)).toEqual({ places: [{ placeId: 'a', name: 'Old Mill' }], here: true, keys: ['r1:access'] })
    const again = sent('r2', 'a', [live('access')])
    const elsewhere = sent('r3', 'gone-from-phone', [live('access')])
    expect(await thanksFor([a, again, elsewhere], new Set(['r1:access']), of)).toEqual({ places: [{ placeId: 'a', name: 'Old Mill' }, { placeId: 'gone-from-phone', name: 'Name of gone-from-phone' }], here: false, keys: ['r2:access', 'r3:access'] })
    expect(await thanksFor([a], new Set(['r1:access']), of)).toBeNull()
    expect(await thanksFor([sent('r4', 'a', [{ part: 'access', review: 'accepted', map: 'due' }]), sent('r5', 'a', [live('access')], {}, { news: { status: 'withdrawn', parts: [live('access')] } })], new Set(), of)).toBeNull()
  })

  it('AU-THANKS-03 the server is worth asking only while a report that says something waits to be checked or to go on the map, or was last asked about by an older version [REQ-08]', () => {
    expect(worthAsking([])).toBe(false)
    expect(worthAsking([sent('r', 'a', [], { outcome: 'found' }, { news: null })])).toBe(false)
    expect(worthAsking([sent('r', 'a', [], { access: 'open' }, { news: null })])).toBe(true)
    expect(worthAsking([sent('r', 'a', [], { access: 'open' }, { news: null, state: 'queued' })])).toBe(false)
    expect(worthAsking([sent('r', 'a', [{ part: 'access', review: 'pending' }])])).toBe(true)
    expect(worthAsking([sent('r', 'a', [{ part: 'access', review: 'accepted', map: 'due' }])])).toBe(true)
    expect(worthAsking([sent('r', 'a', [live('access')])])).toBe(false)
    expect(worthAsking([sent('r', 'a', [{ part: 'access', review: 'rejected' }])])).toBe(false)
    expect(worthAsking([sent('r', 'a', [], {}, { report: { access: 'open' }, news: { status: 'active', parts: [{ part: 'access', review: 'accepted' }] } })])).toBe(true)
  })

  it('AU-THANKS-04 the list of those thanked for is bounded, and one that cannot be read is empty [REQ-08]', () => {
    expect(readThanked(null)).toEqual([])
    expect(readThanked('{')).toEqual([])
    expect(readThanked('["a",1]')).toEqual(['a'])
    const many = Array.from({ length: 500 }, (_, i) => `k${i}`)
    const kept = JSON.parse(addThanked(many, ['new', 'k499'])) as string[]
    expect(kept).toHaveLength(500)
    expect(kept.at(-1)).toBe('new')
    expect(kept[0]).toBe('k1')
  })
})
