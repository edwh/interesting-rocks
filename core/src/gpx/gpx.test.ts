import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildGpx, gpxFileName, stripInvalidXml, type GpxPlace } from './gpx'

const SITE = 'https://edwh.github.io/interesting-rocks/'
const NOW = Date.parse('2026-12-08T10:15:00.000Z')

const FOLD: GpxPlace = {
  id: 'sheepfold-rydal', name: 'Sheepfold at Rydal', lat5: 5445123, lon5: -299871, layerName: 'Andy Goldsworthy', kind: 'Sheepfold',
  place: 'Rydal, Cumbria', about: 'A "fold" & more.', note: null, grid: 'NY 36556 06226', accessLabel: 'Free public access', visitedOn: '2026-12-05',
}
const BARE: GpxPlace = { id: 'plain-1', name: 'Plain <one>', lat5: 5100000, lon5: -100000, layerName: 'Plaques' }

const GOLDEN = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Interesting Rocks" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>Interesting Rocks</name>
    <link href="https://edwh.github.io/interesting-rocks/"><text>Interesting Rocks</text></link>
    <time>2026-12-08T10:15:00.000Z</time>
  </metadata>
  <wpt lat="54.45123" lon="-2.99871">
    <name>Sheepfold at Rydal</name>
    <desc>Andy Goldsworthy. Rydal, Cumbria. A &quot;fold&quot; &amp; more.. Grid ref NY 36556 06226. Free public access. Visited 2026-12-05</desc>
    <link href="https://edwh.github.io/interesting-rocks/#sheepfold-rydal"><text>Sheepfold at Rydal</text></link>
    <type>Sheepfold</type>
  </wpt>
  <wpt lat="51" lon="-1">
    <name>Plain &lt;one&gt;</name>
    <desc>Plaques</desc>
    <link href="https://edwh.github.io/interesting-rocks/#plain-1"><text>Plain &lt;one&gt;</text></link>
    <type>Plaques</type>
  </wpt>
</gpx>
`
const opts = { title: 'Interesting Rocks', siteUrl: SITE, nowMs: NOW }

describe('buildGpx (WEB-100)', () => {
  it('CU-GPX-01 the file matches the golden text: GPX 1.1, metadata, one named waypoint per place [REQ-04]', () => {
    expect(buildGpx([FOLD, BARE], opts)).toBe(GOLDEN)
  })
  it('CU-GPX-02 no places is a valid file with no waypoints [REQ-04]', () => {
    const g = buildGpx([], opts)
    expect(g).toContain('</metadata>\n\n</gpx>')
    expect(g).not.toContain('<wpt')
  })
  it('CU-GPX-03 the description joins layer, place, about, note, grid ref, access and visit with ". " and drops empties [REQ-04]', () => {
    const g = buildGpx([{ ...BARE, place: 'Here', note: 'Mind the step', accessLabel: 'Lost or unconfirmed' }], opts)
    expect(g).toContain('<desc>Plaques. Here. Mind the step. Lost or unconfirmed</desc>')
  })
  it('CU-GPX-04 the type is the kind, or the layer name when there is none (BUG-017) [REQ-04]', () => {
    expect(buildGpx([{ ...BARE, kind: 'Listed building, Grade II*' }], opts)).toContain('<type>Listed building, Grade II*</type>')
    expect(buildGpx([{ ...BARE, kind: null }], opts)).toContain('<type>Plaques</type>')
    expect(buildGpx([{ ...BARE, kind: '' }], opts)).toContain('<type>Plaques</type>')
  })
  it('CU-GPX-05 links point at the public site, not at wherever the file was made (BUG-017) [REQ-04]', () => {
    const g = buildGpx([BARE], { ...opts, siteUrl: 'https://example.org/map/#old' })
    expect(g).toContain('<link href="https://example.org/map/#plain-1">')
    expect(g).toContain('<link href="https://example.org/map/"><text>Interesting Rocks</text></link>')
  })
  it('CU-GPX-06 text is XML-escaped: & < > and quotes, in text and in attributes [REQ-04]', () => {
    const g = buildGpx([{ ...BARE, id: 'a"b&c', name: 'A & B "C" <D>' }], { ...opts, title: 'T & "U"' })
    expect(g).toContain('<name>A &amp; B &quot;C&quot; &lt;D&gt;</name>')
    expect(g).toContain('href="https://edwh.github.io/interesting-rocks/#a&quot;b&amp;c"')
    expect(g).toContain('creator="T &amp; &quot;U&quot;"')
  })
  it('CU-GPX-07 control characters that XML 1.0 forbids are removed, tabs and new lines kept (BUG-017) [REQ-04]', () => {
    const g = buildGpx([{ ...BARE, name: 'A\u0000B\u0008C\u000BD\u001FE￿F\tG\nH', about: 'x\u0007y' }], opts)
    expect(g).toContain('<name>ABCDEF\tG\nH</name>')
    expect(g).toContain('<desc>Plaques. xy</desc>')
    // eslint-disable-next-line no-control-regex
    expect(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/.test(g)).toBe(false)
  })
  it('CU-GPX-08 a lone surrogate, which cannot be written in UTF-8, is removed and a real pair is kept [REQ-04]', () => {
    expect(stripInvalidXml('a\uD800b')).toBe('ab')
    expect(stripInvalidXml('a\uDC00b')).toBe('ab')
    expect(stripInvalidXml('a\u{1F600}b')).toBe('a\u{1F600}b')
  })
  it('CU-GPX-09 the position is written as the place has it, so a place at its corrected position is exported there (WEB-100) [REQ-04]', () => {
    expect(buildGpx([{ ...BARE, lat5: 5445120, lon5: -299870 }], opts)).toContain('<wpt lat="54.4512" lon="-2.9987">')
  })
  it('CU-GPX-10 the time comes from the argument, never the clock [REQ-04]', () => {
    expect(buildGpx([], { ...opts, nowMs: Date.parse('2030-01-02T03:04:05.678Z') })).toContain('<time>2030-01-02T03:04:05.678Z</time>')
  })
  it('CU-GPX-11 the words "Grid ref" and "Visited" can be replaced [REQ-04]', () => {
    const g = buildGpx([FOLD], { ...opts, labels: { gridRef: 'Cyfeirnod', visited: 'Ymwelwyd' } })
    expect(g).toContain('Cyfeirnod NY 36556 06226')
    expect(g).toContain('Ymwelwyd 2026-12-05')
  })
  it('CU-GPX-12 every place of a long list gets a waypoint, with no cap (WEB-100) [REQ-04]', () => {
    const many = Array.from({ length: 1500 }, (_, i) => ({ ...BARE, id: `p${i}`, name: `P${i}` }))
    expect(buildGpx(many, opts).match(/<wpt /g)).toHaveLength(1500)
  })
})

describe('gpxFileName (WEB-100)', () => {
  it('CU-GPX-15 the credits go in the file\'s own description, one line each and escaped, where GPX 1.1 has it: after the name [REQ-04][REQ-13]', () => {
    const g = buildGpx([BARE], { ...opts, credits: ['Milestones: © The Milestone Society', 'Wells: A & B'] })
    expect(g).toContain('    <name>Interesting Rocks</name>\n    <desc>Milestones: © The Milestone Society\nWells: A &amp; B</desc>\n    <link ')
    expect(buildGpx([BARE], { ...opts, credits: [] })).toBe(buildGpx([BARE], opts))
  })
  it('CU-GPX-13 the file is want-to-visit.gpx for the wishlist and interesting-rocks.gpx for any other list [REQ-04]', () => {
    expect(gpxFileName(true)).toBe('want-to-visit.gpx')
    expect(gpxFileName(false)).toBe('interesting-rocks.gpx')
  })
})

describe('against the website\'s own buildGpx (WEB-100)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    ;(globalThis as Record<string, unknown>).location = { origin: 'https://edwh.github.io', pathname: '/interesting-rocks/' }
  })
  afterEach(() => {
    vi.useRealTimers()
    delete (globalThis as Record<string, unknown>).location
  })
  it('CU-GPX-14 for the same places the output is identical to the website\'s, apart from what BUG-017 fixes [REQ-04]', async () => {
    // @ts-expect-error the website's own JavaScript has no type declarations
    const web = (await import('../../../js/gpx.js')) as { buildGpx: (l: unknown[], o: unknown) => string }
    const wanted = [FOLD, BARE, { ...FOLD, id: 'b', name: 'Quote \' and "double"', accessLabel: null, visitedOn: null, place: null }]
    const asWeb = wanted.map((p) => ({ id: p.id, name: p.name, ll: [p.lat5 / 1e5, p.lon5 / 1e5], kind: p.kind, place: p.place, about: p.about, note: p.note, grid: p.grid, layer: p.layerName }))
    const byId = new Map(wanted.map((p) => [p.id, p]))
    const theirs = web.buildGpx(asWeb, {
      title: 'Interesting Rocks',
      layerName: (s: { layer: string }) => s.layer,
      accessLabel: (s: { id: string }) => byId.get(s.id)?.accessLabel,
      visitedDate: (s: { id: string }) => byId.get(s.id)?.visitedOn,
    })
    expect(buildGpx(wanted, opts)).toBe(theirs)
  })
})
