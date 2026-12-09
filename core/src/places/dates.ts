/** A day from the clock, as the person's phone sees it: `YYYY-MM-DD` (BUG-009). `offsetMinutes` is east of UTC. */
export function localDay(nowMs: number, offsetMinutes: number): string {
  return new Date(nowMs + offsetMinutes * 60_000).toISOString().slice(0, 10)
}

/** The two things of a clock that today needs. The `Clock` port fits. */
export interface DayClock {
  now(): number
  offsetMinutes(atMs: number): number
}

/** Today as the person's phone sees it: the day a visit or a wishlist entry is marked with (BUG-009). */
export function todayLocal(clock: DayClock): string {
  const now = clock.now()
  return localDay(now, clock.offsetMinutes(now))
}

export interface PartialDate {
  year: number
  month?: number
  day?: number
}

/** `YYYY-MM-DD`, `YYYY-MM` or `YYYY` (the formats of `seen`); null for anything else. */
export function parsePartialDate(s: string): PartialDate | null {
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(s)
  if (!m) return null
  const year = Number(m[1])
  if (m[2] === undefined) return { year }
  const month = Number(m[2])
  if (month < 1 || month > 12) return null
  if (m[3] === undefined) return { year, month }
  const day = Number(m[3])
  if (day < 1 || day > 31) return null
  return { year, month, day }
}

/** A real calendar day in the form `YYYY-MM-DD`, not after `today`. The picker for a visit date uses this. */
export function isValidVisitDay(day: string, today: string): boolean {
  const p = parsePartialDate(day)
  if (!p || p.day === undefined || p.month === undefined) return false
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day))
  if (d.getUTCFullYear() !== p.year || d.getUTCMonth() !== p.month - 1 || d.getUTCDate() !== p.day) return false
  return day <= today
}

/** More than ten calendar years old: in 2026 a 2015 date is stale and a 2016 date is not (WEB-075). */
export function isStaleYear(date: string, currentYear: number): boolean {
  return Number(date.slice(0, 4)) < currentYear - 10
}
