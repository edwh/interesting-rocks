// Tapping the version row seven times in a row turns on the developer corner (ux.md S-21, S-23). "In a row" means
// each tap comes within DEV_TAP_GAP_MS of the one before; a longer pause starts the count again.

export const DEV_TAPS = 7
export const DEV_TAP_GAP_MS = 1500

export interface DevTaps {
  /** Counts a tap; true on the tap that completes the run (the count then starts again). */
  tap(): boolean
}

export function createDevTaps(now: () => number): DevTaps {
  let count = 0
  let last = Number.NEGATIVE_INFINITY
  return {
    tap(): boolean {
      const at = now()
      count = at - last <= DEV_TAP_GAP_MS ? count + 1 : 1
      last = at
      if (count < DEV_TAPS) return false
      count = 0
      return true
    },
  }
}
