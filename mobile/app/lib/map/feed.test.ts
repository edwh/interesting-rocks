import { describe, expect, it } from 'vitest'
import { defaultFilters, setLayerOn } from '@rocks/core/filters'
import type { FilterLayer } from '@rocks/core/filters'
import { MapFeed } from './feed'
import type { FeedInputs } from './feed'
import type { PinFilter } from './protocol'

const layer = (idx: number, key: string): FilterLayer => ({ idx, key, name: key, description: '', family: 'art', defaultOn: true })
const LAYERS = [layer(0, 'a'), layer(1, 'b')]

/** A places store whose answers the test releases by hand. */
function places() {
  const waiting: Array<{ ids: string[]; resolve: (m: Map<string, number>) => void; reject: (e: Error) => void }> = []
  return {
    store: {
      numbersForIds: (ids: readonly string[]) =>
        new Promise<Map<string, number>>((resolve, reject) => waiting.push({ ids: [...ids], resolve, reject })),
    },
    waiting,
    answer(i: number, rows: Record<string, number>) {
      waiting[i]?.resolve(new Map(Object.entries(rows)))
    },
  }
}

function inputs(over: Partial<FeedInputs> = {}): FeedInputs {
  return { filters: defaultFilters(), layers: LAYERS, visitedIds: new Set(), wantedIds: new Set(), near: null, searchRows: null, ...over }
}

function feed(p: ReturnType<typeof places> | null) {
  const published: Array<{ spec: PinFilter; visited: ReadonlySet<number>; wanted: ReadonlySet<number> }> = []
  const errors: unknown[] = []
  const f = new MapFeed({
    places: () => p?.store ?? null,
    publish: (spec, visited, wanted) => published.push({ spec, visited, wanted }),
    onError: (e) => errors.push(e),
  })
  return { f, published, errors }
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

describe('MapFeed', () => {
  it('CU-FEED-01 publishes the filter at once with no marks, without asking the store anything [REQ-04]', async () => {
    const p = places()
    const { f, published } = feed(p)
    await f.update(inputs())
    expect(published).toHaveLength(1)
    expect(published[0]?.spec.layers).toEqual([0, 1])
    expect(p.waiting).toHaveLength(0)
  })

  it('CU-FEED-02 turns visited and wanted ids into rows and publishes them with the filter [REQ-04]', async () => {
    const p = places()
    const { f, published } = feed(p)
    const done = f.update(inputs({ visitedIds: new Set(['a1', 'a2']), wantedIds: new Set(['w1']), filters: { ...defaultFilters(), hideVisited: true } }))
    await flush()
    expect(p.waiting.map((w) => w.ids)).toEqual([['a1', 'a2'], ['w1']])
    p.answer(0, { a1: 30, a2: 10 })
    p.answer(1, { w1: 20 })
    await done
    const last = published.at(-1)
    expect(Array.from(last?.spec.visited ?? [])).toEqual([10, 30])
    expect(Array.from(last?.spec.wanted ?? [])).toEqual([20])
    expect(last?.spec.hideVisited).toBe(true)
    expect([...(last?.visited ?? [])].sort()).toEqual([10, 30])
    expect([...(last?.wanted ?? [])]).toEqual([20])
  })

  it('CU-FEED-03 does not ask the store again when only the layers change, and asks again when the ids change [REQ-04]', async () => {
    const p = places()
    const { f, published } = feed(p)
    const visited = new Set(['a1'])
    const first = f.update(inputs({ visitedIds: visited }))
    await flush()
    p.answer(0, { a1: 5 })
    await first
    await f.update(inputs({ visitedIds: visited, filters: setLayerOn(defaultFilters(), 'b', false) }))
    expect(p.waiting).toHaveLength(1)
    expect(published.at(-1)?.spec.layers).toEqual([0])
    expect(Array.from(published.at(-1)?.spec.visited ?? [])).toEqual([5])
    const second = f.update(inputs({ visitedIds: new Set(['a1', 'a2']) }))
    await flush()
    expect(p.waiting).toHaveLength(2)
    p.answer(1, { a1: 5, a2: 6 })
    await second
    expect(Array.from(published.at(-1)?.spec.visited ?? [])).toEqual([5, 6])
  })

  it('CU-FEED-04 lets the latest update win when answers come back out of order [REQ-04]', async () => {
    const p = places()
    const { f, published } = feed(p)
    const one = f.update(inputs({ visitedIds: new Set(['x']) }))
    await flush()
    const two = f.update(inputs({ visitedIds: new Set(['y']) }))
    await flush()
    p.answer(1, { y: 2 })
    await two
    p.answer(0, { x: 1 })
    await one
    expect(Array.from(published.at(-1)?.spec.visited ?? [])).toEqual([2])
    expect(published.every((x) => !x.visited.has(1))).toBe(true)
  })

  it('CU-FEED-05 publishes without badges, and says so, when the store cannot answer, and asks again at the next change [REQ-04]', async () => {
    const p = places()
    const { f, published, errors } = feed(p)
    const done = f.update(inputs({ visitedIds: new Set(['a']) }))
    await flush()
    p.waiting[0]?.reject(new Error('closed'))
    await done
    expect(errors).toHaveLength(1)
    expect(published.at(-1)?.visited.size).toBe(0)
    const again = f.update(inputs({ visitedIds: new Set(['a']) }))
    await flush()
    expect(p.waiting).toHaveLength(2) // asked again although the ids are the same set
    p.answer(1, { a: 9 })
    await again
    expect([...(published.at(-1)?.visited ?? [])]).toEqual([9])
  })

  it('CU-FEED-06 publishes without badges while there is no places store, and picks them up when there is one [REQ-04]', async () => {
    let store: ReturnType<typeof places> | null = null
    const published: PinFilter[] = []
    const f = new MapFeed({ places: () => store?.store ?? null, publish: (s) => published.push(s), onError: () => undefined })
    await f.update(inputs({ visitedIds: new Set(['a']) }))
    expect(published.at(-1)?.visited.length).toBe(0)
    store = places()
    const s = store
    const done = f.update(inputs({ visitedIds: new Set(['a']) }))
    await flush()
    s.answer(0, { a: 4 })
    await done
    expect(Array.from(published.at(-1)?.visited ?? [])).toEqual([4])
  })

  it('CU-FEED-07 carries the start point and a search result into the filter [REQ-04]', async () => {
    const { f, published } = feed(null)
    await f.update(inputs({ near: { centre: [51.5074, -0.1278], radiusM: 1609.344 }, searchRows: [9, 3] }))
    expect(published[0]?.spec.near).toEqual({ lat5: 5150740, lon5: -12780, radiusM: 1609.344 })
    expect(Array.from(published[0]?.spec.rows ?? [])).toEqual([3, 9])
  })
})
