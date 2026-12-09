import { describe, expect, it } from 'vitest'
import type { GeoHit } from '@rocks/core/ports'
import { FakeGeocoder } from '~/lib/adapters/geocoder/fake'
import { LAYERS, MemoryPlaces, place } from './fixtures'
import { findLocalPlaces, LookupFlow } from './lookup'
import type { LookupState } from './lookup'

const pr3: GeoHit = { kind: 'postcode', label: 'PR3 2NX', lat: 53.9, lon: -2.7 }
const lancaster: GeoHit = { kind: 'place', label: 'Lancaster', lat: 54.05, lon: -2.8 }

function flow(table: Record<string, GeoHit[]> = { 'pr3 2nx': [pr3], lancaster: [lancaster] }) {
  const geo = new FakeGeocoder(table)
  const states: LookupState[] = []
  const picked: GeoHit[] = []
  return { geo, states, picked, flow: new LookupFlow(geo, (s) => states.push(s), (h) => picked.push(h)) }
}

describe('lookup flow', () => {
  it('AU-NEARFLOW-01 typing makes no network call and one lookup makes exactly one [REQ-04][REQ-14]', async () => {
    const { geo, flow: f, states } = flow()
    f.typed()
    f.typed()
    expect(geo.asked).toEqual([])
    await f.lookup('pr3 2nx', false)
    expect(geo.asked).toEqual(['pr3 2nx'])
    expect(states.map((s) => s.status)).toEqual(['looking', 'idle'])
    expect(f.state.hits).toEqual([pr3])
  })

  it('AU-NEARFLOW-02 with pickFirst the first answer is taken as the start point, and none gives the none message [REQ-04]', async () => {
    const a = flow()
    await a.flow.lookup('lancaster', true)
    expect(a.picked).toEqual([lancaster])
    const b = flow()
    await b.flow.lookup('nowhere at all', true)
    expect(b.picked).toEqual([])
    expect(b.flow.state).toEqual({ hits: [], status: 'none' })
  })

  it('AU-NEARFLOW-03 a failed lookup says failed, and typing again clears answers made for the old text [REQ-04]', async () => {
    const { geo, flow: f } = flow()
    geo.setFailing(true)
    await f.lookup('lancaster', false)
    expect(f.state).toEqual({ hits: null, status: 'failed' })
    geo.setFailing(false)
    await f.lookup('lancaster', false)
    expect(f.state.hits).toHaveLength(1)
    f.typed()
    expect(f.state).toEqual({ hits: null, status: 'idle' })
  })

  it('AU-NEARFLOW-04 an answer that arrives after the person typed again is dropped and picks nothing [REQ-04]', async () => {
    const { geo, flow: f, picked } = flow()
    let release: () => void = () => undefined
    geo.gate = new Promise<void>((r) => (release = r))
    const pending = f.lookup('lancaster', true)
    f.typed()
    release()
    await pending
    expect(picked).toEqual([])
    expect(f.state).toEqual({ hits: null, status: 'idle' })
  })
})

describe('local places', () => {
  const rows = [
    place({ id: 'a', name: 'Angel of the North', layer: 0, place: 'Gateshead' }),
    place({ id: 'b', name: 'Angel well', layer: 1 }),
    place({ id: 'c', name: 'Holy well of the Angels', layer: 1, place: 'Kent' }),
    place({ id: 'd', name: 'Rock', layer: 2 }),
  ]

  it('AU-NEARFLOW-05 the places of the map with the text in their name come back shortest first with layer and place, from three characters [REQ-04]', async () => {
    const store = new MemoryPlaces(rows).asStore()
    expect(await findLocalPlaces(store, LAYERS, 'an')).toEqual([])
    const r = await findLocalPlaces(store, LAYERS, 'angel')
    expect(r.map((p) => p.name)).toEqual(['Angel well', 'Angel of the North', 'Holy well of the Angels'])
    expect(r[1]?.sub).toBe('Andy Goldsworthy · Gateshead')
    expect(r[0]?.sub).toBe('Holy wells')
  })

  it('AU-NEARFLOW-06 at most four are offered [REQ-04]', async () => {
    const many = Array.from({ length: 9 }, (_, i) => place({ id: `m${i}`, name: `Angel ${'x'.repeat(i)}`, layer: 0 }))
    const r = await findLocalPlaces(new MemoryPlaces(many).asStore(), LAYERS, 'angel')
    expect(r).toHaveLength(4)
  })

  it('AU-NEARFLOW-07 four are found even when many shorter places match through another field and fill the first answers [REQ-04]', async () => {
    // 60 places named "Rock N" in "Museum Row": short names that match "museum" by their place, not their name.
    const crowd = Array.from({ length: 60 }, (_, i) => place({ id: `r${i}`, name: `Rock ${i}`, layer: 0, place: 'Museum Row' }))
    const named = ['Museum', 'MT Museum', 'The Museum', 'Museum of Rocks', 'Rock Museum Annexe'].map((name, i) => place({ id: `m${i}`, name, layer: 0 }))
    const r = await findLocalPlaces(new MemoryPlaces([...crowd, ...named]).asStore(), LAYERS, 'museum')
    expect(r.map((p) => p.name)).toEqual(['Museum', 'MT Museum', 'The Museum', 'Museum of Rocks'])
  })
})
