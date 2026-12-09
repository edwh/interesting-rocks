// Calendar-day helpers. A day is "YYYY-MM-DD". Date.UTC and new Date(ms) are pure; no system clock is read.

const DAY_MS = 86400000

/** Days since 1970-01-01 for a real calendar date written YYYY-MM-DD, else null. */
export function dayNumber(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  if (mo < 1 || mo > 12 || d < 1) return null
  const ms = Date.UTC(y, mo - 1, d)
  const back = new Date(ms)
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null
  return Math.round(ms / DAY_MS)
}

/** The UTC calendar day of an instant, as a day number. */
export function utcDayNumber(ms: number): number {
  return Math.floor(ms / DAY_MS)
}

export function dayString(dayNum: number): string {
  const d = new Date(dayNum * DAY_MS)
  const y = String(d.getUTCFullYear()).padStart(4, '0')
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${dd}`
}

/** The person's local calendar date at an instant, from the phone's zone offset in minutes east of UTC. */
export function localDay(ms: number, offsetMinutes: number): string {
  return dayString(Math.floor((ms + offsetMinutes * 60000) / DAY_MS))
}
