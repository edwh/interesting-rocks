import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import { FakeGeocoder } from '~/lib/adapters/geocoder/fake'
import { useFiltersStore } from '~/stores/filters'
import { useBrowseStore } from './browse'
import { fakeBrowse, MemoryPlaces, place } from './fixtures'
import { makeKit, mountWith } from './testkit'
import type { Kit } from './testkit'
import { useNear } from './useNear'
import type { ViewMove } from './view'

const pr3 = { kind: 'postcode' as const, label: 'PR3 2NX', detail: 'Wyre', lat: 53.9, lon: -2.7 }
let kit: Kit
let geo: FakeGeocoder
let wrappers: VueWrapper[] = []
beforeEach(() => {
  geo = new FakeGeocoder({ 'pr3 2nx': [pr3] })
  kit = makeKit({ geocoder: geo })
})
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

async function start(o: { position?: [number, number] | null } = {}) {
  const places = new MemoryPlaces([place({ id: 'angel', name: 'Angel of the North', layer: 0, place: 'Gateshead', lat5: 5495000, lon5: -158000 })])
  const fake = fakeBrowse(places, { position: o.position ?? null })
  useBrowseStore().attach(fake.source)
  const filters = useFiltersStore()
  await filters.load()
  const moves: ViewMove[] = []
  const log: string[] = []
  let located = 0
  let api!: ReturnType<typeof useNear>
  const w = mountWith(
    kit,
    defineComponent({
      setup() {
        api = useNear({
          ensureLocation: async () => (located++, true),
          onMove: (m) => (moves.push(m), log.push('move')),
          stopFollowing: () => log.push('stop following'),
          farAway: () => log.push('far'),
        })
        return () => h('div')
      },
    }),
  )
  wrappers.push(w)
  return { api, filters, moves, log, fake, located: () => located }
}

describe('useNear', () => {
  it('AU-NEAR-01 typing offers places of the map from three characters and makes no call to the geocoder [REQ-04][REQ-14]', async () => {
    const { api } = await start()
    await api.onInput('an')
    expect(api.local.value).toEqual([])
    await api.onInput('angel')
    expect(api.local.value.map((p) => p.name)).toEqual(['Angel of the North'])
    expect(api.local.value[0]?.sub).toBe('Andy Goldsworthy · Gateshead')
    expect(geo.asked).toEqual([])
  })

  it('AU-NEAR-02 one explicit lookup makes one call, and pickFirst chooses the answer as the start point and fits its circle [REQ-04]', async () => {
    const { api, filters, moves } = await start()
    api.text.value = 'pr3 2nx'
    api.onLookup({ text: 'pr3 2nx', pickFirst: true })
    await flushPromises()
    expect(geo.asked).toEqual(['pr3 2nx'])
    expect(filters.filters.near).toMatchObject({ mode: 'place', placeLabel: 'PR3 2NX', ll: [53.9, -2.7] })
    expect(api.text.value).toBe('PR3 2NX')
    expect(api.near.value).toEqual({ name: 'PR3 2NX', waiting: false })
    expect(moves).toHaveLength(1)
    expect(moves[0]).toMatchObject({ kind: 'fit', padding: 24 })
  })

  it('AU-NEAR-03 a lookup row chosen shows the answers and picking one sets the start point [REQ-04]', async () => {
    const { api, filters } = await start()
    api.onLookup({ text: 'pr3 2nx', pickFirst: false })
    await flushPromises()
    expect(api.hits.value).toEqual([pr3])
    expect(filters.filters.near.mode).toBe('off')
    api.pick({ kind: 'hit', label: 'PR3 2NX', lat: 53.9, lon: -2.7 })
    expect(filters.filters.near.mode).toBe('place')
    expect(api.hits.value).toBeNull()
  })

  it('AU-NEAR-04 a failed lookup says failed and an empty one says nothing found [REQ-04]', async () => {
    const { api } = await start()
    geo.setFailing(true)
    api.onLookup({ text: 'york', pickFirst: false })
    await flushPromises()
    expect(api.status.value).toBe('failed')
    geo.setFailing(false)
    api.onLookup({ text: 'york', pickFirst: false })
    await flushPromises()
    expect(api.status.value).toBe('none')
  })

  it('AU-NEAR-05 choosing a place of the map keeps its id and label, and My location waits for a position then fits the circle [REQ-04][REQ-06]', async () => {
    const a = await start()
    a.api.pick({ kind: 'place', id: 'angel', label: 'Angel of the North', lat5: 5495000, lon5: -158000 })
    expect(a.filters.filters.near).toMatchObject({ mode: 'place', placeId: 'angel', placeLabel: 'Angel of the North', ll: [54.95, -1.58] })
    const b = await start({ position: null })
    b.api.pick({ kind: 'mine' })
    await flushPromises()
    expect(b.filters.filters.near.mode).toBe('me')
    expect(b.api.near.value).toEqual({ name: t('near.yours'), waiting: true })
    expect(b.located()).toBe(1)
    expect(b.moves).toHaveLength(0)
    const c = await start({ position: [54, -2] })
    c.api.pick({ kind: 'mine' })
    await flushPromises()
    expect(c.api.near.value).toEqual({ name: t('near.yours'), waiting: false })
    expect(c.moves.length).toBeGreaterThan(0)
  })

  it('AU-NEAR-06 the slider changes the step as it moves and refits the map only when it is released [REQ-04]', async () => {
    const { api, filters, moves } = await start()
    api.pick({ kind: 'hit', label: 'PR3 2NX', lat: 53.9, lon: -2.7 })
    moves.length = 0
    api.onStep(8)
    api.onStep(9)
    expect(filters.filters.near.stepIndex).toBe(9)
    expect(moves).toHaveLength(0)
    api.onCommit(9)
    expect(moves).toHaveLength(1)
  })

  it('AU-NEAR-07 clearing empties the field, forgets the start point and keeps the chosen distance [REQ-04]', async () => {
    const { api, filters } = await start()
    api.pick({ kind: 'hit', label: 'PR3 2NX', lat: 53.9, lon: -2.7 })
    api.onStep(2)
    api.onClear()
    expect(api.text.value).toBe('')
    expect(api.near.value).toBeNull()
    expect(filters.filters.near).toEqual({ mode: 'off', stepIndex: 2 })
  })

  it('AU-NEAR-08 a start point restored from storage puts its name in the field [REQ-04]', async () => {
    await kit.prefs.set('ir.filters.v1', { v: 1, near: { mode: 'place', placeLabel: 'PR3 2NX', ll: [53.9, -2.7], stepIndex: 3 } })
    const { api } = await start()
    api.showRestored()
    expect(api.text.value).toBe('PR3 2NX')
  })

  it('AU-NEAR-09 choosing a place or a found address as the start point stops the map following the person before it moves there; My location does not [REQ-04][REQ-06]', async () => {
    const a = await start({ position: [54, -2] })
    a.api.pick({ kind: 'place', id: 'angel', label: 'Angel of the North', lat5: 5495000, lon5: -158000 })
    expect(a.log).toEqual(['stop following', 'move'])
    const b = await start({ position: [54, -2] })
    b.api.pick({ kind: 'hit', label: 'PR3 2NX', lat: 53.9, lon: -2.7 })
    expect(b.log).toEqual(['stop following', 'move'])
    const c = await start({ position: [54, -2] })
    c.api.pick({ kind: 'mine' })
    await flushPromises()
    expect(c.log).not.toContain('stop following')
  })

  it('AU-NEAR-10 My location for a person outside the map\'s area: the note, no start point and so no empty circle, and no move to them [REQ-04][REQ-06]', async () => {
    const a = await start({ position: [40.7128, -74.006] })
    a.api.pick({ kind: 'mine' })
    await flushPromises()
    expect(a.log).toEqual(['far'])
    expect(a.filters.filters.near.mode).toBe('off')
    expect(a.api.near.value).toBeNull()
    expect(a.moves).toEqual([])
    // the position came after the choice: the same, once the far position is known (one screen at a time: they share
    // the stores)
    for (const w of wrappers.splice(0)) w.unmount()
    const b = await start({ position: null })
    b.api.pick({ kind: 'mine' })
    await flushPromises()
    expect(b.filters.filters.near.mode).toBe('me')
    b.fake.state.position = [40.7128, -74.006]
    await flushPromises()
    expect(b.log).toEqual(['far'])
    expect(b.filters.filters.near.mode).toBe('off')
    expect(b.moves).toEqual([])
    // inside the area (Paris is, though it has no places): My location as before
    const c = await start({ position: [48.8566, 2.3522] })
    c.api.pick({ kind: 'mine' })
    await flushPromises()
    expect(c.filters.filters.near.mode).toBe('me')
    expect(c.log).not.toContain('far')
  })
})
