// Report ids are UUID version 7 (api.md D-API-31): 48 bits of milliseconds, then random bits. The id is made when the
// sheet is saved and never changes, so a retry after a lost answer is the same report (idempotency, D-API-35).

const HEX = '0123456789abcdef'

/** `nowMs` should already carry the clock correction (D-API-26) so the server never sees an id from its future. */
export function newReportId(nowMs: number, rand: () => number): string {
  const t = Math.max(0, Math.floor(nowMs))
  let ts = t.toString(16).padStart(12, '0').slice(-12)
  const digit = (): string => HEX[Math.min(15, Math.floor(rand() * 16))]!
  let rnd = ''
  for (let i = 0; i < 18; i++) rnd += digit()
  const variant = '89ab'[Math.min(3, Math.floor(rand() * 4))]!
  ts = ts.toLowerCase()
  return `${ts.slice(0, 8)}-${ts.slice(8, 12)}-7${rnd.slice(0, 3)}-${variant}${rnd.slice(3, 6)}-${rnd.slice(6, 18)}`
}

/** The milliseconds inside a report id, or null when it is not an id of this shape. */
export function reportIdTime(id: string): number | null {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) return null
  return parseInt(id.slice(0, 8) + id.slice(9, 13), 16)
}
