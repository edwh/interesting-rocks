// The canonical form of a validated report (api.md 8.0, fixtures/reports/README.md): keys sorted, no spaces, numbers at
// 5 decimals in the shortest form, UTF-8 characters written as they are. The server stores this text and its SHA-256 is
// the report's content hash, which the idempotency check compares.

import { sha256Hex } from './sha256'

function stable(v: unknown): string {
  if (v === null) return 'null'
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    const keys = Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`
  }
  if (typeof v === 'number' && Object.is(v, -0)) return '0'
  return JSON.stringify(v)
}

/** Canonical text of an already validated (normalised) report. Use validateReport first. */
export function canonicalise(report: unknown): string {
  return stable(report)
}

/** Lower-case hex SHA-256 of the canonical text. */
export function contentHash(canonicalText: string): string {
  return sha256Hex(canonicalText)
}
