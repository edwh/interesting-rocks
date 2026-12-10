import { describe, expect, it } from 'vitest'
import { distanceMetres } from '../geo/distance'
import type { LayerRow, NearRow, PlacesStore } from '../ports/storage'
import { nearbyPlaces, nearbyToSend, type NearbyMine } from './nearby'

const AT = { lat5: 5412345, lon5: -323456 }

/** A places database of the given rows: `within` as the real one (every layer, no filters, nearest first, inside the radius). */
function placesOf(rows: { id: string; layer: number; lat5: number; lon5: number; name: string }[]): Pick<PlacesStore, 'within' | 'info'> & { asked: number[] } {
  const asked: number[] = []
  const layers = [
    { idx: 0, key: 'artwork' },
    { idx: 1, key: 'plaques' },
    { idx: 2, key: 'listed' },
  ] as LayerRow[]
  return {
    asked,
    info: { dataVersion: 'v', dataDate: '2026-11-30', contentHash: 'h', schemaVersion: 1, photoBase: '', layers },
    within: async (c, radiusM, limit) => {
      asked.push(radiusM)
      return rows
        .map((r, n): NearRow => ({ n, id: r.id, layer: r.layer, tier: 1, access: 0, approx: 0, photos: 0, lat5: r.lat5, lon5: r.lon5, name: r.name, kind: null, grade: null, place: null, seen: null, distM: distanceMetres([c.lat5 / 1e5, c.lon5 / 1e5], [r.lat5 / 1e5, r.lon5 / 1e5]) }))
        .filter((r) => r.distM <= radiusM)
        .sort((a, b) => a.distM - b.distM)
        .slice(0, limit)
    },
  }
}

/** A point `m` metres north of AT (1e-5 degree of latitude is about 1.11 m). */
const north = (m: number): { lat5: number; lon5: number } => ({ lat5: AT.lat5 + Math.round(m / 1.11195), lon5: AT.lon5 })

function mine(clientId: string, m: number, o: Partial<NearbyMine> = {}): NearbyMine {
  const p = north(m)
  return { clientId, state: 'sent', onMap: 0, name: `Mine ${clientId}`, layer: 'plaques', lat5: p.lat5, lon5: p.lon5, finalName: null, finalLayer: null, finalLat5: null, finalLon5: null, ...o }
}

describe('"Already on the map nearby" (new-places.md section 2 step 5)', () => {
  it('CU-PLACE-03 within 150 m, every layer whatever the filters (a closed one too), own proposals merged in, nearest first, at most five [REQ-23]', async () => {
    const places = placesOf([
      { id: 'artwork-88', layer: 0, ...north(64), name: 'Seal on the slipway' },
      { id: 'listed-7', layer: 2, ...north(10), name: 'Harbour office' },
      { id: 'plaques-1', layer: 1, ...north(149), name: 'Plaque 1' },
      { id: 'plaques-2', layer: 1, ...north(152), name: 'Too far' },
      { id: 'plaques-3', layer: 1, ...north(120), name: 'Plaque 3' },
    ])
    const own = [mine('0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e5f', 30), mine('0193f0c2-7b1e-7c3a-9d4e-000000000002', 200)]
    const list = await nearbyPlaces(places, AT, own)
    expect(places.asked).toEqual([150])
    expect(list.map((p) => p.id)).toEqual(['listed-7', 'ir-0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e5f', 'artwork-88', 'plaques-3', 'plaques-1'])
    expect(list.map((p) => p.distM)).toEqual([10, 30, 64, 120, 149])
    expect(list[0]).toMatchObject({ name: 'Harbour office', layer: 'listed', n: 1 })
    expect(list[1]).toMatchObject({ name: 'Mine 0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e5f', layer: 'plaques', clientId: '0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e5f' })
    expect(list.every((p) => Number.isInteger(p.distM))).toBe(true)
    // a sixth within reach: the farthest goes
    const more = await nearbyPlaces(places, AT, [...own, mine('0193f0c2-7b1e-7c3a-9d4e-000000000003', 50)])
    expect(more).toHaveLength(5)
    expect(more.map((p) => p.distM)).toEqual([10, 30, 50, 64, 120])
  })

  it('CU-PLACE-03 an own proposal already in the public data, or being removed, is not listed twice; the owner\'s final position and name are used; none nearby is an empty list [REQ-23]', async () => {
    const id = '0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e5f'
    const places = placesOf([{ id: `ir-${id}`, layer: 1, ...north(40), name: 'Harbour wall plaque' }])
    const list = await nearbyPlaces(places, AT, [mine(id, 40, { onMap: 1 }), mine('0193f0c2-7b1e-7c3a-9d4e-000000000009', 20, { state: 'removing' })])
    expect(list.map((p) => p.id)).toEqual([`ir-${id}`])
    expect(list[0]!.clientId).toBeUndefined()
    // accepted with a corrected name and moved 100 m: listed where the owner put it, under the owner's name
    const moved = north(100)
    const acc = await nearbyPlaces(placesOf([]), AT, [mine(id, 400, { finalName: 'The harbour plaque', finalLat5: moved.lat5, finalLon5: moved.lon5 })])
    expect(acc).toMatchObject([{ name: 'The harbour plaque', distM: 100 }])
    expect(await nearbyPlaces(placesOf([]), AT, [])).toEqual([])
  })

  it('CU-PLACE-03 what is sent is the list shown, in its order, without an own proposal of no layer; names cut to 200 characters [REQ-23]', async () => {
    const long = 'Stone '.repeat(50)
    const places = placesOf([{ id: 'artwork-88', layer: 0, ...north(64), name: long }])
    const list = await nearbyPlaces(places, AT, [mine('0193f0c2-7b1e-7c3a-9d4e-5a1b2c3d4e5f', 30, { layer: null })])
    expect(list.map((p) => p.layer)).toEqual([null, 'artwork'])
    const sent = nearbyToSend(list)
    expect(sent).toEqual([{ id: 'artwork-88', name: Array.from(long).slice(0, 200).join('').trim(), layer: 'artwork', distM: 64 }])
    expect(Array.from(sent[0]!.name).length).toBeLessThanOrEqual(200)
  })
})
