import { describe, expect, it } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { flushPromises } from '@vue/test-utils'
import type { Fix, NearRow, PlaceFilter, PlaceRow } from '@rocks/core/ports'
import { useArrivals } from './useArrivals'

const M = 111_195
const row = (id: string, north: number): PlaceRow => ({ n: 1, id, layer: 1, tier: 1, access: 0, approx: 0, photos: 0, lat5: Math.round((53.9 + north / M) * 1e5), lon5: -260000, name: id, kind: null, grade: null, place: null, seen: null })
const at = (north: number): Fix => ({ lat: 53.9 + north / M, lon: -2.6, accuracyM: 8, atMs: 1 }) as Fix

function setup(places: PlaceRow[]) {
  const exploring = ref(true)
  const clear = ref(true)
  const fix = shallowRef<Fix | null>(null)
  const filter = shallowRef<PlaceFilter>({})
  const visited = new Set<string>()
  const opened: string[] = []
  const errors: unknown[] = []
  let reads = 0
  let fail = false
  const store = {
    nearest: async (p: { lat5: number; lon5: number }): Promise<NearRow[]> => {
      reads++
      if (fail) throw new Error('closed')
      return places.map((r) => ({ ...r, distM: (Math.abs(r.lat5 - p.lat5) / 1e5) * M })).sort((a, b) => a.distM - b.distM)
    },
  }
  const scope = effectScope()
  const arrivals = scope.run(() =>
    useArrivals({
      exploring: () => exploring.value, clear: () => clear.value, fix: () => fix.value, places: () => store, filter: () => filter.value,
      wanted: (p) => !visited.has(p.id), open: (id) => void opened.push(id), failed: (e) => void errors.push(e),
    }),
  )!
  const go = async (north: number): Promise<void> => {
    fix.value = at(north)
    await nextTick()
    await flushPromises()
  }
  return { exploring, clear, fix, filter, visited, opened, errors, arrivals, go, reads: () => reads, failing: (on: boolean) => void (fail = on), stop: () => scope.stop() }
}

describe('a place\'s card opening by itself (ux.md S-03 "At a place")', () => {
  it('AU-ARRIVE-05 walking up to a place opens it once; the places are read again only every 25 m or so [REQ-12]', async () => {
    const s = setup([row('stone', 0)])
    for (const north of [90, 80, 70, 60, 50, 40, 30]) await s.go(north)
    expect(s.opened).toEqual([])
    await s.go(20)
    expect(s.opened).toEqual(['stone'])
    s.arrivals.opened(row('stone', 0))
    for (const north of [10, 5, 0, 5]) await s.go(north)
    expect(s.opened).toEqual(['stone'])
    expect(s.reads()).toBeLessThanOrEqual(5)
    s.stop()
  })

  it('AU-ARRIVE-06 not while exploring is off or something is open over the map; as soon as both are right, where the person stands [REQ-12]', async () => {
    const s = setup([row('stone', 0)])
    s.exploring.value = false
    await s.go(5)
    expect([s.opened, s.reads()]).toEqual([[], 0])
    s.clear.value = false
    s.exploring.value = true
    await flushPromises()
    expect(s.opened).toEqual([])
    s.clear.value = true
    await nextTick()
    await flushPromises()
    expect(s.opened).toEqual(['stone'])
    s.stop()
  })

  it('AU-ARRIVE-07 not a visited or filtered place; new filters read the places again; a database that fails is said and tried again [REQ-12]', async () => {
    const s = setup([row('stone', 0)])
    s.visited.add('stone')
    await s.go(5)
    expect(s.opened).toEqual([])
    const before = s.reads()
    s.visited.delete('stone')
    s.filter.value = { minTier: 1 } as unknown as PlaceFilter
    await nextTick()
    await flushPromises()
    expect(s.reads()).toBe(before + 1)
    expect(s.opened).toEqual(['stone'])
    s.stop()

    const f = setup([row('stone', 0)])
    f.failing(true)
    await f.go(5)
    expect(f.errors).toHaveLength(1)
    f.failing(false)
    await f.go(6)
    expect(f.opened).toEqual(['stone'])
    f.stop()
  })
})
