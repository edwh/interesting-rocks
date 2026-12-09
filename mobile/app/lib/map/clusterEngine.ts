// The clustering engine (architecture.md 9.1, 9.2): the points file as typed columns, a pass mask for the active
// filter, and Supercluster over the places that pass. No DOM and no worker API, so the worker, the main-thread
// fallback and the tests run this same class.
import Supercluster from 'supercluster'
import type { PointFeature } from 'supercluster'
import { PointsFile } from '@rocks/core/points'
import { passMask, readColumns } from './filterMask'
import type { Columns } from './filterMask'
import { CANVAS_MAX, CLUSTER_MAX_ZOOM, CLUSTER_RADIUS_PX, ITEM_CLUSTER, ITEM_PLACE, ITEM_STRIDE } from './protocol'
import type { Bbox, ClusterReply, PinFilter } from './protocol'

export interface EngineOptions {
  /** Milliseconds from any steady clock, for the timings the replies carry. The worker passes performance.now. */
  now: () => number
  /** The most items one reply holds (tests use a small one). */
  cap?: number
}

type Leaf = { i: number }
type Props = Record<string, unknown>

const EMPTY: ClusterReply = { items: new Float64Array(0), total: 0 }

export class ClusterEngine {
  private cols: Columns | null = null
  /** The record index of each passing point, in the order they were given to Supercluster (leaf `i` is a position in it). */
  private passingIndex = new Int32Array(0)
  private index: Supercluster<Leaf, Props> | null = null
  private readonly now: () => number
  private readonly cap: number

  constructor(o: EngineOptions) {
    this.now = o.now
    this.cap = o.cap ?? CANVAS_MAX
  }

  /** Reads and checks the points file. Throws PointsFormatError for a file that is not one, leaving the engine empty. */
  load(buffer: ArrayBuffer, _layerCount: number): { n: number; ms: number } {
    const t0 = this.now()
    this.cols = null
    this.index = null
    this.passingIndex = new Int32Array(0)
    const cols = readColumns(PointsFile.parse(buffer))
    this.cols = cols
    return { n: cols.row.length, ms: this.now() - t0 }
  }

  /** Applies the filter and builds a new index over the places that pass (Supercluster cannot change, D-ARCH-25). */
  filter(spec: PinFilter): { passing: number; ms: number } {
    const t0 = this.now()
    const cols = this.cols
    if (cols === null) {
      this.index = null
      return { passing: 0, ms: this.now() - t0 }
    }
    const { mask, passing } = passMask(cols, spec)
    const at = new Int32Array(passing)
    const features: Array<PointFeature<Leaf>> = new Array(passing)
    let k = 0
    for (let r = 0; r < mask.length; r++) {
      if (mask[r] === 0) continue
      at[k] = r
      features[k] = {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [(cols.lon5[r] as number) / 1e5, (cols.lat5[r] as number) / 1e5] },
        properties: { i: k },
      }
      k++
    }
    this.passingIndex = at
    const index = new Supercluster<Leaf, Props>({ radius: CLUSTER_RADIUS_PX, extent: 256, maxZoom: CLUSTER_MAX_ZOOM, minPoints: 2 })
    index.load(features)
    this.index = index
    return { passing, ms: this.now() - t0 }
  }

  /** The places and clusters in the box at an integer zoom, packed. Above the cap, the ones nearest the middle. */
  clusters(bbox: Bbox, zoom: number): ClusterReply {
    const cols = this.cols
    const index = this.index
    if (cols === null || index === null) return EMPTY
    const found = index.getClusters(bbox, zoom)
    let order: number[] | null = null
    if (found.length > this.cap) {
      const cx = (bbox[0] + bbox[2]) / 2
      const cy = (bbox[1] + bbox[3]) / 2
      const d = found.map((f, k) => {
        const [x, y] = f.geometry.coordinates as [number, number]
        return [(x - cx) * (x - cx) + (y - cy) * (y - cy), k] as const
      })
      d.sort((a, b) => a[0] - b[0] || a[1] - b[1])
      order = d.slice(0, this.cap).map((p) => p[1])
    }
    const n = order === null ? found.length : order.length
    const out = new Float64Array(n * ITEM_STRIDE)
    for (let k = 0; k < n; k++) {
      const f = found[order === null ? k : (order[k] as number)] as (typeof found)[number]
      const o = k * ITEM_STRIDE
      const props = f.properties as { cluster?: boolean; cluster_id?: number; point_count?: number; i?: number }
      if (props.cluster) {
        const [lon, lat] = f.geometry.coordinates as [number, number]
        out[o] = ITEM_CLUSTER
        out[o + 1] = lat
        out[o + 2] = lon
        out[o + 3] = props.point_count as number
        out[o + 4] = props.cluster_id as number
      } else {
        const r = this.passingIndex[props.i as number] as number
        out[o] = ITEM_PLACE
        out[o + 1] = (cols.lat5[r] as number) / 1e5
        out[o + 2] = (cols.lon5[r] as number) / 1e5
        out[o + 3] = cols.row[r] as number
        out[o + 4] = cols.layer[r] as number
        out[o + 5] = cols.access[r] as number
        out[o + 6] = cols.tier[r] as number
      }
    }
    return { items: out, total: found.length }
  }

  /** The zoom at which a cluster breaks up, or -1 when the index no longer holds it. */
  expandZoom(clusterId: number): number {
    if (this.index === null || this.passingIndex.length === 0) return -1
    try {
      return this.index.getClusterExpansionZoom(clusterId)
    } catch {
      return -1
    }
  }

  dispose(): void {
    this.cols = null
    this.index = null
    this.passingIndex = new Int32Array(0)
  }
}
