// The one rule for pick mode (ux.md section B "Choose on the map", review 7): every modal layer already open when pick mode
// opens steps aside: the map is not held inert and no focus is trapped, so the map moves under the cross; both come back
// when pick mode closes. A layer opened above pick mode stays modal. CT-MODAL-01.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { LAYER } from '@rocks/core/nav'
import { useUiStore } from '~/stores/ui'
import BottomSheet from '~/components/ui/BottomSheet.vue'
import FullLayer from '~/components/ui/FullLayer.vue'

let pinia: Pinia
let wrappers: VueWrapper[] = []
beforeEach(() => {
  pinia = createPinia()
  setActivePinia(pinia)
  document.body.innerHTML = '<main id="main" data-map-root></main><div id="map" data-map-root tabindex="0"></div>'
})
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

const mapInert = (): boolean[] => [...document.querySelectorAll('[data-map-root]')].map((e) => e.hasAttribute('inert'))
function full(): VueWrapper {
  const w = mount(FullLayer, { props: { title: 'Log a visit', testid: 'log' }, slots: { default: '<button id="in-full">In</button>' }, attachTo: document.body, global: { plugins: [pinia] } })
  wrappers.push(w)
  return w
}
function sheet(): VueWrapper {
  const w = mount(BottomSheet, { props: { title: 'Card', testid: 'card' }, slots: { default: '<button id="in-sheet">In</button>' }, attachTo: document.body, global: { plugins: [pinia] } })
  wrappers.push(w)
  return w
}
const tab = (w: VueWrapper): KeyboardEvent => {
  const e = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
  const last = w.element.querySelector('#in-full, #in-sheet') as HTMLElement
  last.focus()
  last.dispatchEvent(e)
  return e
}

describe('useModalFocus and pick mode (CT-MODAL-01)', () => {
  it('CT-MODAL-01 review 7: a full-height layer and a card sheet open under pick mode let go of the map while it is open, and hold it again when it closes [REQ-08][REQ-23]', async () => {
    const ui = useUiStore()
    sheet()
    const f = full()
    await flushPromises()
    expect(mapInert()).toEqual([true, true])
    ui.openLayer(LAYER.PICK, { key: 'p1' })
    await flushPromises()
    expect(mapInert()).toEqual([false, false])
    // no trap either: Tab from the last control is not sent back to the first
    expect(tab(f).defaultPrevented).toBe(false)
    ui.closeLayer(LAYER.PICK, 'p1')
    await flushPromises()
    expect(mapInert()).toEqual([true, true])
    expect(tab(f).defaultPrevented).toBe(true)
  })

  it('CT-MODAL-01 review 7: focus returns to the control that opened pick mode when the layer comes back; a question that took focus meanwhile keeps it [REQ-08][REQ-23]', async () => {
    const ui = useUiStore()
    const f = full()
    await flushPromises()
    const opener = f.get('#in-full').element as HTMLElement
    opener.focus()
    ui.openLayer(LAYER.PICK, { key: 'p1' })
    await flushPromises()
    // the layer is hidden (v-show) and the bar takes focus, as in the app
    ;(f.element as HTMLElement).style.display = 'none'
    opener.blur()
    ;(f.element as HTMLElement).style.display = ''
    ui.closeLayer(LAYER.PICK, 'p1')
    await flushPromises()
    expect(document.activeElement).toBe(opener)
    // again, with a question raised as pick mode closes (Log a visit's "far" check)
    ui.openLayer(LAYER.PICK, { key: 'p2' })
    await flushPromises()
    opener.blur()
    const question = document.createElement('h2')
    question.tabIndex = -1
    document.body.appendChild(question)
    ui.closeLayer(LAYER.PICK, 'p2')
    question.focus()
    await flushPromises()
    expect(document.activeElement).toBe(question)
    question.remove()
  })

  it('CT-MODAL-01 review 7: a layer opened while pick mode is open is above it and holds the map as before [REQ-03]', async () => {
    const ui = useUiStore()
    ui.openLayer(LAYER.PICK, { key: 'p1' })
    full()
    await flushPromises()
    expect(mapInert()).toEqual([true, true])
  })

  it('CT-MODAL-01 review 7: closing the layer while pick mode is open leaves nothing held [REQ-03]', async () => {
    const ui = useUiStore()
    const f = full()
    await flushPromises()
    ui.openLayer(LAYER.PICK, { key: 'p1' })
    await flushPromises()
    f.unmount()
    wrappers = []
    ui.closeLayer(LAYER.PICK, 'p1')
    await flushPromises()
    expect(mapInert()).toEqual([false, false])
  })
})
