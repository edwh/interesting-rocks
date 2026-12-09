import { describe, expect, it } from 'vitest'
import { createEngineHost } from './engineHost'
import type { FromWorker } from './protocol'
import { buildPoints, gridSeeds, openFilter } from './testkit'

const GRID = gridSeeds(5, 5138000, -236000, 50)

function host() {
  const sent: Array<{ msg: FromWorker; transfer: Transferable[] }> = []
  const h = createEngineHost((msg, transfer = []) => sent.push({ msg, transfer }), () => 1)
  return { h, sent, last: () => sent[sent.length - 1]?.msg as FromWorker }
}

describe('createEngineHost', () => {
  it('CU-HOST-01 answers init with ready and the number of places [REQ-03]', () => {
    const { h, last } = host()
    h({ t: 'init', points: buildPoints(GRID), layerCount: 8 })
    expect(last()).toMatchObject({ t: 'ready', n: 25 })
  })

  it('CU-HOST-02 answers filter with the epoch it was given and how many places pass [REQ-04]', () => {
    const { h, last } = host()
    h({ t: 'init', points: buildPoints(GRID), layerCount: 8 })
    h({ t: 'filter', epoch: 7, spec: openFilter(8, { layers: [] }) })
    expect(last()).toMatchObject({ t: 'filtered', epoch: 7, passing: 0 })
    h({ t: 'filter', epoch: 8, spec: openFilter() })
    expect(last()).toMatchObject({ t: 'filtered', epoch: 8, passing: 25 })
  })

  it('CU-HOST-03 answers clusters echoing seq and epoch and hands the packed array over without copying it [REQ-03]', () => {
    const { h, sent } = host()
    h({ t: 'init', points: buildPoints(GRID), layerCount: 8 })
    h({ t: 'filter', epoch: 1, spec: openFilter() })
    h({ t: 'clusters', seq: 4, epoch: 1, bbox: [-11, 49, 3, 61], zoom: 14 })
    const r = sent[sent.length - 1] as (typeof sent)[number]
    expect(r.msg).toMatchObject({ t: 'clusters', seq: 4, epoch: 1, total: 25 })
    const items = (r.msg as Extract<FromWorker, { t: 'clusters' }>).items
    expect(items).toBeInstanceOf(Float64Array)
    expect(r.transfer).toEqual([items.buffer])
  })

  it('CU-HOST-04 answers expand with the zoom, echoing seq and epoch [REQ-03]', () => {
    const { h, sent } = host()
    h({ t: 'init', points: buildPoints(GRID), layerCount: 8 })
    h({ t: 'filter', epoch: 1, spec: openFilter() })
    h({ t: 'clusters', seq: 1, epoch: 1, bbox: [-11, 49, 3, 61], zoom: 3 })
    const items = (sent[sent.length - 1]?.msg as Extract<FromWorker, { t: 'clusters' }>).items
    h({ t: 'expand', seq: 2, epoch: 1, clusterId: items[4] as number })
    const r = sent[sent.length - 1]?.msg as Extract<FromWorker, { t: 'expandZoom' }>
    expect(r).toMatchObject({ t: 'expandZoom', seq: 2, epoch: 1 })
    expect(r.zoom).toBeGreaterThan(3)
  })

  it('CU-HOST-05 says error with where it happened when the file is bad, and keeps answering later messages [REQ-03]', () => {
    const { h, last } = host()
    h({ t: 'init', points: new ArrayBuffer(8), layerCount: 8 })
    expect(last()).toMatchObject({ t: 'error', where: 'init' })
    h({ t: 'filter', epoch: 1, spec: openFilter() })
    expect(last()).toMatchObject({ t: 'filtered', epoch: 1, passing: 0 })
  })

  it('CU-HOST-06 frees the index on dispose and sends nothing back [REQ-03]', () => {
    const { h, sent } = host()
    h({ t: 'init', points: buildPoints(GRID), layerCount: 8 })
    h({ t: 'filter', epoch: 1, spec: openFilter() })
    const before = sent.length
    h({ t: 'dispose' })
    expect(sent.length).toBe(before)
    h({ t: 'clusters', seq: 1, epoch: 1, bbox: [-11, 49, 3, 61], zoom: 14 })
    expect((sent[sent.length - 1]?.msg as Extract<FromWorker, { t: 'clusters' }>).total).toBe(0)
  })
})
