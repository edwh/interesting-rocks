import { describe, expect, it } from 'vitest'
import { badgeCentre, clusterHtml, clusterLabel, layerLooks, markerLabel, pinHtml, variantFor } from './pinLook'
import { pinGeometry } from '@rocks/core/icons'

const LOOK = { idx: 3, colour: '#e34948', ink: '#ffffff', icon: 'figure' }

describe('layerLooks', () => {
  it('CU-LOOK-01 keys each layer row by its idx with its colour, ink and glyph, and falls back to the star for a missing glyph [REQ-03]', () => {
    const looks = layerLooks([
      { idx: 3, color: '#e34948', ink: '#fff', icon: 'figure' },
      { idx: 7, color: '#008300', ink: '#fff', icon: '' },
    ] as never)
    expect(looks.get(3)).toEqual({ idx: 3, colour: '#e34948', ink: '#fff', icon: 'figure' })
    expect(looks.get(7)?.icon).toBe('star')
    expect(looks.get(99)).toBeUndefined()
  })
})

describe('variantFor', () => {
  it('CU-LOOK-02 reads access, visited and wanted from the sets and has no several-parts look on the map [REQ-04]', () => {
    const v = variantFor({ row: 5, access: 1 }, new Set([5]), new Set([6]))
    expect(v).toEqual({ access: 'limited', multi: false, visited: true, wanted: false })
    expect(variantFor({ row: 6, access: 3 }, new Set([5]), new Set([6]))).toEqual({ access: 'gone', multi: false, visited: false, wanted: true })
    expect(variantFor({ row: 7, access: 2 }, new Set(), new Set())).toEqual({ access: 'unknown', multi: false, visited: false, wanted: false })
  })
})

describe('pinHtml', () => {
  it('CU-LOOK-03 writes the website markup: the classes of the variant, the layer colours as variables and the glyph [REQ-03]', () => {
    const html = pinHtml(LOOK, { access: 'limited', multi: false, visited: true, wanted: true }, false)
    expect(html).toContain('class="pin limited visited wanted"')
    expect(html).toContain('--c:#e34948')
    expect(html).toContain('--k:#ffffff')
    expect(html).toContain('<svg')
    expect(html).not.toContain('selected')
  })

  it('CU-LOOK-04 marks the selected pin [REQ-03]', () => {
    expect(pinHtml(LOOK, { access: 'open', multi: false, visited: false, wanted: false }, true)).toContain('class="pin open selected"')
  })

  it('CU-LOOK-05 never lets a colour from data break out of the style attribute [REQ-03]', () => {
    const html = pinHtml({ ...LOOK, colour: '#fff;" onload="x', ink: 'red"><script>' }, { access: 'open', multi: false, visited: false, wanted: false }, false)
    expect(html).not.toContain('onload="x')
    expect(html).not.toContain('<script>')
  })
})

describe('clusterHtml', () => {
  it('CU-LOOK-06 sizes the disc 30, 36, 42 or 48 px and writes the count with thousands separators, in thousands from 10,000 [REQ-03]', () => {
    expect(clusterHtml(9)).toMatchObject({ size: 30 })
    expect(clusterHtml(99)).toMatchObject({ size: 36 })
    expect(clusterHtml(999)).toMatchObject({ size: 42 })
    expect(clusterHtml(1000)).toMatchObject({ size: 48 })
    expect(clusterHtml(1234).html).toContain('>1,234<')
    expect(clusterHtml(33135).html).toContain('>33k<')
    expect(clusterHtml(12).html).toContain('class="cluster"')
  })
})

describe('labels', () => {
  it('CU-LOOK-07 labels a pin with its name and layer, a cluster with how many places and to zoom in [REQ-15]', () => {
    expect(markerLabel('Angel of the North', 'Public art')).toBe('Angel of the North, Public art')
    expect(clusterLabel(1)).toBe('1 place. Zoom in.')
    expect(clusterLabel(1234)).toBe('1,234 places. Zoom in.')
  })
})

describe('badgeCentre', () => {
  it('CU-LOOK-08 puts the visited badge at the top right and the wanted badge at the top left, outside the disc as the website does [REQ-04]', () => {
    const g = pinGeometry({ access: 'open', multi: false, visited: true, wanted: true }, false)
    const visited = badgeCentre(g, g.badges[0] as (typeof g.badges)[number])
    const wanted = badgeCentre(g, g.badges[1] as (typeof g.badges)[number])
    expect(visited.cx).toBeCloseTo(8.5)
    expect(visited.cy).toBeCloseTo(-7.5)
    expect(wanted.cx).toBeCloseTo(-8.5)
    expect(wanted.cy).toBeCloseTo(-8.5)
    // both lie beyond the 10 px radius of the disc along the diagonal
    expect(Math.hypot(visited.cx, visited.cy)).toBeGreaterThan(10)
  })
})
