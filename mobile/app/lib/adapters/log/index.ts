import { RingLog } from '@rocks/core/log'
import type { Clock, FilesPort } from '@rocks/core/ports'
import type { RuntimeConfig } from '@rocks/core/config'

/**
 * The in-app log (architecture.md section 10): the core ring over the files adapter, redacting every value.
 * Debug and e2e builds keep debug lines; release keeps info and above. The caller starts it (`await log.start()`).
 */
export function createLog(o: { clock: Clock; files: FilesPort; config: Pick<RuntimeConfig, 'build'>; flushMs?: number }): RingLog {
  return new RingLog({
    clock: o.clock,
    files: o.files,
    level: o.config.build === 'release' ? 'info' : 'debug',
    flushMs: o.flushMs,
  })
}
