import type { BuzzKind, HapticsPort } from '@rocks/core/ports'

const PATTERNS: Record<BuzzKind, number | number[]> = {
  tap: 10,
  success: [20, 40, 20],
  warning: [40, 60, 40],
  alert: [200, 100, 200],
}

/** navigator.vibrate where it exists. Never throws. */
export function createBrowserHaptics(nav: Navigator = globalThis.navigator): HapticsPort {
  let enabled = true
  return {
    buzz(kind: BuzzKind): void {
      if (!enabled) return
      try {
        nav?.vibrate?.(PATTERNS[kind])
      } catch {
        // ignored on purpose
      }
    },
    setEnabled(on: boolean): void {
      enabled = on
    },
  }
}
