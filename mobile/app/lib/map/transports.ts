// The two ways to reach the clustering engine: a module Web Worker, and the same engine on this thread
// (architecture.md 9.1). Thin on purpose: the rules are in engineHost and clusterClient.
import { createEngineHost } from './engineHost'
import type { Transport } from './clusterClient'
import type { FromWorker, ToWorker } from './protocol'

/** A Web Worker running clusterWorker.ts. Throws when the platform has no Worker; the client then falls back. */
export function createWorkerTransport(): Transport {
  const worker = new Worker(new URL('./clusterWorker.ts', import.meta.url), { type: 'module' })
  return {
    post: (msg, transfer) => worker.postMessage(msg, transfer ?? []),
    listen(onMessage, onFail) {
      worker.onmessage = (e: MessageEvent<FromWorker>) => onMessage(e.data)
      worker.onerror = (e) => onFail(new Error(e.message || 'the worker failed'))
      worker.onmessageerror = () => onFail(new Error('the worker sent a message that could not be read'))
    },
    close: () => worker.terminate(),
  }
}

/**
 * The engine on this thread. Each message is handled in its own microtask, so replies never arrive inside the call
 * that asked, as with a worker. It blocks the thread while it works; it is only the fallback.
 */
export function createInlineTransport(now: () => number): Transport {
  let onMessage: (m: FromWorker) => void = () => undefined
  let closed = false
  const handle = createEngineHost((m) => {
    if (!closed) onMessage(m)
  }, now)
  return {
    post: (msg: ToWorker) => {
      queueMicrotask(() => {
        if (!closed) handle(msg)
      })
    },
    listen(cb) {
      onMessage = cb
    },
    close() {
      closed = true
    },
  }
}
