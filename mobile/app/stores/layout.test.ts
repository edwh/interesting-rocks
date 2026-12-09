import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { LAYER, SIDE_PANEL_WIDTH } from '@rocks/core/nav'
import { IPAD_LANDSCAPE, IPAD_PORTRAIT, PHONE, setWindowSize } from '~/lib/layoutTestkit'
import { useLayoutStore } from './layout'
import { useUiStore } from './ui'

beforeEach(() => {
  setWindowSize(PHONE)
  setActivePinia(createPinia())
})
afterEach(() => setWindowSize(PHONE))

describe('layout store (ux.md 1.5)', () => {
  it('AU-WIDE-01 the window size decides: a phone is narrow, an iPad either way up is wide [REQ-03]', () => {
    const layout = useLayoutStore()
    expect(layout.wide).toBe(false)
    setWindowSize(IPAD_LANDSCAPE)
    expect(layout.wide).toBe(true)
    setWindowSize(IPAD_PORTRAIT)
    expect(layout.wide).toBe(true)
    // An iPad giving half its screen to another app.
    setWindowSize({ width: 507, height: 1024 })
    expect(layout.wide).toBe(false)
  })

  it('AU-WIDE-02 a change of size changes the shapes at once and leaves every open layer open [REQ-03]', () => {
    const layout = useLayoutStore()
    const ui = useUiStore()
    ui.openLayer(LAYER.CARD, { key: 'wells-01', props: { placeId: 'wells-01' } })
    expect(layout.shapeOf(LAYER.CARD)).toBe('sheet')
    setWindowSize(IPAD_LANDSCAPE)
    expect(layout.shapeOf(LAYER.CARD)).toBe('side')
    expect(layout.shapeOf(LAYER.MENU)).toBe('drawer')
    setWindowSize(PHONE)
    expect(layout.shapeOf(LAYER.CARD)).toBe('sheet')
    expect(ui.layers.map((l) => [l.kind, l.key])).toEqual([[LAYER.CARD, 'wells-01']])
  })

  it('AU-WIDE-03 the map is covered at its left only while a side panel shows on a wide window [REQ-03]', () => {
    const layout = useLayoutStore()
    const ui = useUiStore()
    setWindowSize(IPAD_LANDSCAPE)
    expect(layout.coverLeft).toBe(0)
    ui.openLayer(LAYER.LIST)
    expect(layout.sideOpen).toBe(true)
    expect(layout.coverLeft).toBe(SIDE_PANEL_WIDTH)
    ui.openLayer(LAYER.MENU)
    expect(layout.coverLeft).toBe(0)
    ui.openLayer(LAYER.CARD, { key: 'a' })
    setWindowSize(PHONE)
    expect(layout.coverLeft).toBe(0)
  })
})
