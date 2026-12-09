import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { LAYER } from '@rocks/core/nav'
import { useUiStore } from '~/stores/ui'
import LayerHost from './LayerHost.vue'

let wrappers: VueWrapper[] = []
beforeEach(() => {
  document.body.innerHTML = ''
})
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

function host() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const w = mount(LayerHost, { attachTo: document.body, global: { plugins: [pinia] } })
  wrappers.push(w)
  return { w, ui: useUiStore() }
}

describe('LayerHost', () => {
  it('CT-LAYER-01 a layer kind with no component yet draws nothing and does not fail [REQ-03]', async () => {
    const { w, ui } = host()
    ui.openLayer(LAYER.PICK)
    await flushPromises()
    expect(w.find('[data-testid=layer-host]').exists()).toBe(true)
    expect(ui.depth).toBe(1)
  })

  it('CT-LAYER-02 a dialog question is drawn, and its buttons answer it [REQ-03]', async () => {
    const { w, ui } = host()
    const p = ui.confirm({ title: 'Leave?', confirmLabel: 'Leave', cancelLabel: 'Stay' })
    await flushPromises()
    expect(w.get('[data-testid=dialog]').text()).toContain('Leave?')
    await w.get('[data-testid=dialog-confirm]').trigger('click')
    await expect(p).resolves.toBe('confirm')
    expect(w.find('[data-testid=dialog]').exists()).toBe(false)
  })

  it('CT-LAYER-03 Escape closes the top layer, one at a time, as the Back button does [REQ-03]', async () => {
    const { ui } = host()
    ui.openLayer(LAYER.VIEWER, { key: 'a' })
    ui.openLayer(LAYER.WAY, { key: 'a' })
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(ui.layers.map((l) => l.kind)).toEqual([LAYER.VIEWER])
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(ui.depth).toBe(0)
  })

  it('CT-LAYER-04 Escape on a dialog cancels it and leaves the layer beneath [REQ-03]', async () => {
    const { ui } = host()
    ui.openLayer(LAYER.VIEWER, { key: 'a' })
    const p = ui.confirm({ title: 'Sure?', confirmLabel: 'Yes', cancelLabel: 'No' })
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await expect(p).resolves.toBe('cancel')
    expect(ui.layers.map((l) => l.kind)).toEqual([LAYER.VIEWER])
  })
})
