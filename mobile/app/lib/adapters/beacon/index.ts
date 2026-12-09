import type { BeaconPort } from '@rocks/core/ports'
import type { RuntimeConfig } from '@rocks/core/config'
import type { Clock } from '@rocks/core/ports'

/** The prefix the emulator harness and Playwright read from the console (testing.md 5.3). */
export const BEACON_PREFIX = 'IR_BEACON '

export interface BeaconSink {
  info(line: string): void
}

/**
 * Debug and e2e builds write one console line per beacon: Capacitor copies console output to logcat and
 * Playwright reads it with page.on('console'). `t` is the monotonic clock so timings can be read off it.
 * A release build, and a test that asks for none, emit nothing (architecture.md 2.2).
 */
export function createBeacon(
  o: { config: Pick<RuntimeConfig, 'build'>; clock: Clock; silent?: boolean },
  sink: BeaconSink = globalThis.console,
): BeaconPort {
  if (o.config.build === 'release' || o.silent === true) return { emit: () => undefined }
  return {
    emit(name, data) {
      try {
        sink.info(BEACON_PREFIX + JSON.stringify({ name, t: Math.round(o.clock.monotonic()), ...(data ?? {}) }))
      } catch {
        // a beacon is never worth a failure
      }
    },
  }
}
