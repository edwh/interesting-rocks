import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { fmtDistance } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import type { Proposed } from '~/lib/reports/logFlow'
import { makeStoreEnv, type StoreEnv } from '~/lib/reports/storeKit'
import { useMapStore } from '~/stores/map'
import PickPositionBar from './PickPositionBar.vue'

const POS: readonly [number, number] = [54.45123, -2.99871]
const north = (m: number): [number, number] => [POS[0] + m / 111195, POS[1]]

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

function show(env: StoreEnv, picked: Proposed[]): VueWrapper {
  const w = mount(PickPositionBar, {
    props: { placeId: 'wd-q123', name: 'Sheepfold at Rydal', placePos: POS, onPicked: (p: Proposed) => picked.push(p) },
    attachTo: document.body,
    global: env.global,
  })
  wrappers.push(w)
  return w
}
const moveTo = (c: [number, number]): void => useMapStore().reportMove({ centre: c, zoom: 18, box: { la0: 0, la1: 0, lo0: 0, lo1: 0 } })

describe('PickPositionBar', () => {
  it('CT-PICK-01 shows the live distance of the cross from where the map has the place [REQ-08]', async () => {
    const env = await makeStoreEnv()
    const w = show(env, [])
    expect(w.get('[data-testid="pick-cross"]').attributes('aria-label')).toBe(t('pick.cross'))
    moveTo(north(120))
    await w.vm.$nextTick()
    expect(w.get('[data-testid="pick-moved"]').text()).toBe(t('pick.moved', { distance: fmtDistance(120, 'mi') }))
    expect(w.find('[data-testid="pick-warning"]').exists()).toBe(false)
  })

  it('CT-PICK-02 warns at 500 m and 5 km, refuses under 5 m and over 50 km [REQ-08]', async () => {
    const env = await makeStoreEnv()
    const w = show(env, [])
    moveTo(north(2))
    await w.vm.$nextTick()
    expect(w.get('[data-testid="pick-warning"]').text()).toBe(t('log.position.too_small'))
    expect(w.get('[data-testid="pick-use"]').attributes('disabled')).toBeDefined()
    moveTo(north(800))
    await w.vm.$nextTick()
    expect(w.get('[data-testid="pick-warning"]').text()).toMatch(/Check it before you send/)
    expect(w.get('[data-testid="pick-use"]').attributes('disabled')).toBeUndefined()
    moveTo(north(6_000))
    await w.vm.$nextTick()
    expect(w.get('[data-testid="pick-warning"]').text()).toMatch(/Check it before you send/)
    moveTo(north(60_000))
    await w.vm.$nextTick()
    expect(w.get('[data-testid="pick-warning"]').text()).toBe(t('log.position.too_far'))
    expect(w.get('[data-testid="pick-use"]').attributes('disabled')).toBeDefined()
  })

  it('CT-PICK-03 Use this position hands the cross back as a map position with no accuracy and closes; Cancel only closes [REQ-08][REQ-14]', async () => {
    const env = await makeStoreEnv()
    const picked: Proposed[] = []
    const w = show(env, picked)
    moveTo(north(120))
    await w.vm.$nextTick()
    await w.get('[data-testid="pick-use"]').trigger('click')
    expect(picked).toEqual([{ lat: north(120)[0], lon: POS[1], method: 'map' }])
    expect(w.emitted('close')).toHaveLength(1)
    const c = show(env, picked)
    await c.get('[data-testid="pick-cancel"]').trigger('click')
    expect(c.emitted('close')).toHaveLength(1)
    expect(picked).toHaveLength(1)
  })

  it('CT-PICK-04 review 7: focus goes to the bar\'s words, which say what to do, when pick mode opens [REQ-08][REQ-23]', async () => {
    const env = await makeStoreEnv()
    const w = show(env, [])
    await nextTick()
    expect(document.activeElement).toBe(w.get('[data-testid="pick-text"]').element)
    expect(w.get('[data-testid="pick-text"]').attributes('tabindex')).toBe('-1')
  })

  it('CT-PICK-05 release check of 0.7.2: a spot that counts as the same as the current pin (under 5 m) has no distance line, so the bar never says "10 yd from the current pin" and "the same spot" together; from 5 m the distance is back [REQ-08]', async () => {
    const env = await makeStoreEnv()
    const w = show(env, [])
    for (const m of [0, 2, 4.9]) {
      moveTo(north(m))
      await w.vm.$nextTick()
      expect([m, w.find('[data-testid="pick-moved"]').exists()]).toEqual([m, false])
      expect(w.get('[data-testid="pick-warning"]').text()).toBe(t('log.position.too_small'))
      expect(w.text()).not.toContain(t('pick.moved', { distance: fmtDistance(m, 'mi') }))
    }
    moveTo(north(6))
    await w.vm.$nextTick()
    expect(w.get('[data-testid="pick-moved"]').text()).toBe(t('pick.moved', { distance: fmtDistance(6, 'mi') }))
    expect(w.find('[data-testid="pick-warning"]').exists()).toBe(false)
  })
})
