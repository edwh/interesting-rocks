import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { selectedPin, useMapStore } from './map'
import type { MapCommandSet } from './map'
import type { MapMove } from '~/lib/map/MapController'

const MOVE: MapMove = { centre: [51.38, -2.36], zoom: 14, box: { la0: 5130000, la1: 5140000, lo0: -240000, lo1: -230000 } }

function commands() {
  const calls: unknown[][] = []
  const c: MapCommandSet = {
    flyTo: (...a) => void calls.push(['flyTo', ...a]),
    fit: (...a) => void calls.push(['fit', ...a]),
    zoomBy: (...a) => void calls.push(['zoomBy', ...a]),
    reveal: (...a) => void calls.push(['reveal', ...a]),
  }
  return { c, calls }
}

describe('map store', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('AU-MAP-01 starts empty: no view, nothing shown, not busy [REQ-03]', () => {
    const m = useMapStore()
    expect(m.view).toBeNull()
    expect(m.box).toBeNull()
    expect(m.centre).toBeNull()
    expect(m.shown).toEqual({ items: 0, places: 0, mode: null })
    expect(m.busy).toBe(false)
    expect(m.ready).toBe(false)
  })

  it('AU-MAP-02 mirrors what the map reports: the view with its box and centre, the shown count, busy, the credit [REQ-03]', () => {
    const m = useMapStore()
    m.reportMove(MOVE)
    expect(m.box).toEqual(MOVE.box)
    expect(m.centre).toEqual([51.38, -2.36])
    m.reportShown({ items: 12, places: 40, mode: 'dom' })
    expect(m.shown.places).toBe(40)
    expect(m.ready).toBe(true)
    m.reportBusy(true)
    expect(m.busy).toBe(true)
    m.reportBase({ overviewOff: true, attribution: [{ text: 'x', href: 'https://x' }] })
    expect(m.overviewOff).toBe(true)
    expect(m.attribution).toHaveLength(1)
  })

  it('AU-MAP-03b reveal asks the bound map to bring a pin into the part above the card, and does nothing with no map [REQ-03]', () => {
    const m = useMapStore()
    m.reveal([51, -2])
    const { c, calls } = commands()
    m.bind(c)
    m.reveal([51, -2])
    expect(calls).toEqual([['reveal', [51, -2]]])
  })

  it('AU-MAP-03 passes flyTo, fit and zoom to the map once it has bound its commands, and does nothing before and after [REQ-03]', () => {
    const m = useMapStore()
    m.flyTo([51, -2], 14) // no map yet: no error
    const { c, calls } = commands()
    m.bind(c)
    m.flyTo([51, -2], 14)
    m.fit({ minLat: 1, maxLat: 2, minLon: 3, maxLon: 4 }, { padding: 40, maxZoom: 14 })
    m.zoomIn()
    m.zoomOut()
    expect(calls).toEqual([
      ['flyTo', [51, -2], 14],
      ['fit', { minLat: 1, maxLat: 2, minLon: 3, maxLon: 4 }, { padding: 40, maxZoom: 14 }],
      ['zoomBy', 1],
      ['zoomBy', -1],
    ])
    m.bind(null)
    m.zoomIn()
    expect(calls).toHaveLength(4)
  })

  it('AU-MAP-04 gives the browse screens a commands object that always reaches the bound map [REQ-03]', () => {
    const m = useMapStore()
    const cmds = m.commands
    const { c, calls } = commands()
    m.bind(c)
    cmds.flyTo([52, -1], 15)
    expect(calls).toEqual([['flyTo', [52, -1], 15]])
  })

  it('AU-MAP-05 holds what the page feeds it: layers, the filter, the marks rows, the selected place, the start point [REQ-04]', () => {
    const m = useMapStore()
    m.setLayers([{ idx: 0, color: '#fff', ink: '#000', icon: 'star', name: 'A' }])
    m.setMarks(new Set([1]), new Set([2]))
    m.setSelected({ row: 3, lat: 1, lon: 2, layer: 0, access: 0, tier: 1 })
    m.setNear({ centre: [1, 2], radiusM: 100 })
    expect(m.layers).toHaveLength(1)
    expect([...m.visitedRows]).toEqual([1])
    expect([...m.wantedRows]).toEqual([2])
    expect(m.selected?.row).toBe(3)
    expect(m.near?.radiusM).toBe(100)
    m.setSelected(null)
    expect(m.selected).toBeNull()
  })

  it('AU-MAP-07 answers the start-up sequence: the shell is ready once a map binds, the pins load through the map, and with no map there is no answer [REQ-03][REQ-05]', async () => {
    const m = useMapStore()
    expect(m.loadPins()).toBeNull()
    let released = false
    const shell = m.mountShell().then(() => (released = true))
    await Promise.resolve()
    expect(released).toBe(false)
    const { c, calls } = commands()
    m.bind(c)
    await shell
    expect(released).toBe(true)
    await m.mountShell() // already mounted: immediate
    m.bindPins(async () => ({ n: 267, ms: 4 }))
    await expect(m.loadPins()).resolves.toEqual({ n: 267, ms: 4 })
    m.flyToPlace('wells-01', { lat: 54, lon: -2 }, 14, false)
    expect(calls).toEqual([['flyTo', [54, -2], 14]])
    m.commands.zoomBy(1)
    expect(calls.at(-1)).toEqual(['zoomBy', 1])
  })

  it('AU-MAP-08 a place brought into view while no map is mounted is flown to when the map binds, once [REQ-03]', () => {
    const m = useMapStore()
    m.flyToPlace('wells-01', { lat: 54, lon: -2 }, 14, false)
    const { c, calls } = commands()
    m.bind(c)
    expect(calls).toEqual([['flyTo', [54, -2], 14]])
    // A map that binds again later (the screen came back) is not sent there a second time.
    m.bind(null)
    m.bind(c)
    expect(calls).toHaveLength(1)
  })

  it('AU-MAP-09 a place brought into view with a map mounted is not remembered for the next one [REQ-03]', () => {
    const m = useMapStore()
    const first = commands()
    m.bind(first.c)
    m.flyToPlace('wells-01', { lat: 54, lon: -2 }, 14, false)
    m.bind(null)
    const second = commands()
    m.bind(second.c)
    expect(first.calls).toEqual([['flyTo', [54, -2], 14]])
    expect(second.calls).toEqual([])
  })

  it('AU-MAP-06 makes the selected pin of a place from its row [REQ-03]', () => {
    expect(selectedPin({ n: 7, lat5: 5138000, lon5: -236000, layer: 3, access: 2, tier: 1 })).toEqual({ row: 7, lat: 51.38, lon: -2.36, layer: 3, access: 2, tier: 1 })
  })
})
