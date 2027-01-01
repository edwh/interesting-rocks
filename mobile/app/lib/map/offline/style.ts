// How the offline map looks. It is for finding a thing on the ground, so what you can see from where you stand is
// strongest close in: walls, gates and stiles, paths, streams, buildings. The ground is pale, so that the pins stand out.
//
// Every feature is sorted once into a layer named for how it is drawn (sortFeature); the rules below then need no
// filters. Paint rules are drawn in order. Labels are placed in order, and one that would touch another is left out.
import type { LabelRule, PaintRule } from 'protomaps-leaflet'
import { AlongLine, RoadNumber } from './names'
import type { Feat, Pt } from './cut'

type Pm = typeof import('protomaps-leaflet')

export const LAND = '#f5f2ea'
export const WATER = '#a9d2e2'
const WOOD = '#bcdaa9'
const TOWN = '#e8e3dc'
const BUILDING = '#d3c6b8'
const BUILDING_EDGE = '#a5978a'
const WALL = '#4c4742'
const FENCE = '#7d766e'
const HEDGE = '#4f9440'
const PATH = '#b4532f'
const INK = '#2c2925'
const HALO = 'rgba(255, 255, 255, 0.9)'
const FACE = 'system-ui, sans-serif'

/** Widths in pixels at zooms 8, 10, 12, 14, 16 and 18, and what lies between. */
type Widths = readonly [number, number, number, number, number, number]

export function widthAt(w: Widths, zoom: number): number {
  const at = Math.min(5, Math.max(0, (zoom - 8) / 2))
  const i = Math.min(4, Math.floor(at))
  return (w[i] as number) + ((w[i + 1] as number) - (w[i] as number)) * (at - i)
}

interface Road {
  from: number
  fill: string
  edge?: string
  widths: Widths
}

// Least important first: that is the order they are drawn in.
const ROADS: Record<string, Road> = {
  service: { from: 14, fill: '#ffffff', edge: '#cbc4bb', widths: [0, 0, 0, 1.2, 4, 9] },
  minor: { from: 12, fill: '#ffffff', edge: '#bdb5ab', widths: [0, 0, 0.7, 2.6, 8, 17] },
  tertiary: { from: 11, fill: '#ffffff', edge: '#9f968c', widths: [0, 0.5, 1.5, 4, 10, 19] },
  secondary: { from: 9, fill: '#f8f0a8', edge: '#b3a24a', widths: [0.5, 1, 2.3, 5, 11, 20] },
  primary: { from: 8, fill: '#fbd59b', edge: '#c08c3c', widths: [0.7, 1.4, 3, 5.6, 12, 21] },
  trunk: { from: 6, fill: '#f6b394', edge: '#bd6a45', widths: [1, 1.8, 3.4, 6, 12.5, 22] },
  motorway: { from: 5, fill: '#e990a0', edge: '#b04a63', widths: [1.2, 2.2, 4, 7, 14, 24] },
}

const MINOR = new Set(['residential', 'unclassified', 'living_street', 'road', 'pedestrian'])
const TRACK = new Set(['track'])

/** A place's size, 0 the biggest. */
const PLACES = ['city', 'town', 'village', 'hamlet'] as const

/** The layer a feature is drawn in, or null when it is not drawn. */
export function sortFeature(layer: string, f: Feat): string | null {
  const kind = String(f.props.kind ?? '')
  const detail = String(f.props.kind_detail ?? '')
  switch (layer) {
    case 'earth':
      return 'land'
    case 'landcover':
      return kind === 'forest' ? 'far_wood' : kind === 'urban_area' ? 'far_town' : null
    case 'landuse':
      return kind === 'wood' || kind === 'forest' ? 'wood' : 'town'
    case 'water':
      if (f.geomType === 3) return 'water'
      if (f.geomType === 1) return f.props.name ? 'water_name' : null
      return kind === 'river' || kind === 'canal' ? 'river' : 'stream'
    case 'boundaries':
      return kind === 'country' || kind === 'region' ? 'boundary' : null
    case 'roads': {
      if (kind === 'rail') return 'rail'
      if (kind === 'ferry') return 'ferry'
      if (kind === 'aeroway') return 'service'
      const main = detail.replace(/_link$/, '')
      if (main in ROADS) return main
      if (kind === 'highway') return 'motorway'
      if (MINOR.has(main)) return 'minor'
      if (TRACK.has(main)) return 'track'
      if (detail === 'footway' || detail === 'steps') return 'footway'
      if (kind === 'path') return 'path'
      return 'minor'
    }
    case 'places': {
      if (kind === 'neighbourhood' || kind === 'macrohood') return 'suburb'
      if (kind !== 'locality') return null
      return (PLACES as readonly string[]).includes(detail) ? detail : 'hamlet'
    }
    case 'pois':
      return kind === 'peak' ? 'peak' : kind === 'station' ? 'station' : kind === 'parking' ? 'parking' : null
    case 'wall':
      return kind
    case 'bld':
      return 'building'
    case 'gate':
      return 'gate'
    case 'poi':
      return 'landmark'
    default:
      return null
  }
}

/** What an unnamed landmark is called on the map. Kinds not here are drawn only when they have a name. */
export type Words = Readonly<Record<string, string>>

/** The unnamed things worth a word, by OpenStreetMap's name for them; the words are `map.mark.*` of the catalogue. */
export const MARKS = ['cairn', 'cave_entrance', 'memorial', 'parking', 'post_box', 'rock', 'ruins', 'shelter', 'spring', 'stone', 'survey_point', 'telephone', 'toilets'] as const

export function markWords(t: (key: `map.mark.${(typeof MARKS)[number]}`) => string): Words {
  return Object.fromEntries(MARKS.map((k) => [k, t(`map.mark.${k}`)]))
}

/** A gate is a small barred plate, a stile the same with an H. Both are ways through, so they look alike on purpose. */
function drawGate(ctx: CanvasRenderingContext2D, geom: Pt[][], zoom: number, f: Feat): void {
  const r = zoom < 16 ? 2.2 : zoom < 17 ? 3.4 : 5
  for (const part of geom)
    for (const p of part) {
      ctx.save()
      ctx.translate(p.x, p.y)
      ctx.fillStyle = '#ffffff'
      ctx.strokeStyle = INK
      ctx.lineWidth = zoom < 17 ? 1 : 1.3
      ctx.beginPath()
      ctx.arc(0, 0, r + 1.6, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      if (zoom >= 16) {
        ctx.beginPath()
        if (f.props.kind === 'stile') {
          for (const x of [-r * 0.5, r * 0.5]) {
            ctx.moveTo(x, -r * 0.75)
            ctx.lineTo(x, r * 0.75)
          }
          for (const y of [-r * 0.25, r * 0.3]) {
            ctx.moveTo(-r * 0.5, y)
            ctx.lineTo(r * 0.5, y)
          }
        } else {
          ctx.rect(-r * 0.75, -r * 0.5, r * 1.5, r)
          ctx.moveTo(-r * 0.75, 0)
          ctx.lineTo(r * 0.75, 0)
        }
        ctx.stroke()
      }
      ctx.restore()
    }
}

export function offlineStyle(pm: Pm, words: Words): { paintRules: PaintRule[]; labelRules: LabelRule[]; backgroundColor: string } {
  const base = (dataLayer: string, symbolizer: PaintRule['symbolizer'], minzoom?: number, maxzoom?: number): PaintRule => ({ dataSource: 'base', dataLayer, symbolizer, minzoom, maxzoom })
  const close = (dataLayer: string, minzoom: number, symbolizer: PaintRule['symbolizer']): PaintRule => ({ dataSource: 'detail', dataLayer, symbolizer, minzoom })
  const fill = (color: string, opacity = 1) => new pm.PolygonSymbolizer({ fill: color, opacity })
  const line = (color: string, w: Widths, more: object = {}) => new pm.LineSymbolizer({ color, width: (z: number) => widthAt(w, z), lineCap: 'round', lineJoin: 'round', ...more })
  const dashed = (color: string, w: Widths, dash: number[]) => new pm.LineSymbolizer({ color, width: 0, dash, dashColor: color, dashWidth: (z: number) => widthAt(w, z), skip: true, lineCap: 'butt' })

  const roads = Object.entries(ROADS)
  const paintRules: PaintRule[] = [
    base('land', fill(LAND)),
    base('far_town', fill(TOWN), undefined, 9),
    base('far_wood', fill(WOOD, 0.6), undefined, 9),
    base('town', fill(TOWN), 10),
    base('wood', fill(WOOD), 10),
    base('stream', line('#7dbad1', [0, 0, 0.5, 1, 1.8, 3]), 12),
    base('river', line(WATER, [0.5, 1, 2, 3.5, 7, 12]), 8),
    base('water', fill(WATER)),
    base('boundary', dashed('#9a8fa0', [0.8, 1, 1.2, 1.2, 1.2, 1.2], [6, 4]), 4),
    close('building', 15, new pm.PolygonSymbolizer({ fill: BUILDING, stroke: BUILDING_EDGE, width: (z: number) => (z < 16 ? 0.4 : 0.8) })),
    base('ferry', dashed('#5b94ab', [0.6, 0.8, 1, 1, 1, 1], [5, 4]), 9),
    close('cliff', 15, dashed('#857a6d', [0, 0, 0, 1.4, 2.4, 3.4], [2, 2])),
    close('hedge', 15, line(HEDGE, [0, 0, 0, 1, 2, 3.2])),
    close('fence', 15, dashed(FENCE, [0, 0, 0, 0.7, 1.1, 1.5], [5, 2])),
    close('wall', 15, line(WALL, [0, 0, 0, 0.8, 1.5, 2.2])),
    base('track', line('rgba(255, 255, 255, 0.75)', [0, 0, 0, 2, 4, 6]), 14),
    base('track', dashed('#96602c', [0, 0, 0.5, 1.2, 2, 2.6], [8, 3]), 13),
    // Footways fill a town; paths and bridleways are what you follow across country, so they show from further out.
    base('footway', dashed(PATH, [0, 0, 0, 0.5, 1.5, 2.2], [3, 3]), 15),
    base('path', line('rgba(255, 255, 255, 0.75)', [0, 0, 0, 1.6, 3.6, 5]), 15),
    base('path', dashed(PATH, [0, 0, 0.4, 0.8, 1.7, 2.3], [4, 3]), 13),
    // Edges first, then the roads over them, so that junctions join up.
    ...roads.map(([name, r]) => base(name, new pm.LineSymbolizer({ color: r.edge ?? r.fill, width: (z: number) => widthAt(r.widths, z) + (z < 14 ? 0.8 : 1.6), lineCap: 'round', lineJoin: 'round' }), Math.max(r.from, 11))),
    ...roads.map(([name, r]) => base(name, new pm.LineSymbolizer({ color: (z: number) => (z < 11 ? (r.edge ?? r.fill) : r.fill), width: (z: number) => widthAt(r.widths, z), lineCap: 'round', lineJoin: 'round' }), r.from)),
    base('rail', line('#77716b', [0.5, 0.7, 1, 1.6, 2.6, 3.4]), 9),
    base('rail', dashed('#ffffff', [0, 0, 0, 0.8, 1.4, 2], [6, 6]), 14),
    // A gate goes over everything it might sit on.
    close('gate', 15, { draw: drawGate as never }),
  ]

  const text = (dataLayer: string, minzoom: number, font: string, fillColor: string, more: Partial<LabelRule> = {}): LabelRule => ({
    dataSource: 'base',
    dataLayer,
    minzoom,
    symbolizer: new pm.CenteredTextSymbolizer({ labelProps: ['name'], fill: fillColor, stroke: HALO, width: 3, font: `${font} ${FACE}`, lineHeight: 1.1 }),
    sort: (a, b) => Number(a.min_zoom ?? 99) - Number(b.min_zoom ?? 99),
    ...more,
  })
  const along = (dataLayer: string, minzoom: number, font: string, fillColor: string, apart: number, above = 0): LabelRule => ({
    dataSource: 'base',
    dataLayer,
    minzoom,
    symbolizer: new AlongLine({ font: `${font} ${FACE}`, fill: fillColor, halo: HALO, apart, above }, (_z, f) => f.props.name as string | undefined) as never,
  })
  const number = (dataLayer: string, minzoom: number): LabelRule => {
    const r = ROADS[dataLayer] as Road
    return { dataSource: 'base', dataLayer, minzoom, symbolizer: new RoadNumber({ font: `600 10px ${FACE}`, fill: INK, plate: r.fill, edge: r.edge ?? INK, apart: 300 }) as never }
  }
  const landmark = (named: boolean, minzoom: number): LabelRule => ({
    dataSource: 'detail',
    dataLayer: 'landmark',
    minzoom,
    filter: (_z, f) => (named ? Boolean(f.props.name) : !f.props.name && String(f.props.kind) in words),
    symbolizer: new pm.GroupSymbolizer([
      new pm.CircleSymbolizer({ radius: 2.4, fill: '#6b3fa0', stroke: '#ffffff', width: 1 }),
      new pm.OffsetTextSymbolizer({
        labelProps: (_z: number, f) => {
          const p = (f as unknown as Feat).props
          if (!p.name) p.word = words[String(p.kind)] ?? ''
          return [p.name ? 'name' : 'word']
        },
        fill: '#55307f',
        stroke: HALO,
        width: 3,
        lineHeight: 1.1,
        offsetX: 5,
        offsetY: 5,
        font: `500 10px ${FACE}`,
      }),
    ]),
  })

  const labelRules: LabelRule[] = [
    text('city', 5, '700 15px', INK),
    text('town', 8, '600 13px', INK, { filter: (z, f) => z > Number(f.props.min_zoom ?? 0) }),
    text('village', 11, '600 12px', INK, { filter: (z, f) => z >= Number(f.props.min_zoom ?? 0) }),
    number('motorway', 9),
    number('trunk', 10),
    number('primary', 11),
    text('suburb', 13, '600 11px', '#5d554c'),
    text('hamlet', 13, '500 11px', INK),
    number('secondary', 13),
    ...(['trunk', 'primary', 'secondary', 'tertiary', 'minor'] as const).map((r) => along(r, r === 'minor' ? 15 : 14, r === 'minor' ? '500 11px' : '600 11px', INK, 220)),
    along('track', 16, '500 10px', '#6f431b', 260, 8),
    along('footway', 16, '500 10px', '#8a3c1e', 260, 8),
    along('path', 16, '500 10px', '#8a3c1e', 260, 8),
    along('river', 13, 'italic 500 11px', '#2f6d88', 300),
    along('stream', 15, 'italic 500 10px', '#2f6d88', 260, 7),
    text('water_name', 12, 'italic 500 11px', '#2f6d88'),
    { ...landmark(true, 17) },
    { ...landmark(false, 17) },
    {
      dataSource: 'base', dataLayer: 'peak', minzoom: 13,
      symbolizer: new pm.GroupSymbolizer([
        new pm.CircleSymbolizer({ radius: 2, fill: '#7a5a34', stroke: '#ffffff', width: 1 }),
        new pm.OffsetTextSymbolizer({ labelProps: ['name'], fill: '#5f4526', stroke: HALO, width: 3, lineHeight: 1.1, offsetX: 4, offsetY: 4, font: `500 10px ${FACE}` }),
      ]),
    },
    {
      dataSource: 'base', dataLayer: 'station', minzoom: 13,
      symbolizer: new pm.GroupSymbolizer([
        new pm.CircleSymbolizer({ radius: 3, fill: '#a3293d', stroke: '#ffffff', width: 1 }),
        new pm.OffsetTextSymbolizer({ labelProps: ['name'], fill: '#a3293d', stroke: HALO, width: 3, lineHeight: 1.1, offsetX: 5, offsetY: 5, font: `600 10px ${FACE}` }),
      ]),
    },
  ]
  return { paintRules, labelRules, backgroundColor: WATER }
}
