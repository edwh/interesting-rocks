// The shells on a narrow and a wide window (ux.md 1.5): the bottom sheet in each of its wide shapes, the route page
// and the full-height layer. What changes is the shape and whether the map beside is reachable; what does not change
// is the event a close raises, and nothing open closes when the window changes size.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { LAYER } from '@rocks/core/nav'
import { IPAD_LANDSCAPE, IPAD_PORTRAIT, PHONE, setWindowSize } from '~/lib/layoutTestkit'
import RoutePage from '~/components/settings/RoutePage.vue'
import { useUiStore } from '~/stores/ui'
import BottomSheet from './BottomSheet.vue'
import FullLayer from './FullLayer.vue'

let wrappers: VueWrapper[] = []
beforeEach(() => {
  setWindowSize(PHONE)
  setActivePinia(createPinia())
  document.body.innerHTML = '<div id="map" data-map-root tabindex="0"></div><button id="opener">Open</button>'
})
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
  setWindowSize(PHONE)
})

function sheet(layer: string, slots: Record<string, string> = {}) {
  const w = mount(BottomSheet, {
    props: { title: 'A title', testid: layer },
    slots: { default: '<button id="inside">Inside</button>', ...slots },
    attachTo: document.body,
  })
  wrappers.push(w)
  return w
}
const mapInert = (): boolean => document.getElementById('map')?.hasAttribute('inert') ?? false

describe('BottomSheet on a wide window', () => {
  it('CT-WIDE-01 the card is a side panel beside a usable map: no scrim, not modal, no handle, the close button still closes [REQ-03]', async () => {
    setWindowSize(IPAD_LANDSCAPE)
    const w = sheet(LAYER.CARD)
    expect(w.get(`[data-testid=layer-${LAYER.CARD}]`).attributes('data-shape')).toBe('side')
    expect(w.find('[data-testid=sheet-scrim]').exists()).toBe(false)
    expect(w.find('[data-testid=sheet-handle]').exists()).toBe(false)
    expect(w.get('[role=dialog]').attributes('aria-modal')).toBe('false')
    expect(w.get('section').classes()).toContain('sheet-side')
    expect(mapInert()).toBe(false)
    await w.get('[data-testid=sheet-close]').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('CT-WIDE-02 the list, the filters and the chooser are side panels too, upright as well as on its side [REQ-03][REQ-04]', () => {
    setWindowSize(IPAD_PORTRAIT)
    for (const layer of [LAYER.LIST, LAYER.FILTERS, LAYER.CHOOSER]) {
      const w = sheet(layer)
      expect(w.get(`[data-testid=layer-${layer}]`).attributes('data-shape'), layer).toBe('side')
    }
    expect(mapInert()).toBe(false)
  })

  it('CT-WIDE-03 the menu is a drawer: modal, the map inert, a tap beside it closes it [REQ-03]', async () => {
    setWindowSize(IPAD_LANDSCAPE)
    const w = sheet(LAYER.MENU)
    expect(w.get(`[data-testid=layer-${LAYER.MENU}]`).attributes('data-shape')).toBe('drawer')
    expect(w.get('[role=dialog]').attributes('aria-modal')).toBe('true')
    expect(mapInert()).toBe(true)
    await w.get('[data-testid=sheet-scrim]').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('CT-WIDE-04 the Welcome sheet is a column in the middle: modal, with its footer [REQ-03]', () => {
    setWindowSize(IPAD_LANDSCAPE)
    const w = sheet(LAYER.WELCOME, { footer: '<button id="go">Go</button>' })
    expect(w.get(`[data-testid=layer-${LAYER.WELCOME}]`).attributes('data-shape')).toBe('column')
    expect(w.get('section').classes()).toContain('sheet-column')
    expect(w.get('[role=dialog]').attributes('aria-modal')).toBe('true')
    expect(w.find('#go').exists()).toBe(true)
    expect(mapInert()).toBe(true)
  })

  it('CT-WIDE-05 a change of window size redraws an open card in its new shape and keeps it, its content and its focus rules [REQ-03]', async () => {
    setWindowSize(IPAD_LANDSCAPE)
    const w = sheet(LAYER.CARD)
    expect(mapInert()).toBe(false)
    setWindowSize(PHONE)
    await nextTick()
    expect(w.get(`[data-testid=layer-${LAYER.CARD}]`).attributes('data-shape')).toBe('sheet')
    expect(w.get('[role=dialog]').attributes('aria-modal')).toBe('true')
    expect(w.find('[data-testid=sheet-handle]').exists()).toBe(true)
    expect(mapInert()).toBe(true)
    setWindowSize(IPAD_LANDSCAPE)
    await nextTick()
    expect(w.get(`[data-testid=layer-${LAYER.CARD}]`).attributes('data-shape')).toBe('side')
    expect(mapInert()).toBe(false)
    expect(w.find('#inside').exists()).toBe(true)
    w.unmount()
    wrappers = []
    expect(mapInert()).toBe(false)
  })

  it('CT-WIDE-06 Tab is not held inside a side panel, so the map beside it can be reached from the keyboard [REQ-03]', async () => {
    setWindowSize(IPAD_LANDSCAPE)
    const w = sheet(LAYER.LIST, { footer: '<button id="done">Done</button>' })
    const done = document.getElementById('done') as HTMLElement
    done.focus()
    await w.get('[role=dialog]').trigger('keydown', { key: 'Tab' })
    expect(document.activeElement).toBe(done)
  })

  it('CT-WIDE-07 a side panel\'s footer does not lift the snackbar, which stays over the map; on a phone it does [REQ-03]', async () => {
    const ui = useUiStore()
    ui.setBottomClear(30) // the room the map's bottom row takes, before the panel opens
    setWindowSize(IPAD_LANDSCAPE)
    const w = sheet(LAYER.FILTERS, { footer: '<button id="done">Done</button>' })
    expect(ui.bottomClear).toBe(30)
    // On a phone the sheet's footer is measured (happy-dom draws nothing, so it measures 0).
    setWindowSize(PHONE)
    await nextTick()
    await nextTick()
    expect(ui.bottomClear).toBe(0)
    setWindowSize(IPAD_LANDSCAPE)
    await nextTick()
    await nextTick()
    expect(ui.bottomClear).toBe(30)
    w.unmount()
    wrappers = []
    expect(ui.bottomClear).toBe(30)
  })

  it('CT-WIDE-08 on a phone every sheet is the bottom sheet it was, with its scrim and handle [REQ-03]', () => {
    for (const layer of [LAYER.CARD, LAYER.LIST, LAYER.FILTERS, LAYER.CHOOSER, LAYER.MENU, LAYER.WELCOME]) {
      const w = sheet(layer)
      expect(w.get(`[data-testid=layer-${layer}]`).attributes('data-shape'), layer).toBe('sheet')
      expect(w.find('[data-testid=sheet-scrim]').exists()).toBe(true)
      expect(w.find('[data-testid=sheet-handle]').exists()).toBe(true)
      expect(w.get('section').classes()).toContain('sheet-half')
    }
    expect(mapInert()).toBe(true)
  })
})

describe('the page shells on a wide window', () => {
  it('CT-WIDE-09 a route page is a column of readable width on a wide window and the whole width on a phone, and changes with the window [REQ-03]', async () => {
    const w = mount(RoutePage, { props: { title: 'Settings', testid: 'settings' }, slots: { default: '<p>Words</p>' }, attachTo: document.body })
    wrappers.push(w)
    expect(w.get('[data-testid=page-settings]').attributes('data-shape')).toBe('full')
    expect(w.get('section').classes()).not.toContain('route-column')
    setWindowSize(IPAD_PORTRAIT)
    await nextTick()
    expect(w.get('[data-testid=page-settings]').attributes('data-shape')).toBe('column')
    expect(w.get('section').classes()).toContain('route-column')
    await w.get('[data-testid=route-back]').trigger('click')
    expect(w.emitted('back')).toHaveLength(1)
  })

  it('CT-WIDE-10 a full-height layer is a column on a wide window, except the photo viewer, which keeps the width for the photo [REQ-03]', async () => {
    setWindowSize(IPAD_LANDSCAPE)
    const way = mount(FullLayer, { props: { title: 'Which way?', testid: 'way' }, attachTo: document.body })
    const viewer = mount(FullLayer, { props: { title: 'Photo', testid: 'viewer', dark: true }, attachTo: document.body })
    wrappers.push(way, viewer)
    expect(way.get('[data-testid=layer-way]').attributes('data-shape')).toBe('column')
    expect(viewer.get('[data-testid=layer-viewer]').attributes('data-shape')).toBe('full')
    setWindowSize(PHONE)
    await nextTick()
    expect(way.get('[data-testid=layer-way]').attributes('data-shape')).toBe('full')
    expect(mapInert()).toBe(true)
  })
})
