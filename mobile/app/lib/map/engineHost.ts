// The message handler of the clustering worker and of its main-thread fallback: the same function in both, so the
// worker file has no logic of its own (architecture.md 9.1). `post` is `self.postMessage` in the worker.
import { ClusterEngine } from './clusterEngine'
import type { FromWorker, ToWorker } from './protocol'

export type Post = (msg: FromWorker, transfer?: Transferable[]) => void

export function createEngineHost(post: Post, now: () => number): (msg: ToWorker) => void {
  const engine = new ClusterEngine({ now })

  function fail(where: string, e: unknown): void {
    post({ t: 'error', where, message: e instanceof Error ? e.message : String(e) })
  }

  return (msg) => {
    try {
      switch (msg.t) {
        case 'init': {
          const r = engine.load(msg.points, msg.layerCount)
          post({ t: 'ready', n: r.n, ms: r.ms })
          return
        }
        case 'filter': {
          const r = engine.filter(msg.spec)
          post({ t: 'filtered', epoch: msg.epoch, passing: r.passing, ms: r.ms })
          return
        }
        case 'clusters': {
          const r = engine.clusters(msg.bbox, msg.zoom)
          post({ t: 'clusters', seq: msg.seq, epoch: msg.epoch, items: r.items, total: r.total }, [r.items.buffer])
          return
        }
        case 'expand': {
          post({ t: 'expandZoom', seq: msg.seq, epoch: msg.epoch, zoom: engine.expandZoom(msg.clusterId) })
          return
        }
        case 'dispose':
          engine.dispose()
          return
      }
    } catch (e) {
      fail(msg.t, e)
    }
  }
}
