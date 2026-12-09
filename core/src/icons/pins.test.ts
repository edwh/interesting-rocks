import { describe, expect, it } from 'vitest'
import {
  CLUSTER_RADIUS_PX, DISABLE_CLUSTERING_ZOOM, clusterDiameter, fmtCount, pinClasses, pinGeometry, pinSpriteKey, pinVariant,
} from './pins'

describe('pinVariant (WEB-061)', () => {
  it('CU-PIN-01 access limited, gone, open and unknown each pick their class [REQ-03][REQ-04]', () => {
    expect(pinClasses(pinVariant({ access: 0 }))).toEqual(['pin', 'open'])
    expect(pinClasses(pinVariant({ access: 1 }))).toEqual(['pin', 'limited'])
    expect(pinClasses(pinVariant({ access: 2 }))).toEqual(['pin', 'unknown'])
    expect(pinClasses(pinVariant({ access: 3 }))).toEqual(['pin', 'gone'])
  })
  it('CU-PIN-02 several parts, visited and wanted add their classes, and the badges can show together [REQ-03]', () => {
    expect(pinClasses(pinVariant({ access: 1, count: 3, visited: true, wanted: true }))).toEqual(['pin', 'limited', 'multi', 'visited', 'wanted'])
    expect(pinClasses(pinVariant({ access: 0, visited: true }))).toEqual(['pin', 'open', 'visited'])
    expect(pinClasses(pinVariant({ access: 0, wanted: true }))).toEqual(['pin', 'open', 'wanted'])
  })
  it('CU-PIN-03 a count of 1, none or null is a single pin; only more than 1 is several parts [REQ-03]', () => {
    for (const count of [undefined, null, 0, 1]) expect(pinVariant({ access: 0, count }).multi).toBe(false)
    expect(pinVariant({ access: 0, count: 2 }).multi).toBe(true)
  })
  it('CU-PIN-04 an access that is not a code is drawn as unknown, never as open [REQ-03][REQ-04]', () => {
    expect(pinVariant({ access: 9 as never }).access).toBe('unknown')
  })
  it('CU-PIN-05 every combination has its own sprite key and none is shared [REQ-03]', () => {
    const keys = new Set<string>()
    for (const access of [0, 1, 2, 3] as const) for (const count of [1, 2]) for (const visited of [false, true]) for (const wanted of [false, true]) for (const mini of [false, true]) {
      keys.add(pinSpriteKey(5, pinVariant({ access, count, visited, wanted }), mini))
    }
    expect(keys.size).toBe(4 * 2 * 2 * 2 * 2)
    expect(pinSpriteKey(5, pinVariant({ access: 0 }), false)).not.toBe(pinSpriteKey(6, pinVariant({ access: 0 }), false))
  })
})

describe('pinGeometry (WEB-060, S-03)', () => {
  const g = (o: Parameters<typeof pinVariant>[0], mini = false) => pinGeometry(pinVariant(o), mini)
  it('CU-PIN-06 a pin is 20 px, 24 px with several parts and 16 px as a mini pin, with a 48 px tap target [REQ-03]', () => {
    expect(g({ access: 0 }).diameter).toBe(20)
    expect(g({ access: 0, count: 2 }).diameter).toBe(24)
    expect(g({ access: 0 }, true).diameter).toBe(16)
    expect(g({ access: 0, count: 2 }, true).diameter).toBe(16)
    expect(g({ access: 0 }).hitTarget).toBe(48)
  })
  it('CU-PIN-07 an ordinary pin has a 2 px white rim, a layer-coloured fill, an 11 px glyph and a shadow [REQ-03]', () => {
    expect(g({ access: 0 })).toMatchObject({
      rim: { width: 2, style: 'solid', colour: 'white' }, fill: 'layer', glyph: { size: 11, colour: 'ink' },
      rings: [], shadow: { dy: 1, blur: 3, alpha: 0.45 },
    })
    expect(g({ access: 2 })).toMatchObject({ rim: { style: 'solid' }, fill: 'layer', rings: [] })
  })
  it('CU-PIN-08 limited adds a second 2 px ring in the layer colour outside the white one [REQ-03][REQ-04]', () => {
    expect(g({ access: 1 }).rings).toEqual([{ width: 2, colour: 'white' }, { width: 2, colour: 'layer' }])
    expect(g({ access: 1 }, true).rings).toEqual([{ width: 1.5, colour: 'panel' }, { width: 1.5, colour: 'layer' }])
  })
  it('CU-PIN-09 gone is a white pin with a dashed 2 px border and the glyph in the layer colour [REQ-03][REQ-04]', () => {
    expect(g({ access: 3 })).toMatchObject({ rim: { width: 2, style: 'dashed', colour: 'layer' }, fill: 'white', glyph: { colour: 'layer' } })
  })
  it('CU-PIN-10 badges: visited is a 13 px dark disc top right, wanted a 13 px gold disc top left, mini pins have none [REQ-03][REQ-09]', () => {
    const both = g({ access: 0, visited: true, wanted: true })
    expect(both.badges).toEqual([
      { kind: 'visited', size: 13, top: -6, right: -7, fill: '#1d2320', glyph: '#ffffff', ring: 1.5 },
      { kind: 'wanted', size: 13, top: -7, left: -7, fill: '#eda100', glyph: '#1d2320', ring: 1.5 },
    ])
    expect(g({ access: 0 }).badges).toEqual([])
    expect(g({ access: 0, visited: true, wanted: true }, true).badges).toEqual([])
  })
  it('CU-PIN-11 a mini pin has a 1.5 px rim, a 9 px glyph and no shadow [REQ-03]', () => {
    expect(g({ access: 0 }, true)).toMatchObject({ rim: { width: 1.5 }, glyph: { size: 9 }, shadow: null })
  })
})

describe('clusters (WEB-063, S-03)', () => {
  it('CU-PIN-12 the diameter is 30, 36, 42 or 48 px by how many places it holds [REQ-03]', () => {
    expect([1, 9].map(clusterDiameter)).toEqual([30, 30])
    expect([10, 99].map(clusterDiameter)).toEqual([36, 36])
    expect([100, 999].map(clusterDiameter)).toEqual([42, 42])
    expect([1000, 33135, 119573].map(clusterDiameter)).toEqual([48, 48, 48])
  })
  it('CU-PIN-13 counts have thousands separators and from 10,000 read in thousands: 33,135 is 33k [REQ-03]', () => {
    expect([0, 7, 999, 1000, 1234, 9999].map(fmtCount)).toEqual(['0', '7', '999', '1,000', '1,234', '9,999'])
    expect([10_000, 10_499, 10_500, 33_135, 119_573].map(fmtCount)).toEqual(['10k', '10k', '11k', '33k', '120k'])
  })
  it('CU-PIN-14 clusters stop at zoom 14 and gather pins within 44 px, as on the website [REQ-03]', () => {
    expect(DISABLE_CLUSTERING_ZOOM).toBe(14)
    expect(CLUSTER_RADIUS_PX).toBe(44)
  })
})
