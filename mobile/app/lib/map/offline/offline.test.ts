import { describe, expect, it } from 'vitest'
import { PMTiles } from 'pmtiles'
import { CutSource, cutFeature, cutLine, cutRing } from './cut'
import type { Feat, Layers, Pt } from './cut'
import { AlongLine, straightest } from './names'
import { KEPT_PIECES, PieceSource, infoProblem, pieceName } from './pieces'
import { MARKS, markWords, offlineStyle, sortFeature, widthAt } from './style'
import { OfflineLayer, openMap } from './OfflineLayer'
import type { OpenMap } from './OfflineLayer'
import type { AttributionItem, BaseLayer } from '../baseLayers/BaseLayer'
import { t } from '@rocks/core/text'

class P implements Pt {
  constructor(public x: number, public y: number) {}
  clone(): P {
    return new P(this.x, this.y)
  }
}
const pts = (...xy: [number, number][]): P[] => xy.map(([x, y]) => new P(x, y))
const plain = (ps: readonly Pt[]) => ps.map((p) => [p.x, p.y])
function feat(geomType: number, geom: Pt[][], props: Record<string, unknown> = {}): Feat {
  const xs = geom.flat().map((p) => p.x)
  const ys = geom.flat().map((p) => p.y)
  return { props, geomType, geom, numVertices: xs.length, bbox: { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) } }
}

describe('PieceSource', () => {
  const bytes = Uint8Array.from({ length: 2500 }, (_, i) => i % 251)
  const make = (o: { fail?: () => boolean; short?: boolean } = {}) => {
    const asked: string[] = []
    const s = new PieceSource('base', bytes.length, 1000, async (name) => {
      asked.push(name)
      if (o.fail?.()) throw new Error('no')
      const n = Number(/(\d+)\.mappart$/.exec(name)?.[1])
      return bytes.slice(n * 1000, Math.min(bytes.length, (n + 1) * 1000) - (o.short ? 5 : 0)).buffer
    })
    return { s, asked }
  }

  it('CU-OFF-01 gives the bytes asked for from one piece or across several, and nothing past the end [REQ-06]', async () => {
    const { s, asked } = make()
    expect(new Uint8Array((await s.getBytes(10, 20)).data)).toEqual(bytes.slice(10, 30))
    expect(new Uint8Array((await s.getBytes(990, 1500)).data)).toEqual(bytes.slice(990, 2490))
    expect(new Uint8Array((await s.getBytes(2400, 16384)).data)).toEqual(bytes.slice(2400))
    expect(asked).toEqual([pieceName('base', 0), pieceName('base', 1), pieceName('base', 2)])
  })

  it('CU-OFF-02 asks again after a failed read, and refuses a piece that is too short [REQ-06]', async () => {
    let bad = true
    const { s, asked } = make({ fail: () => bad })
    await expect(s.getBytes(0, 10)).rejects.toThrow('no')
    bad = false
    expect((await s.getBytes(0, 10)).data.byteLength).toBe(10)
    expect(asked).toHaveLength(2)
    await expect(make({ short: true }).s.getBytes(0, 1000)).rejects.toThrow(/too short/)
  })

  it('CU-OFF-03 keeps only the last few pieces in memory [REQ-06]', async () => {
    const asked: number[] = []
    const s = new PieceSource('base', 100_000, 1000, async (name) => (asked.push(Number(/(\d+)\./.exec(name)?.[1])), new ArrayBuffer(1000)))
    for (let n = 0; n <= KEPT_PIECES; n++) await s.getBytes(n * 1000, 10)
    await s.getBytes(KEPT_PIECES * 1000, 10)
    expect(asked).toHaveLength(KEPT_PIECES + 1)
    await s.getBytes(0, 10)
    expect(asked).toHaveLength(KEPT_PIECES + 2)
  })

  it('CU-OFF-04 says what is wrong with map.json [REQ-06]', () => {
    const a = { bytes: 2500, pieces: 3, sha256: 'x' }
    expect(infoProblem({ version: '1', pieceBytes: 1024, base: a, detail: a })).toBeNull()
    expect(infoProblem(null)).toMatch(/not an object/)
    expect(infoProblem({ base: a, detail: a })).toMatch(/piece size/)
    expect(infoProblem({ pieceBytes: 1024, base: a, detail: { ...a, pieces: 9 } })).toMatch(/detail/)
  })
})

describe('cutting tiles', () => {
  it('CU-OFF-05 a line is cut where it crosses the edge, and comes back in parts when it leaves and returns [REQ-06]', () => {
    expect(plain(cutLine(pts([-50, 5], [50, 5]), 0, 10, 0, 0)[0] as Pt[])).toEqual([[0, 5], [10, 5]])
    const twice = cutLine(pts([5, 5], [5, 20], [8, 20], [8, 5]), 0, 10, 0, 0)
    expect(twice.map(plain)).toEqual([[[5, 5], [5, 10]], [[8, 10], [8, 5]]])
    expect(cutLine(pts([20, 20], [30, 30]), 0, 10, 0, 0)).toEqual([])
  })

  it('CU-OFF-06 a ring is cut to the square and stays a ring; one that holds the whole square becomes the square [REQ-06]', () => {
    const r = cutRing(pts([-100, -100], [100, -100], [100, 100], [-100, 100]), 0, 10, 0, 0)
    expect(r).toHaveLength(4)
    for (const [x, y] of plain(r)) expect([0, 10].includes(x as number) && [0, 10].includes(y as number)).toBe(true)
  })

  it('CU-OFF-07 a feature is moved into its tile, keeps its own shape unharmed, and is left out of tiles it does not touch [REQ-06]', () => {
    const f = feat(2, [pts([300, 300], [400, 300])], { kind: 'wall' })
    expect(plain(cutFeature(f, 256, 256, 256)?.geom[0] as Pt[])).toEqual([[44, 44], [144, 44]])
    expect(plain(f.geom[0] as Pt[])).toEqual([[300, 300], [400, 300]])
    expect(cutFeature(f, 256, 1024, 1024)).toBeNull()
    expect(cutFeature(feat(1, [pts([10, 10], [900, 900])]), 256, 0, 0)?.geom).toHaveLength(1)
  })

  it('CU-OFF-08 tiles closer than the stored zoom are cut from one stored tile, read once; further out they are read as they are [REQ-06]', async () => {
    const asked: string[] = []
    const inner = {
      get: async (c: { z: number; x: number; y: number }, size: number): Promise<Layers> => {
        asked.push(`${c.z}/${c.x}/${c.y}@${size}`)
        return new Map([['roads', [feat(2, [pts([0, size / 2 + 1], [size, size / 2 + 1])], { kind: 'path', kind_detail: 'path' })]]])
      },
    }
    const s = new CutSource(inner, 12, sortFeature)
    const top = await s.get({ z: 13, x: 20, y: 30 }, 512)
    const low = await s.get({ z: 13, x: 21, y: 31 }, 512)
    expect(asked).toEqual(['12/10/15@1024'])
    expect([...low.keys()]).toEqual(['path'])
    expect(low.get('path')?.[0]?.geom[0]?.[0]?.y).toBe(1)
    // within the margin of the tile above, so a wide line is not cut off at the join
    expect(top.get('path')?.[0]?.geom[0]?.[0]?.y).toBe(513)
    await s.get({ z: 12, x: 1, y: 2 }, 512)
    expect(asked[1]).toBe('12/1/2@512')
  })
})

describe('names', () => {
  it('CU-OFF-09 a gently bending street has room for its name, where the library asked for a straight one; a hairpin has not [REQ-06]', () => {
    const arc = Array.from({ length: 21 }, (_, i) => new P(Math.sin((i / 20) * 0.5) * 400, (1 - Math.cos((i / 20) * 0.5)) * 400))
    const s = straightest(arc, 80)
    expect(s).not.toBeNull()
    expect(Math.hypot((s?.b.x ?? 0) - (s?.a.x ?? 0), (s?.b.y ?? 0) - (s?.a.y ?? 0))).toBeGreaterThan(75)
    expect(straightest(pts([0, 0], [30, 0], [30, 30], [0, 30], [0, 60]), 70)).toBeNull()
    expect(straightest(pts([0, 0], [50, 0]), 80)).toBeNull()
  })

  it('CU-OFF-10 a name reads left to right whichever way its street was drawn, and keeps its distance from itself [REQ-06]', () => {
    const turns: number[] = []
    const ctx = { rotate: (a: number) => turns.push(a), strokeText: () => undefined, fillText: () => undefined } as unknown as CanvasRenderingContext2D
    const layout = { scratch: { measureText: (s: string) => ({ width: s.length * 6 }) } as unknown as CanvasRenderingContext2D, zoom: 17 }
    const a = new AlongLine({ font: 'x', fill: 'x', halo: 'x', apart: 200 }, (_z, f) => f.props.name as string)
    for (const line of [pts([0, 0], [300, 30]), pts([300, 30], [0, 0])]) {
      const labels = a.place(layout, [line], feat(2, [line], { name: 'Fossgate' }))
      expect(labels?.[0]).toMatchObject({ deduplicationKey: 'Fossgate', deduplicationDistance: 200 })
      labels?.[0]?.draw(ctx)
    }
    expect(turns[0]).toBeCloseTo(turns[1] as number, 5)
    expect(Math.abs(turns[0] as number)).toBeLessThan(Math.PI / 2)
    expect(a.place(layout, [pts([0, 0], [300, 0])], feat(2, [pts([0, 0], [300, 0])]))).toBeUndefined()
  })
})

describe('style', () => {
  it('CU-OFF-11 what a place is found by has a layer of its own: walls, fences, hedges, gates, stiles, paths, tracks [REQ-06]', () => {
    const line = (props: Record<string, unknown>) => feat(2, [pts([0, 0], [1, 1])], props)
    for (const k of ['wall', 'fence', 'hedge', 'cliff']) expect(sortFeature('wall', line({ kind: k }))).toBe(k)
    expect(sortFeature('gate', feat(1, [pts([0, 0])], { kind: 'stile' }))).toBe('gate')
    expect(sortFeature('roads', line({ kind: 'path', kind_detail: 'bridleway' }))).toBe('path')
    expect(sortFeature('roads', line({ kind: 'path', kind_detail: 'footway' }))).toBe('footway')
    expect(sortFeature('roads', line({ kind: 'path', kind_detail: 'track' }))).toBe('track')
    expect(sortFeature('roads', line({ kind: 'major_road', kind_detail: 'trunk_link' }))).toBe('trunk')
    expect(sortFeature('roads', line({ kind: 'minor_road', kind_detail: 'residential' }))).toBe('minor')
    expect(sortFeature('elsewhere', line({}))).toBeNull()
  })

  it('CU-OFF-12 every drawn layer is one the sorter makes, and walls and gates show from zoom 15 [REQ-06]', async () => {
    const pm = await import('protomaps-leaflet')
    const s = offlineStyle(pm, markWords(t))
    const layers = new Set([...s.paintRules, ...s.labelRules].map((r) => r.dataLayer))
    for (const k of ['wall', 'fence', 'hedge', 'cliff', 'gate', 'building', 'path', 'footway', 'track', 'stream']) expect(layers, k).toContain(k)
    for (const k of ['wall', 'fence', 'hedge', 'gate']) expect(s.paintRules.find((r) => r.dataLayer === k)?.minzoom).toBe(15)
    for (const r of [...s.paintRules, ...s.labelRules]) expect(['base', 'detail']).toContain(r.dataSource)
    expect(s.paintRules.at(-1)?.dataLayer).toBe('gate')
  })

  it('CU-OFF-13 every unnamed mark has a word, and widths grow with the zoom [REQ-06]', () => {
    const words = markWords(t)
    for (const k of MARKS) expect(words[k], k).toMatch(/^[A-Z]/)
    expect(widthAt([0, 0, 0, 2, 4, 8], 15)).toBe(3)
    expect(widthAt([1, 0, 0, 2, 4, 8], 3)).toBe(1)
    expect(widthAt([0, 0, 0, 2, 4, 8], 22)).toBe(8)
  })
})

describe('OfflineLayer', () => {
  const el = () => document.createElement('div')
  const instead = () => {
    const calls: string[] = []
    const layer: BaseLayer = {
      id: 'overview',
      attach: async () => void calls.push('attach'),
      detach: () => void calls.push('detach'),
      status: () => 'ok',
      attribution: (): AttributionItem[] => [{ text: 'small', href: 'x' }],
    }
    return { calls, layer }
  }

  it('CU-OFF-14 draws the offline map, marks the map as such, and credits OpenStreetMap [REQ-06]', async () => {
    const box = el()
    const i = instead()
    const added: unknown[] = []
    const layer = new OfflineLayer({
      open: async () => ({}) as OpenMap, words: {}, instead: i.layer, log: () => undefined,
      makeLayer: async () => ({ addTo: (m: unknown) => added.push(m), remove: () => undefined }) as never,
    })
    await layer.attach({ getContainer: () => box } as never)
    expect(added).toHaveLength(1)
    expect(layer.status()).toBe('ok')
    expect(box.getAttribute('data-base')).toBe('offline')
    expect(layer.attribution()[0]?.text).toContain('OpenStreetMap')
    expect(i.calls).toEqual([])
    layer.detach()
    expect(box.hasAttribute('data-base')).toBe(false)
    expect(layer.status()).toBe('off')
  })

  it('CU-OFF-15 when the offline map cannot be opened, the overview is drawn in its place and the reason is logged [REQ-06]', async () => {
    const i = instead()
    const said: string[] = []
    const layer = new OfflineLayer({ open: async () => Promise.reject(new Error('a piece is missing')), words: {}, instead: i.layer, log: (m) => said.push(m) })
    await layer.attach({} as never)
    expect(i.calls).toEqual(['attach'])
    expect(layer.status()).toBe('ok')
    expect(layer.attribution()[0]?.text).toBe('small')
    expect(said[0]).toContain('a piece is missing')
    layer.detach()
    expect(i.calls).toEqual(['attach', 'detach'])
  })

  it('CU-OFF-16 a map that is not the two archives expected is refused, in words [REQ-06]', async () => {
    await expect(openMap(async () => new ArrayBuffer(0), async () => ({}))).rejects.toThrow(/map.json/)
    // the overview file goes to zoom 9 only
    const fs = (await import('node:fs')) as unknown as { readFileSync(p: string): Uint8Array }
    const b = fs.readFileSync('../scripts/app/basemap/gb-ni-z9-20261208.pmtiles')
    const size = 1 << 20
    const a = { bytes: b.length, pieces: Math.ceil(b.length / size), sha256: '' }
    const load = async (name: string) => {
      const n = Number(/(\d+)\.mappart$/.exec(name)?.[1])
      return Uint8Array.prototype.slice.call(b, n * size, (n + 1) * size).buffer as ArrayBuffer
    }
    await expect(openMap(load, async () => ({ version: 't', pieceBytes: size, base: a, detail: a }))).rejects.toThrow(/zoom 9/)
    // and the pieces read as the whole file does
    const p = new PMTiles(new PieceSource('base', a.bytes, size, load))
    expect((await p.getHeader()).maxZoom).toBe(9)
    expect(await p.getZxy(9, 252, 162)).toBeDefined()
  })
})
