// Which data is newer, and which app is older (data.md section 3, rule 4 and rule 3).

/** The part of a manifest or an installed version that decides what is newer. */
export interface DataStamp {
  dataDate: string
  revision: number
}

/**
 * Rule 4: compare dataDate (YYYY-MM-DD, so text order is date order), then revision. Equal tuples are not newer,
 * whatever the hash. Nothing installed means anything is newer.
 */
export function isNewer(candidate: DataStamp, installed: DataStamp | null): boolean {
  if (installed === null) return true
  if (candidate.dataDate !== installed.dataDate) return candidate.dataDate > installed.dataDate
  return candidate.revision > installed.revision
}

/** Dotted integers, "1.10.0"; a missing part is 0, so "1.0" equals "1.0.0". Anything else counts as 0. */
export function parseAppVersion(v: string): number[] {
  return v.split('.').map((p) => (/^\d+$/.test(p) ? Number(p) : 0))
}

/** Negative when a is older than b, 0 when equal, positive when a is newer. */
export function compareAppVersion(a: string, b: string): number {
  const x = parseAppVersion(a)
  const y = parseAppVersion(b)
  const n = Math.max(x.length, y.length)
  for (let i = 0; i < n; i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}
