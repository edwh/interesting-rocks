import { describe, expect, it } from 'vitest'
import L from 'leaflet'
import { PMTiles } from 'pmtiles'
import { MAP_ATTRIBUTION_HREF, MAP_ATTRIBUTION_TEXT } from '@rocks/core/credits'
import { BaseLayerManager, osmWanted } from './manager'
import { MemorySource, checkOverviewHeader } from './memorySource'
import { namedFlavor } from '@protomaps/basemaps'
import { OverviewLayer, makeProtomapsLayer } from './OverviewLayer'
import { OSM_FOLLOW_MAX_ZOOM, OsmLayer } from './OsmLayer'
import { PlainBackground } from './PlainBackground'
import type { AttributionItem, BaseLayer } from './BaseLayer'

async function realFile(): Promise<ArrayBuffer> {
  const fs = (await import('node:fs')) as unknown as { readFileSync(p: string): Uint8Array }
  const b = fs.readFileSync('../scripts/app/basemap/gb-ni-z9-20261208.pmtiles')
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}

/** A 127-byte header with the fields the rules read. */
function header(o: { magic?: string; version?: number; tileType?: number; minZoom?: number; maxZoom?: number; length?: number } = {}): ArrayBuffer {
  const b = new Uint8Array(o.length ?? 127)
  b.set(new TextEncoder().encode(o.magic ?? 'PMTiles'), 0)
  b[7] = o.version ?? 3
  b[99] = o.tileType ?? 1
  b[100] = o.minZoom ?? 0
  b[101] = o.maxZoom ?? 9
  return b.buffer
}

describe('checkOverviewHeader', () => {
  it('CU-BASE-01 accepts a version 3 file of vector tiles from zoom 0 to 9 [REQ-06]', () => {
    expect(checkOverviewHeader(header())).toEqual({ ok: true, minZoom: 0, maxZoom: 9 })
  })

  it('CU-BASE-02 refuses a short file, a wrong magic, another version, another tile type and another zoom range, each in words [REQ-06]', () => {
    const bad = (o: Parameters<typeof header>[0]) => {
      const r = checkOverviewHeader(header(o))
      return r.ok ? 'ok' : r.reason
    }
    expect(bad({ length: 50 })).toMatch(/shorter than a header/)
    expect(bad({ magic: 'NotTile' })).toMatch(/not a PMTiles file/)
    expect(bad({ version: 2 })).toMatch(/version 2/)
    expect(bad({ tileType: 2 })).toMatch(/tile type 2/)
    expect(bad({ minZoom: 1 })).toMatch(/zoom 1 to 9/)
    expect(bad({ maxZoom: 14 })).toMatch(/zoom 0 to 14/)
  })

  it('CU-BASE-03 accepts the committed overview file [REQ-06]', async () => {
    expect(checkOverviewHeader(await realFile())).toEqual({ ok: true, minZoom: 0, maxZoom: 9 })
  })
})

describe('MemorySource', () => {
  it('CU-BASE-04 serves slices of the file held in memory, so pmtiles reads the committed file with no HTTP at all [REQ-06]', async () => {
    const buf = await realFile()
    const source = new MemorySource(buf)
    expect(source.getKey()).toBe('overview')
    const part = await source.getBytes(0, 7)
    expect(new TextDecoder().decode(part.data)).toBe('PMTiles')
    expect(part.data.byteLength).toBe(7)
    const pm = new PMTiles(source)
    const h = await pm.getHeader()
    expect([h.minZoom, h.maxZoom]).toEqual([0, 9])
    const tile = await pm.getZxy(0, 0, 0)
    expect(tile?.data.byteLength).toBeGreaterThan(100)
  })

  it('CU-BASE-05 gives only what is there when a slice runs past the end of the file [REQ-06]', async () => {
    const source = new MemorySource(new Uint8Array([1, 2, 3, 4, 5]).buffer)
    expect(new Uint8Array((await source.getBytes(3, 10)).data)).toEqual(new Uint8Array([4, 5]))
    expect((await source.getBytes(9, 4)).data.byteLength).toBe(0)
  })
})

describe('OverviewLayer', () => {
  const box = document.createElement('div')
  const noMap = { getContainer: () => box } as unknown as L.Map
  const okLayer = () => ({ addTo: () => undefined, remove: () => undefined }) as unknown as L.Layer

  it('CU-BASE-06 fails, says so and stays failed when the file cannot be loaded [REQ-06]', async () => {
    const layer = new OverviewLayer({ load: async () => { throw new Error('404') }, makeLayer: okLayer })
    expect(layer.status()).toBe('off')
    await expect(layer.attach(noMap)).rejects.toThrow(/404/)
    expect(layer.status()).toBe('failed')
    expect(layer.attribution()).toEqual([])
  })

  it('CU-BASE-07 fails when the file is not a usable PMTiles file, before any layer is made [REQ-06]', async () => {
    let made = 0
    const layer = new OverviewLayer({ load: async () => header({ version: 2 }), makeLayer: () => { made++; return okLayer() } })
    await expect(layer.attach(noMap)).rejects.toThrow(/version 2/)
    expect(layer.status()).toBe('failed')
    expect(made).toBe(0)
  })

  it('CU-BASE-08 fails when the first tile of the file cannot be read, so a damaged file does not leave a half-drawn map [REQ-06]', async () => {
    const buf = (await realFile()).slice(0, 5000) // header and part of the first directory only
    const layer = new OverviewLayer({ load: async () => buf, makeLayer: okLayer })
    await expect(layer.attach(noMap)).rejects.toThrow()
    expect(layer.status()).toBe('failed')
  })

  it('CU-BASE-09 attaches the drawing layer for the committed file, is ok, and credits OpenStreetMap [REQ-06, REQ-13]', async () => {
    const calls: string[] = []
    let source: unknown
    const layer = new OverviewLayer({
      load: realFile,
      flavor: 'light',
      makeLayer: (s, flavor) => {
        source = s
        calls.push(`make:${flavor}`)
        return { addTo: () => { calls.push('addTo') }, remove: () => { calls.push('remove') } } as unknown as L.Layer
      },
    })
    await layer.attach(noMap)
    expect(layer.status()).toBe('ok')
    expect(calls).toEqual(['make:light', 'addTo'])
    expect(source).toBeInstanceOf(PMTiles)
    expect(layer.attribution()).toEqual([{ text: MAP_ATTRIBUTION_TEXT, href: MAP_ATTRIBUTION_HREF }])
    // The map's container is marked, so outside the file's area the sea colour shows (K7).
    expect(box.getAttribute('data-base')).toBe('overview')
    layer.detach()
    expect(box.hasAttribute('data-base')).toBe(false)
    expect(calls).toEqual(['make:light', 'addTo', 'remove'])
    expect(layer.status()).toBe('off')
    expect(layer.attribution()).toEqual([])
  })

  it('CU-BASE-22 the drawing layer paints a tile with no pictures in the overview\'s own water colour, the sea of the map, not grey [REQ-06]', async () => {
    const buf = await realFile()
    const made = (await makeProtomapsLayer(new PMTiles(new MemorySource(buf)), 'light', () => undefined)) as unknown as { backgroundColor?: string }
    // protomaps-leaflet fills every tile with the flavour's background before it draws; the land is drawn over it, so a
    // tile the file has no data for (north-east of Britain at the whole-country zoom) must come out as sea.
    expect(made.backgroundColor).toBe(namedFlavor('light').water)
    // and the map behind the tiles, outside the file's area, is the same colour (K7)
    const tokens = (await import('node:fs')) as unknown as { readFileSync(p: string, e: 'utf8'): string }
    const css = tokens.readFileSync('app/assets/tokens.css', 'utf8')
    expect(css).toContain(`--map-sea: ${namedFlavor('light').water};`)
  })

  it('CU-BASE-10 fails and removes itself when the drawing layer reports that it threw while drawing [REQ-06]', async () => {
    let report: (e: unknown) => void = () => undefined
    const calls: string[] = []
    const layer = new OverviewLayer({
      load: realFile,
      makeLayer: (_s, _f, onDrawError) => {
        report = onDrawError
        return { addTo: () => undefined, remove: () => { calls.push('remove') } } as unknown as L.Layer
      },
      onFailed: (e) => calls.push(`failed:${String(e)}`),
    })
    await layer.attach(noMap)
    report(new Error('bad tile'))
    report(new Error('bad tile again'))
    expect(layer.status()).toBe('failed')
    expect(calls).toEqual(['remove', 'failed:Error: bad tile']) // told once
  })
})

describe('OsmLayer and PlainBackground', () => {
  it('CU-BASE-11 is off until attached, ok when attached from zoom 10, off again when detached [REQ-13]', async () => {
    const made: Array<{ url: string; opts: L.TileLayerOptions }> = []
    const layer = new OsmLayer({
      tileUrl: 'https://tiles.example/{z}/{x}/{y}.png',
      makeLayer: (url, opts) => {
        made.push({ url, opts })
        return { addTo: () => undefined, remove: () => undefined } as unknown as L.Layer
      },
    })
    expect(layer.status()).toBe('off')
    await layer.attach({} as L.Map)
    expect(layer.status()).toBe('ok')
    expect(made[0]?.url).toBe('https://tiles.example/{z}/{x}/{y}.png')
    expect(made[0]?.opts).toMatchObject({ minZoom: 10, maxZoom: 19 })
    expect(layer.attribution()).toEqual([{ text: MAP_ATTRIBUTION_TEXT, href: MAP_ATTRIBUTION_HREF }])
    layer.detach()
    expect(layer.status()).toBe('off')
  })

  it('CU-BASE-11b while the map follows the person no tile finer than zoom 14 is asked for, and the layer is redrawn when that changes [REQ-14]', async () => {
    const made: Array<{ options: L.TileLayerOptions; redraws: number; redraw: () => void }> = []
    const layer = new OsmLayer({
      tileUrl: 'https://tiles.example/{z}/{x}/{y}.png',
      makeLayer: (_url, options) => {
        const l = { options: { ...options }, redraws: 0, redraw() { this.redraws++ }, addTo: () => undefined, remove: () => undefined }
        made.push(l)
        return l as unknown as L.Layer
      },
    })
    await layer.attach({} as L.Map)
    expect(made[0]?.options.maxNativeZoom).toBe(19)
    layer.setFollowing(true)
    expect(made[0]?.options.maxNativeZoom).toBe(OSM_FOLLOW_MAX_ZOOM)
    expect(OSM_FOLLOW_MAX_ZOOM).toBeLessThanOrEqual(14)
    expect(made[0]?.redraws).toBe(1)
    layer.setFollowing(true)
    expect(made[0]?.redraws).toBe(1)
    layer.setFollowing(false)
    expect(made[0]?.options.maxNativeZoom).toBe(19)
    // following already on when the layer is attached (switched on while following): coarse from the first tile
    layer.setFollowing(true)
    layer.detach()
    await layer.attach({} as L.Map)
    expect(made[1]?.options.maxNativeZoom).toBe(OSM_FOLLOW_MAX_ZOOM)
  })

  it('CU-BASE-11c with the real tile layer, the addresses asked for around a following map stay at zoom 14 or coarser at every map zoom [REQ-14]', async () => {
    const el = document.createElement('div')
    Object.defineProperty(el, 'clientWidth', { value: 400 })
    Object.defineProperty(el, 'clientHeight', { value: 700 })
    document.body.appendChild(el)
    const map = L.map(el, { center: [54.9712, -1.6123], zoom: 12, zoomAnimation: false, fadeAnimation: false })
    const asked: string[] = []
    const layer = new OsmLayer({
      tileUrl: 'https://tiles.example/{z}/{x}/{y}.png',
      makeLayer: (url, options) => {
        // A tile is asked for when its image address is made.
        class Watched extends L.TileLayer {
          override getTileUrl(coords: L.Coords): string {
            asked.push(`${coords.z}`)
            return super.getTileUrl(coords)
          }
        }
        return new Watched(url, options)
      },
    })
    await layer.attach(map)
    layer.setFollowing(true)
    asked.length = 0
    for (const z of [14, 15, 17, 19]) map.setView([54.9712, -1.6123], z, { animate: false })
    expect(asked.length).toBeGreaterThan(0)
    expect(Math.max(...asked.map(Number))).toBeLessThanOrEqual(14)
    layer.setFollowing(false)
    asked.length = 0
    for (const z of [17, 19]) map.setView([54.9712, -1.6123], z, { animate: false })
    expect(Math.max(...asked.map(Number))).toBe(19)
    map.remove()
    el.remove()
  })

  it('CU-BASE-12 refuses to attach without a tile address [REQ-13]', async () => {
    const layer = new OsmLayer({ tileUrl: '', makeLayer: () => { throw new Error('should not be made') } })
    await expect(layer.attach({} as L.Map)).rejects.toThrow(/no tile address/)
    expect(layer.status()).toBe('failed')
  })

  it('CU-BASE-13 is always usable and credits nothing, because it draws no map data [REQ-06]', async () => {
    const plain = new PlainBackground()
    await plain.attach({} as L.Map)
    expect(plain.status()).toBe('ok')
    expect(plain.attribution()).toEqual([])
  })
})

class Fake implements BaseLayer {
  attached = 0
  detached = 0
  private s: 'ok' | 'failed' | 'off' = 'off'
  constructor(
    readonly id: BaseLayer['id'],
    private readonly outcome: 'ok' | Error,
    private readonly credit: AttributionItem[] = [],
  ) {}
  async attach(): Promise<void> {
    this.attached++
    if (this.outcome !== 'ok') {
      this.s = 'failed'
      throw this.outcome
    }
    this.s = 'ok'
  }
  detach(): void {
    this.detached++
    this.s = 'off'
  }
  status() {
    return this.s
  }
  attribution() {
    return this.s === 'ok' ? this.credit : []
  }
}

const OSM_CREDIT = [{ text: MAP_ATTRIBUTION_TEXT, href: MAP_ATTRIBUTION_HREF }]

describe('osmWanted', () => {
  it('CU-BASE-14 wants the online tiles only when online, switched on and given an address [REQ-13]', () => {
    expect(osmWanted({ online: true, onlineTiles: true, tileUrl: 'https://t/{z}' })).toBe(true)
    expect(osmWanted({ online: false, onlineTiles: true, tileUrl: 'https://t/{z}' })).toBe(false)
    expect(osmWanted({ online: true, onlineTiles: false, tileUrl: 'https://t/{z}' })).toBe(false)
    expect(osmWanted({ online: true, onlineTiles: true, tileUrl: '' })).toBe(false)
  })
})

describe('BaseLayerManager', () => {
  const map = {} as L.Map
  function make(overview: Fake, osm = new Fake('osm', 'ok', OSM_CREDIT)) {
    const plain = new Fake('plain', 'ok')
    const logs: string[] = []
    const changes: unknown[] = []
    const m = new BaseLayerManager({ overview, osm, plain, log: (msg) => logs.push(msg), onChange: (s) => changes.push(s) })
    return { m, plain, osm, logs, changes }
  }

  it('CU-BASE-15 puts the plain background down first and then the overview, and credits OpenStreetMap [REQ-06, REQ-13]', async () => {
    const overview = new Fake('overview', 'ok', OSM_CREDIT)
    const { m, plain } = make(overview)
    await m.attach(map)
    expect(plain.attached).toBe(1)
    expect(overview.attached).toBe(1)
    expect(m.state()).toEqual({ overview: 'ok', osm: 'off', overviewOff: false })
    expect(m.attribution()).toEqual(OSM_CREDIT)
  })

  it('CU-BASE-16 falls back to the plain background when the overview file is missing, logs it once and says the overview is off [REQ-06]', async () => {
    const overview = new Fake('overview', new Error('overview.pmtiles: 404'))
    const { m, plain, logs, changes } = make(overview)
    await m.attach(map) // does not throw
    expect(plain.status()).toBe('ok')
    expect(m.state()).toEqual({ overview: 'failed', osm: 'off', overviewOff: true })
    expect(m.attribution()).toEqual([])
    expect(logs).toEqual([expect.stringContaining('404')])
    expect(changes.length).toBeGreaterThan(0)
    await m.attach(map)
    expect(logs).toHaveLength(1) // not again in the same run
  })

  it('CU-BASE-17 puts the online tiles over the overview when wanted and takes them off when not, never touching the overview [REQ-13]', async () => {
    const overview = new Fake('overview', 'ok', OSM_CREDIT)
    const { m, osm } = make(overview)
    await m.attach(map)
    await m.setOsm(true)
    expect(osm.status()).toBe('ok')
    expect(osm.attached).toBe(1)
    await m.setOsm(true)
    expect(osm.attached).toBe(1) // already on
    await m.setOsm(false)
    expect(osm.status()).toBe('off')
    expect(overview.detached).toBe(0)
  })

  it('CU-BASE-17b online tiles asked for while the overview is still being put down go on after it, never under it [REQ-13]', async () => {
    // The overview takes a while (it reads its file); the map screen asks for the online tiles at once. Leaflet draws
    // layers of one pane in the order they were added, so tiles added first would lie hidden under the overview.
    const order: string[] = []
    let overviewDown: () => void = () => undefined
    const gate = new Promise<void>((r) => { overviewDown = r })
    class Slow extends Fake {
      override async attach(): Promise<void> {
        await gate
        order.push('overview')
        await super.attach()
      }
    }
    class Noting extends Fake {
      override async attach(): Promise<void> {
        order.push('osm')
        await super.attach()
      }
    }
    const { m, osm } = make(new Slow('overview', 'ok', OSM_CREDIT), new Noting('osm', 'ok', OSM_CREDIT))
    const attaching = m.attach(map)
    const asking = m.setOsm(true)
    await Promise.resolve()
    await Promise.resolve()
    expect(order).toEqual([]) // nothing is down yet: the tiles wait for the overview
    overviewDown()
    await Promise.all([attaching, asking])
    expect(order).toEqual(['overview', 'osm'])
    expect(osm.status()).toBe('ok')
  })

  it('CU-BASE-18 keeps the credit up for the online tiles when the overview has failed [REQ-13]', async () => {
    const overview = new Fake('overview', new Error('gone'))
    const { m } = make(overview)
    await m.attach(map)
    await m.setOsm(true)
    expect(m.attribution()).toEqual(OSM_CREDIT)
  })

  it('CU-BASE-19 does not list the same credit twice when both layers draw OpenStreetMap data [REQ-13]', async () => {
    const overview = new Fake('overview', 'ok', OSM_CREDIT)
    const { m } = make(overview)
    await m.attach(map)
    await m.setOsm(true)
    expect(m.attribution()).toEqual(OSM_CREDIT)
  })

  it('CU-BASE-20 survives the online tiles failing to attach: the overview stays and the failure is logged [REQ-13]', async () => {
    const overview = new Fake('overview', 'ok', OSM_CREDIT)
    const { m, logs } = make(overview, new Fake('osm', new Error('no tile address')))
    await m.attach(map)
    await m.setOsm(true)
    expect(m.state()).toMatchObject({ overview: 'ok', osm: 'failed' })
    expect(logs[0]).toContain('no tile address')
  })

  it('CU-BASE-21 detaches everything on dispose [REQ-06]', async () => {
    const overview = new Fake('overview', 'ok', OSM_CREDIT)
    const { m, osm, plain } = make(overview)
    await m.attach(map)
    await m.setOsm(true)
    m.dispose()
    expect([overview.detached, osm.detached, plain.detached]).toEqual([1, 1, 1])
  })
})
