// What a cold start does about the data (data.md 11.3), as a decision over the pointer and the bundled manifest, and
// the settling step after the first healthy start (11.4 invariant 4). The data service acts on the answers.
import type { ActiveState, Manifest } from '../ports/installer'
import { checkCompat, isSupportedVersion } from './manifest'
import { isNewer } from './version'

export type StartupPlan =
  | { kind: 'install'; blocking: boolean; why: 'no-data' | 'unsupported' | 'bundle-newer' }
  | { kind: 'self-check' }

export function planStartup(active: ActiveState | null, bundled: Manifest | null, appVersion: string): StartupPlan {
  if (active === null) return { kind: 'install', blocking: true, why: 'no-data' }
  if (!isSupportedVersion(active.current)) return { kind: 'install', blocking: true, why: 'unsupported' }
  if (bundled !== null && checkCompat(bundled, appVersion) === null && isNewer(bundled, active.current)) {
    return { kind: 'install', blocking: false, why: 'bundle-newer' }
  }
  return { kind: 'self-check' }
}

/** After the current data passed the self-check at a cold start: the pointer without `previous`, and what to keep. Null when already settled. */
export function settledAfterHealthyStart(a: ActiveState): { next: ActiveState; keep: { dbNames: string[]; pointsFiles: string[] } } | null {
  if (a.healthyStarts >= 1) return null
  return {
    next: { ...a, previous: null, healthyStarts: 1 },
    keep: { dbNames: [a.current.dbName], pointsFiles: [a.current.pointsFile] },
  }
}
