// The statement rules of data.md section 9 (D-DATA-20) that can be checked on the text of a call. The native adapter
// asks `sqlViolations` before every call in tests, and the fake plugin of the app unit tests refuses what it names.
// A violation is a short code; an empty list means the call obeys the rules.

export const MAX_BOUND_PARAMS = 500
/** `all` returns at most this many rows; more is a missing LIMIT, not a slow screen (D-DATA-19). */
export const MAX_ROWS = 5000

export type SqlCallKind = 'exec' | 'run' | 'all'
export type SqlViolation =
  | 'one-statement'
  | 'no-returning'
  | 'no-on-conflict'
  | 'no-cte'
  | 'no-comments'
  | 'bound-values'
  | 'max-params'
  | 'exec-no-params'
  | 'param-type'

export function sqlViolations(kind: SqlCallKind, sql: string, params: readonly unknown[] = []): SqlViolation[] {
  const out: SqlViolation[] = []
  if (sql.includes(';')) out.push('one-statement')
  if (/\bRETURNING\b/i.test(sql)) out.push('no-returning')
  if (/\bON\s+CONFLICT\b/i.test(sql)) out.push('no-on-conflict')
  if (/(^|[\s(])WITH\b(?!OUT\b)/i.test(sql)) out.push('no-cte')
  if (sql.includes('--') || sql.includes('/*')) out.push('no-comments')
  if (kind !== 'exec' && sql.includes("'")) out.push('bound-values')
  if (params.length > MAX_BOUND_PARAMS) out.push('max-params')
  if (kind === 'exec' && params.length > 0) out.push('exec-no-params')
  for (const p of params) {
    const ok = p === null || typeof p === 'string' || (typeof p === 'number' && Number.isFinite(p))
    if (!ok) {
      out.push('param-type')
      break
    }
  }
  return out
}
