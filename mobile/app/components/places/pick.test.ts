// Pick mode for a new place (new-places.md section 2 step 4, ux.md S-12 and S-26): the cross with pick.new_text, Use this
// position refused outside the map's box (pick.out_of_area), Use my position only with a fix of 50 m or better. CT-PLACE-02.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import type { Fix } from '@rocks/core/ports'
import type { ProposalPos } from '@rocks/core/proposals'
import { t } from '@rocks/core/text'
import { makeStoreEnv, type StoreEnv } from '~/lib/reports/storeKit'
import { useLocationStore } from '~/stores/location'
import { useMapStore } from '~/stores/map'
import PickPositionBar from '~/components/report/PickPositionBar.vue'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

function show(env: StoreEnv, placed: ProposalPos[], start?: readonly [number, number]): VueWrapper {
  const w = mount(PickPositionBar, { props: { mode: 'new', start, onPlaced: (p: ProposalPos) => placed.push(p) }, attachTo: document.body, global: env.global })
  wrappers.push(w)
  return w
}
const moveTo = (c: [number, number]): void => useMapStore().reportMove({ centre: c, zoom: 17, box: { la0: 0, la1: 0, lo0: 0, lo1: 0 } })
function giveFix(env: StoreEnv, o: Partial<Fix> = {}): void {
  const loc = useLocationStore()
  loc.state = { ...loc.state, fix: { lat: 54.451234, lon: -2.998716, accuracyM: 8, atMs: env.fakes.clock.now(), ...o } }
}
function flights(): [number, number, number][] {
  const out: [number, number, number][] = []
  useMapStore().bind({ flyTo: (p, z) => out.push([p[0], p[1], z]), fit: () => undefined, zoomBy: () => undefined, reveal: () => undefined })
  return out
}

describe('pick mode for a new place (CT-PLACE-02)', () => {
  it('CT-PLACE-02 the bar says to move the cross onto the place, with no distance from a pin, and the cross gives a position placed by hand [REQ-23]', async () => {
    const env = await makeStoreEnv({ places: true })
    const placed: ProposalPos[] = []
    const w = show(env, placed)
    moveTo([54.4512345, -2.9987161])
    await w.vm.$nextTick()
    expect(w.get('[data-testid=pick-text]').text()).toBe(t('pick.new_text'))
    expect(w.find('[data-testid=pick-moved]').exists()).toBe(false)
    expect(w.find('[data-testid=pick-warning]').exists()).toBe(false)
    await w.get('[data-testid=pick-use]').trigger('click')
    expect(placed).toEqual([{ lat: 54.45123, lon: -2.99872, method: 'map' }])
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('CT-PLACE-02 outside Britain and Ireland the bar says so and Use this position is refused [REQ-23]', async () => {
    const env = await makeStoreEnv({ places: true })
    const placed: ProposalPos[] = []
    const w = show(env, placed)
    moveTo([48.8566, 2.3522])
    await w.vm.$nextTick()
    expect(w.get('[data-testid=pick-warning]').text()).toBe(t('pick.out_of_area'))
    expect(w.get('[data-testid=pick-use]').attributes('disabled')).toBeDefined()
    await w.get('[data-testid=pick-use]').trigger('click')
    expect(placed).toEqual([])
    moveTo([54.45, -2.99])
    await w.vm.$nextTick()
    expect(w.find('[data-testid=pick-warning]').exists()).toBe(false)
    expect(w.get('[data-testid=pick-use]').attributes('disabled')).toBeUndefined()
  })

  it('CT-PLACE-02 Use my position needs a fix of 50 m or better: rougher, it says so and places nothing [REQ-23]', async () => {
    const env = await makeStoreEnv({ places: true })
    const placed: ProposalPos[] = []
    const w = show(env, placed)
    moveTo([54.45, -2.99])
    expect(w.get('[data-testid=pick-mine]').attributes('disabled')).toBeDefined()
    giveFix(env, { accuracyM: 60 })
    await w.vm.$nextTick()
    expect(w.get('[data-testid=pick-mine]').text()).toBe(t('log.position.use_mine', { n: 60 }))
    await w.get('[data-testid=pick-mine]').trigger('click')
    expect(w.get('[data-testid=pick-warning]').text()).toBe(t('log.position.rough', { n: 60 }))
    expect(placed).toEqual([])
    expect(w.emitted('close')).toBeUndefined()
  })

  it('CT-PLACE-02 Use my position with a good fix gives a position by GPS with its accuracy, rounded up [REQ-23]', async () => {
    const env = await makeStoreEnv({ places: true })
    const placed: ProposalPos[] = []
    const w = show(env, placed)
    giveFix(env, { accuracyM: 12.2 })
    await w.vm.$nextTick()
    await w.get('[data-testid=pick-mine]').trigger('click')
    expect(placed).toEqual([{ lat: 54.45123, lon: -2.99872, method: 'gps', accuracyM: 13 }])
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('CT-PLACE-02 Use my position outside the map\'s box is refused with the out-of-area words [REQ-23]', async () => {
    const env = await makeStoreEnv({ places: true })
    const placed: ProposalPos[] = []
    const w = show(env, placed)
    giveFix(env, { lat: 48.8566, lon: 2.3522, accuracyM: 5 })
    await w.vm.$nextTick()
    await w.get('[data-testid=pick-mine]').trigger('click')
    expect(w.get('[data-testid=pick-warning]').text()).toBe(t('pick.out_of_area'))
    expect(placed).toEqual([])
  })

  it('CT-PLACE-02 the map starts on a fix of the last two minutes at zoom 17, or on the place being changed; an older fix leaves it where it is [REQ-23]', async () => {
    const env = await makeStoreEnv({ places: true })
    const flown = flights()
    giveFix(env, { atMs: env.fakes.clock.now() - 60_000 })
    show(env, [])
    await vi.waitFor(() => expect(flown).toEqual([[54.451234, -2.998716, 17]]))
    flown.length = 0
    giveFix(env, { atMs: env.fakes.clock.now() - 180_000 })
    show(env, [])
    expect(flown).toEqual([])
    show(env, [], [54.2, -2.1])
    expect(flown).toEqual([[54.2, -2.1, 17]])
  })
})
