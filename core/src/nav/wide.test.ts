import { describe, expect, it } from 'vitest'
import { LAYER, LAYER_KIND, SIDE_PANEL_WIDTH, WIDE_MIN_WIDTH, isWide, layerShape, sidePanelOpen } from './index'

describe('the wide layout rule (ux.md 1.5)', () => {
  it('CU-WIDE-01 a window is wide from 720 CSS px of width up, whatever its height [REQ-03]', () => {
    expect(WIDE_MIN_WIDTH).toBe(720)
    expect(isWide({ width: 719, height: 1024 })).toBe(false)
    expect(isWide({ width: 720, height: 1024 })).toBe(true)
    // An iPad upright and on its side, a large iPad on its side, an iPad mini upright.
    for (const [width, height] of [[768, 1024], [1024, 768], [1366, 1024], [744, 1133]] as Array<[number, number]>) expect(isWide({ width, height })).toBe(true)
    // A phone held sideways is wide in one direction only, and that is enough: its card goes beside the map.
    expect(isWide({ width: 844, height: 390 })).toBe(true)
  })

  it('CU-WIDE-02 a phone upright, and an iPad sharing its screen at half or a third, are narrow [REQ-03]', () => {
    for (const [width, height] of [[390, 844], [412, 860], [360, 740], [683, 1024], [507, 1024], [320, 1024], [667, 375]] as Array<[number, number]>) {
      expect(isWide({ width, height }), `${width} by ${height}`).toBe(false)
    }
    expect(isWide({ width: Number.NaN, height: 800 })).toBe(false)
  })

  it('CU-WIDE-03 on a wide window the card, list, filters and chooser are side panels, the menu a drawer, the Welcome sheet a column [REQ-03][REQ-04]', () => {
    expect(layerShape(LAYER.CARD, true)).toBe('side')
    expect(layerShape(LAYER.LIST, true)).toBe('side')
    expect(layerShape(LAYER.FILTERS, true)).toBe('side')
    expect(layerShape(LAYER.CHOOSER, true)).toBe('side')
    expect(layerShape(LAYER.MENU, true)).toBe('drawer')
    expect(layerShape(LAYER.WELCOME, true)).toBe('column')
  })

  it('CU-WIDE-04 on a narrow window every sheet is a sheet, and the other kinds keep their shape at every width [REQ-03]', () => {
    for (const [kind, style] of Object.entries(LAYER_KIND)) {
      expect(layerShape(kind, false)).toBe(style)
      if (style !== 'sheet') expect(layerShape(kind, true)).toBe(style)
      // Every sheet has a wide shape: none is left stretched across a wide screen.
      else expect(layerShape(kind, true)).not.toBe('sheet')
    }
    expect(layerShape('not-a-layer', true)).toBe('sheet')
  })

  it('CU-WIDE-05 a side panel is open when a side-shaped layer is in the stack on a wide window, and not while a position is picked [REQ-03]', () => {
    expect(sidePanelOpen([LAYER.CARD], true)).toBe(true)
    expect(sidePanelOpen([LAYER.LIST, LAYER.VIEWER], true)).toBe(true)
    expect(sidePanelOpen([LAYER.CARD], false)).toBe(false)
    expect(sidePanelOpen([LAYER.MENU], true)).toBe(false)
    expect(sidePanelOpen([LAYER.WELCOME], true)).toBe(false)
    expect(sidePanelOpen([], true)).toBe(false)
    expect(sidePanelOpen([LAYER.CARD, LAYER.LOG, LAYER.PICK], true)).toBe(false)
    expect(SIDE_PANEL_WIDTH).toBeLessThanOrEqual(WIDE_MIN_WIDTH / 2 + 24)
  })
})
