import { describe, expect, it } from 'vitest'
import layersJson from '../../../data/layers.json'
import website from './website-svg.json'
import { GLYPHS, LAYER_GLYPH, glyphFor, glyphNames, glyphSvg, layerGlyph } from './glyphs'

/** Reads the markup into comparable parts, so attribute order and ".9" against "0.9" do not matter. */
function parts(svg: string): string[] {
  const out: string[] = []
  for (const m of svg.matchAll(/<(svg|path|circle|rect)\s+([^>]*?)\/?>/g)) {
    const attrs = [...(m[2] as string).matchAll(/([a-z-]+)="([^"]*)"/g)]
      .map(([, k, v]) => `${k}=${/^-?[\d.]+$/.test(v as string) ? String(Number(v)) : v}`)
      .sort()
    out.push(`${m[1]} ${attrs.join(' ')}`)
  }
  return out
}

describe('glyph data (WEB-062)', () => {
  it('CU-ICON-01 there are 35 glyphs, 25 of them named by the manifest [REQ-04]', () => {
    expect(glyphNames()).toHaveLength(35)
    const used = new Set((layersJson as { icon: string }[]).map((l) => l.icon))
    expect(used.size).toBe(25)
    for (const name of used) expect(GLYPHS[name], name).toBeDefined()
  })
  it('CU-ICON-02 an unknown glyph name falls back to the star, as the website does [REQ-04]', () => {
    expect(glyphFor('nonesuch')).toBe(GLYPHS.star)
    expect(glyphFor('')).toBe(GLYPHS.star)
    expect(glyphFor('rock')).toBe(GLYPHS.rock)
  })
  it('CU-ICON-03 every glyph draws the same shapes as the website\'s icon() at size 12 [REQ-04]', () => {
    for (const name of glyphNames()) {
      expect(parts(glyphSvg(name, { size: 12 })), name).toEqual(parts((website as Record<string, string>)[name] as string))
    }
  })
  it('CU-ICON-04 the unknown-name fallback draws exactly what the website draws for it [REQ-04]', () => {
    expect(parts(glyphSvg('nonesuch', { size: 12 }))).toEqual(parts((website as Record<string, string>).__unknown__ as string))
  })
  it('CU-ICON-05 the size sets width and height and the view box stays 12 by 12 [REQ-04]', () => {
    const svg = glyphSvg('star', { size: 24 })
    expect(svg).toContain('viewBox="0 0 12 12" width="24" height="24" aria-hidden="true"')
    expect(glyphSvg('star')).toContain('width="12" height="12"')
  })
  it('CU-ICON-06 without colours the markup uses the page colours, with colours it spells them out for a canvas or a notification [REQ-04]', () => {
    expect(glyphSvg('leaf')).toContain('currentColor')
    expect(glyphSvg('leaf')).toContain('var(--c, #000)')
    const plain = glyphSvg('leaf', { ink: '#ffffff', cut: '#e34948' })
    expect(plain).not.toContain('currentColor')
    expect(plain).not.toContain('var(')
    expect(plain).toContain('fill="#ffffff"')
    expect(plain).toContain('stroke="#e34948"')
  })
  it('CU-ICON-08 Listed buildings are drawn as two old houses and Museums and galleries as the classical front, Green Men as a face of oak leaves, Goldsworthy as a sheepfold and public art as a sculpture, whatever their data names; every other layer as its data names it (the owner, 10 December 2026: the listed building pin "looks too much like a museum") [REQ-04]', () => {
    expect(layerGlyph('listed', 'columns')).toBe('houses')
    expect(layerGlyph('museums', 'frame')).toBe('columns')
    expect(layerGlyph('greenman', 'leaf')).toBe('greenman')
    expect([layerGlyph('goldsworthy', 'cairn'), layerGlyph('artwork', 'star')]).toEqual(['sheepfold', 'sculpture'])
    expect(layerGlyph('plaques', 'plaque')).toBe('plaque')
    expect(layerGlyph('a-layer-of-a-later-data-release', 'tree')).toBe('tree')
    // a key that is also a property of every object is still only a layer key
    expect(layerGlyph('constructor', 'rock')).toBe('rock')
    expect(layerGlyph('toString', 'rock')).toBe('rock')
  })
  it('CU-ICON-09 every glyph the app chooses for a layer exists, the layers it is chosen for are in the manifest, and no two layers of the manifest are drawn alike [REQ-04]', () => {
    const layers = layersJson as { key: string; icon: string }[]
    for (const [key, name] of Object.entries(LAYER_GLYPH)) {
      expect(GLYPHS[name], `${key} -> ${name}`).toBeDefined()
      expect(layers.some((l) => l.key === key), key).toBe(true)
    }
    const drawn = layers.map((l) => layerGlyph(l.key, l.icon))
    expect(new Set(drawn).size).toBe(layers.length)
    // before the change two layers would have shared the classical front had only Museums been changed
    expect(drawn.filter((n) => n === 'columns')).toHaveLength(1)
  })
  it('CU-ICON-07 only roles from the three allowed are used, and every shape has what its tag needs [REQ-04]', () => {
    for (const name of glyphNames()) {
      for (const s of GLYPHS[name] as readonly import('./glyphs').GlyphShape[]) {
        for (const role of [s.fill, s.stroke]) expect([undefined, 'ink', 'cut', 'none']).toContain(role)
        if (s.tag === 'path') expect(s.d, name).toBeTruthy()
        if (s.tag === 'circle') expect([s.cx, s.cy, s.r].every((v) => typeof v === 'number'), name).toBe(true)
        if (s.tag === 'rect') expect([s.x, s.y, s.width, s.height].every((v) => typeof v === 'number'), name).toBe(true)
      }
    }
  })
})
