import { afterEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { makeContainerApp } from '~/lib/place/containerKit'
import { sampleCard } from '~/lib/place/testkit'
import { useUiStore } from '~/stores/ui'
import WhichPlaceSheet from './WhichPlaceSheet.vue'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

/** Ten places in a row, 0.0001 degree (about 7 m) apart going east from 54.45, -3.0. */
async function setup() {
  const app = await makeContainerApp({ withPlace: false })
  for (let i = 0; i < 10; i++) {
    app.db.add(sampleCard({ place: { id: `p${i}`, n: 100 + i, name: `Place ${i}`, lat5: 5445000, lon5: -300000 + i * 10, place: i === 0 ? 'Rydal' : null } }))
  }
  return app
}
const ids = Array.from({ length: 10 }, (_, i) => `p${i}`)

describe('WhichPlaceSheet', () => {
  it('CT-CHOOSER-01 it lists the places given, up to 8, with the title and the hint [REQ-03]', async () => {
    const app = await setup()
    const w = mount(WhichPlaceSheet, { props: { placeIds: ids }, ...app.mountOptions })
    wrappers.push(w)
    await flushPromises()
    expect(w.get('h2').text()).toBe(t('chooser.title'))
    expect(w.get('[data-testid=chooser-hint]').text()).toBe(t('chooser.hint'))
    expect(w.findAll('[data-testid=chooser-rows] button')).toHaveLength(8)
    expect(w.get('[data-testid=chooser-row-p0]').text()).toContain('Sheepfolds · Rydal')
  })

  it('CT-CHOOSER-02 with the touched point the nearest come first, and the eight kept are the eight nearest [REQ-03]', async () => {
    const app = await setup()
    // Touched beside p9, so p9 is nearest and p0 the furthest of the ten (and not kept).
    const w = mount(WhichPlaceSheet, { props: { placeIds: ids, at: [54.45, -3.0 + 9 * 0.0001] }, ...app.mountOptions })
    wrappers.push(w)
    await flushPromises()
    const shown = w.findAll('[data-testid=chooser-rows] button').map((b) => b.attributes('data-testid'))
    expect(shown[0]).toBe('chooser-row-p9')
    expect(shown).not.toContain('chooser-row-p0')
    expect(shown).not.toContain('chooser-row-p1')
    expect(shown).toHaveLength(8)
  })

  it('CT-CHOOSER-03 without a touched point the order given is kept, and a repeated id is shown once [REQ-03]', async () => {
    const app = await setup()
    const w = mount(WhichPlaceSheet, { props: { ids: ['p3', 'p1', 'p3', 'p2'] }, ...app.mountOptions })
    wrappers.push(w)
    await flushPromises()
    expect(w.findAll('[data-testid=chooser-rows] button').map((b) => b.attributes('data-testid'))).toEqual([
      'chooser-row-p3', 'chooser-row-p1', 'chooser-row-p2',
    ])
  })

  it('CT-CHOOSER-04 a row opens that place as a card, which replaces the chooser [REQ-03]', async () => {
    const app = await setup()
    const ui = useUiStore()
    ui.openLayer(LAYER.CHOOSER, { props: { placeIds: ids } })
    const w = mount(WhichPlaceSheet, { props: { placeIds: ids }, ...app.mountOptions })
    wrappers.push(w)
    await flushPromises()
    await w.get('[data-testid=chooser-row-p2]').trigger('click')
    expect(ui.layers.map((l) => [l.kind, l.key])).toEqual([[LAYER.CARD, 'p2']])
    expect(ui.layers[0]?.props).toEqual({ placeId: 'p2' })
  })

  it('CT-CHOOSER-05 with a position each row shows how far it is [REQ-03][REQ-06]', async () => {
    const app = await setup()
    app.state.position = [54.45, -3.0]
    const w = mount(WhichPlaceSheet, { props: { placeIds: ['p0', 'p9'] }, ...app.mountOptions })
    wrappers.push(w)
    await flushPromises()
    expect(w.get('[data-testid=chooser-row-p9]').text()).toMatch(/\d+ yd/)
  })

  it('CT-CHOOSER-06 the close button closes the sheet [REQ-03]', async () => {
    const app = await setup()
    const w = mount(WhichPlaceSheet, { props: { placeIds: ids }, ...app.mountOptions })
    wrappers.push(w)
    await flushPromises()
    await w.get('[data-testid=sheet-close]').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
  })
})
