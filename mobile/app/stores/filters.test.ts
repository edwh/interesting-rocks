import { beforeEach, describe, expect, it } from 'vitest'
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import type { FilterLayer } from '@rocks/core/filters'
import { makeKit, type Kit } from '~/lib/list/testkit'
import { useFiltersStore } from './filters'
import { useUiStore } from './ui'

const KEY = 'ir.filters.v1'
const layers: FilterLayer[] = [
  { idx: 0, key: 'wells', name: 'Holy wells', description: 'Springs', family: 'old', defaultOn: true },
  { idx: 1, key: 'plaques', name: 'Plaques', description: 'Blue plaques', family: 'people', defaultOn: false },
  { idx: 2, key: 'rocks', name: 'Interesting rocks', description: 'Erratics', family: 'nature', defaultOn: true },
]

let kit: Kit
beforeEach(() => {
  kit = makeKit()
})

describe('filters store', () => {
  it('AU-FILTERS-01 starts from the defaults when nothing is stored and says it has loaded [REQ-04]', async () => {
    const f = useFiltersStore()
    expect(f.loaded).toBe(false)
    await f.load()
    expect(f.loaded).toBe(true)
    expect(f.filters.highlightsOnly).toBe(true)
    expect(f.filters.accessShown).toEqual(['open', 'limited', 'unknown', 'gone'])
    expect(f.badge).toBe(1)
  })

  it('AU-FILTERS-02 what changes is written, but never want to visit only or my location [REQ-04]', async () => {
    const f = useFiltersStore()
    await f.load()
    f.setHideVisited(true)
    f.setLayer('plaques', true)
    f.setWantedOnly(true)
    f.setNearMe()
    await f.settled()
    const stored = await kit.prefs.get<Record<string, unknown>>(KEY, {})
    expect(stored.hideVisited).toBe(true)
    expect(stored.layerOverrides).toEqual({ plaques: true })
    expect(stored.wantedOnly).toBe(false)
    expect(stored.near).toEqual({ mode: 'off', stepIndex: 5 })
  })

  it('AU-FILTERS-03 a saved distance step outside 0 to 13 falls back to the default [REQ-04]', async () => {
    await kit.prefs.set(KEY, { v: 1, near: { mode: 'off', stepIndex: 99 } })
    const f = useFiltersStore()
    await f.load()
    expect(f.filters.near.stepIndex).toBe(5)
  })

  it('AU-FILTERS-04 a layer key this data does not have is kept, and a stored choice survives a reload [REQ-04]', async () => {
    await kit.prefs.set(KEY, { v: 1, layerOverrides: { gone_layer: false, wells: false }, mystery: 1 })
    const f = useFiltersStore()
    await f.load()
    f.setLayer('rocks', false)
    await f.settled()
    const stored = await kit.prefs.get<Record<string, unknown>>(KEY, {})
    expect(stored.layerOverrides).toEqual({ gone_layer: false, wells: false, rocks: false })
    expect('mystery' in stored).toBe(false)
  })

  it('AU-FILTERS-05 corrupt stored text or a failing store gives the defaults and does not throw [REQ-04]', async () => {
    kit.prefs.putRaw(KEY, '{not json')
    const f = useFiltersStore()
    await f.load()
    expect(f.filters.highlightsOnly).toBe(true)
    kit.prefs.setFailing(true)
    f.setHideVisited(true)
    await expect(f.settled()).resolves.toBeUndefined()
    expect(f.filters.hideVisited).toBe(true)
  })

  it('AU-FILTERS-06 All on and All off touch only the layers given, and Back to the usual filters keeps layers and the start point [REQ-04]', async () => {
    const f = useFiltersStore()
    await f.load()
    f.setAllLayers(layers, false)
    expect(f.summary(layers)).toMatchObject({ on: 0, allOff: true })
    f.setAllLayers(layers, true)
    expect(f.summary(layers)).toMatchObject({ on: 3, allOn: true })
    f.setLayer('wells', false)
    f.setHighlights(false)
    f.setAccess('gone', false)
    f.setNearPlace({ label: 'PR3 2NX', ll: [53.9, -2.7] })
    expect(f.badge).toBe(1)
    f.reset()
    expect(f.filters.highlightsOnly).toBe(true)
    expect(f.filters.accessShown).toHaveLength(4)
    expect(f.filters.layerOverrides.wells).toBe(false)
    expect(f.filters.near.mode).toBe('place')
  })

  it('AU-FILTERS-07 the open state of a group is remembered on its own and not by the filter text [REQ-04]', async () => {
    const f = useFiltersStore()
    await f.load()
    expect(f.isGroupOpen('old')).toBe(true)
    f.foldGroup('old', false)
    await f.settled()
    makeKit({}, kit.prefs)
    const g = useFiltersStore()
    await g.load()
    expect(g.isGroupOpen('old')).toBe(false)
    expect(g.isGroupOpen('art')).toBe(true)
  })

  it('AU-FILTERS-08 turning a layer off from the list shows Undo, Undo turns it back on and any other layer change clears it [REQ-04]', async () => {
    const f = useFiltersStore()
    const ui = useUiStore()
    await f.load()
    f.layerOffFromList('wells', 'Holy wells')
    expect(f.layerOn(layers[0] as FilterLayer)).toBe(false)
    expect(ui.toasts).toHaveLength(1)
    expect(ui.toasts[0]?.text).toBe(t('list.layer_off', { layer: 'Holy wells' }))
    expect(ui.toasts[0]?.actionLabel).toBe(t('list.undo'))
    ui.toasts[0]?.onAction?.()
    expect(f.layerOn(layers[0] as FilterLayer)).toBe(true)
    f.layerOffFromList('wells', 'Holy wells')
    f.setLayer('rocks', false)
    expect(ui.toasts).toHaveLength(0)
  })

  it('AU-FILTERS-09 the search text and its scope are not stored, and clearing returns the scope to the default [REQ-04]', async () => {
    const f = useFiltersStore()
    await f.load()
    f.setSearch('angel north')
    f.setScope('everything')
    await f.settled()
    expect(kit.prefs.keys()).not.toContain('ir.filters.search')
    f.setSearch('')
    expect(f.searchScope).toBe('shown')
  })

  it('AU-FILTERS-10 the near area follows units, step and the start point, and my location needs a fix [REQ-06]', async () => {
    const f = useFiltersStore()
    await f.load()
    expect(f.nearArea('mi', null)).toBeNull()
    f.setNearMe()
    expect(f.nearArea('mi', null)).toBeNull()
    expect(f.nearArea('mi', [54, -2])?.radiusM).toBeCloseTo(16093.44, 1)
    expect(f.nearArea('km', [54, -2])?.radiusM).toBe(10000)
    f.setNearPlace({ label: 'Lancaster', ll: [54.05, -2.8] })
    f.setStep(0)
    expect(f.nearArea('mi', [1, 1])).toEqual({ centre: [54.05, -2.8], radiusM: 1609.344 })
    f.clearNear()
    expect(f.nearArea('mi', [54, -2])).toBeNull()
    expect(f.filters.near.stepIndex).toBe(0)
  })

  it('AU-FILTERS-11 turning on want to visit only is a view and the layer stack is untouched [REQ-04]', async () => {
    const f = useFiltersStore()
    const ui = useUiStore()
    await f.load()
    ui.openLayer(LAYER.FILTERS)
    f.setWantedOnly(true)
    expect(f.filters.wantedOnly).toBe(true)
    expect(ui.has(LAYER.FILTERS)).toBe(true)
  })

  it('AU-FILTERS-20 opened again after hours the searched town is forgotten as the filters load, and in storage; the settings and the distance stay; sooner, it is all kept and the last use handed over once [REQ-04]', async () => {
    const town = { v: 1, hideVisited: true, near: { mode: 'place', placeLabel: 'Bath', ll: [51.38, -2.36], stepIndex: 3 } }
    const HOUR = 3600_000
    await kit.prefs.set(KEY, town)
    await kit.prefs.set('ir.use.v1', { at: kit.clock.now() - 3 * HOUR })
    const f = useFiltersStore()
    await f.load()
    await f.settled()
    expect(f.filters.near).toEqual({ mode: 'off', stepIndex: 3 })
    expect(f.filters.hideVisited).toBe(true)
    expect((await kit.prefs.get<Record<string, unknown>>(KEY, {})).near).toEqual({ mode: 'off', stepIndex: 3 })
    expect(f.takeLastUse()).toBeNull()

    await kit.prefs.set(KEY, town)
    const last = { at: kit.clock.now() - HOUR, ll: [54.3, -2.7] }
    await kit.prefs.set('ir.use.v1', last)
    await f.load()
    expect(f.filters.near.mode).toBe('place')
    expect(f.takeLastUse()?.last).toEqual(last)
    expect(f.takeLastUse()).toBeNull()
  })

  it('AU-FILTERS-21 Visited only and Want to visit only turn each other off, neither is stored, and starting afresh ends both with the search [REQ-04]', async () => {
    const f = useFiltersStore()
    await f.load()
    f.setWantedOnly(true)
    f.setVisitedOnly(true)
    expect([f.filters.wantedOnly, f.filters.visitedOnly]).toEqual([false, true])
    f.setSearch('well')
    f.setNearPlace({ label: 'Bath', ll: [51.38, -2.36] })
    f.setLayer('plaques', true)
    await f.settled()
    expect((await kit.prefs.get<Record<string, unknown>>(KEY, {})).visitedOnly).toBe(false)
    f.forgetSearch()
    expect([f.filters.wantedOnly, f.filters.visitedOnly, f.searchText, f.filters.near.mode]).toEqual([false, false, '', 'off'])
    expect(f.filters.layerOverrides).toEqual({ plaques: true })
  })
})
