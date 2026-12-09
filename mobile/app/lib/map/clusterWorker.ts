// The Web Worker entry: no logic, only the wiring of messages to the engine host (architecture.md 9.1).
import { createEngineHost } from './engineHost'
import type { ToWorker } from './protocol'

const scope = self as unknown as {
  postMessage(msg: unknown, transfer?: Transferable[]): void
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null
}

const handle = createEngineHost((msg, transfer) => scope.postMessage(msg, transfer ?? []), () => performance.now())

scope.onmessage = (e) => handle(e.data)
