import { describe, expect, it } from 'vitest'
import { MemoryFiles } from '@rocks/core/ports'
import { LAYERS, MemoryPlaces, place } from './fixtures'
import { makeGpx, shareGpx } from './gpx'

const A = place({ id: 'a-1', name: 'Sheep & fold <1>', layer: 0, lat5: 5405000, lon5: -250000, place: 'Cumbria', access: 1 })
const B = place({ id: 'b-1', name: 'Tab\u0001le well', layer: 1, lat5: 5402000, lon5: -251000, grade: 'I' })
const request = (o: Partial<Parameters<typeof makeGpx>[1]> = {}) => ({
  places: [A, B], layers: LAYERS, visited: new Map([['b-1', '2026-12-05']]), wantedOnly: false, nowMs: Date.UTC(2026, 11, 9, 12), siteUrl: 'https://edwh.github.io/interesting-rocks/', ...o,
})

describe('GPX from the list', () => {
  it('AU-LISTGPX-01 one waypoint per place of the whole list, escaped, with the kind as type, the access in words and the visit [REQ-03][REQ-04]', async () => {
    const store = new MemoryPlaces([A, B])
    const f = await makeGpx(store.asStore(), request())
    expect(f.fileName).toBe('interesting-rocks.gpx')
    expect(f.text.match(/<wpt /g)).toHaveLength(2)
    expect(f.text).toContain('<name>Sheep &amp; fold &lt;1&gt;</name>')
    expect(f.text).not.toContain('\u0001')
    expect(f.text).toContain('<type>Grade I listed</type>')
    expect(f.text).toContain('<type>Andy Goldsworthy</type>')
    expect(f.text).toContain('Visited 2026-12-05')
    expect(f.text).toContain('Cumbria. Paid entry or booking')
    expect(f.text).toContain('Holy wells. Free public access')
    expect(f.text).toContain('href="https://edwh.github.io/interesting-rocks/#a-1"')
    expect(f.text).toContain('<time>2026-12-09T12:00:00.000Z</time>')
  })

  it('AU-LISTGPX-04 the file carries the credit of each layer it has places of, and of no other [REQ-04][REQ-13]', async () => {
    const store = new MemoryPlaces([A, B])
    const layers = LAYERS.map((l) => ({ ...l, attribution: `© The makers of ${l.key}.` }))
    const f = await makeGpx(store.asStore(), request({ places: [A], layers }))
    const own = layers.find((l) => l.idx === A.layer)!
    expect(/<metadata>([\s\S]*?)<\/metadata>/.exec(f.text)?.[1]).toContain(`<desc>${own.name}: © The makers of ${own.key}.</desc>`)
    expect(f.text.match(/The makers of/g)).toHaveLength(1)
  })

  it('AU-LISTGPX-02 the wishlist has its own file name and goes through the share sheet as GPX [REQ-09]', async () => {
    const files = new MemoryFiles()
    const store = new MemoryPlaces([A, B])
    const result = await shareGpx(files, store.asStore(), request({ wantedOnly: true }))
    expect(result).toBe('shared')
    expect(files.exported).toHaveLength(1)
    expect(files.exported[0]?.fileName).toBe('want-to-visit.gpx')
    expect(files.exported[0]?.mime).toBe('application/gpx+xml')
  })

  it('AU-LISTGPX-03 more places than one batch are all written, in the order of the list [REQ-04]', async () => {
    const rows = Array.from({ length: 130 }, (_, i) => place({ id: `p${i}`, name: `P${i}`, layer: 0 }))
    const store = new MemoryPlaces(rows)
    const f = await makeGpx(store.asStore(), request({ places: rows, visited: new Map() }))
    expect(f.text.match(/<wpt /g)).toHaveLength(130)
    expect(f.text.indexOf('<name>P0</name>')).toBeLessThan(f.text.indexOf('<name>P129</name>'))
  })
})
