// Formatting of numbers, distances, bearings and dates for people (ux.md D-UX-04 to D-UX-08, S-06). The words come
// from the text catalogue (fmt.* and notify.phrase.*); the golden cases are in core/fixtures/format/, which the
// Kotlin mirror in the alerts plugin reads too, so a change here is a change to those files first.

import { t, type TextKey } from '../text/text'

export type Units = 'mi' | 'km'
export type DateStyle = 'short' | 'long'

const METRES_PER_YARD = 0.9144
const METRES_PER_MILE = 1609.344
/** The alert engine's factor (alerts.md 6.3), kept exactly so the phrase matches the notification. */
const YARDS_PER_METRE_ABOUT = 1.09361
const YARDS_LIMIT = 440
const RIGHT_HERE_M = 15

/** A number as toLocaleString('en-GB') writes it; with digits, exactly that many decimals. */
export function fmtNumber(n: number, digits?: number): string {
  if (digits === undefined) return n.toLocaleString('en-GB')
  return n.toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

/** "One" to "Ten" for 1 to 10, digits otherwise (D-UX-08). */
export function countWord(n: number): string {
  if (Number.isInteger(n) && n >= 1 && n <= 10) return t(`fmt.count.${n}` as TextKey)
  return fmtNumber(n)
}

function tenths(x: number): string {
  return fmtNumber(Math.round(x * 10) / 10, 1)
}

function toTen(x: number): number {
  return Math.max(10, Math.round(x / 10) * 10)
}

/**
 * A distance's number and its unit stay on one line (D-UX-05; the release check of 0.7.2 found "10 / yd away"): the
 * space after a number is made a no-break space, whatever the catalogue's words put there.
 */
function together(text: string): string {
  return text.replace(/(\d) (?=[^\d\s])/g, '$1 ')
}

/**
 * Distance for lists, the card and Which way? (D-UX-05). Miles: under 440 yd in yards rounded to 10 (at least 10),
 * then miles with one decimal under 10 and whole from 10. Kilometres: under 1000 m in metres rounded to 10 (at
 * least 10), then km likewise. A negative or non-finite distance gives "". Number and unit never part (together).
 */
export function fmtDistance(metres: number, units: Units): string {
  return together(distanceWords(metres, units))
}

function distanceWords(metres: number, units: Units): string {
  if (!Number.isFinite(metres) || metres < 0) return ''
  if (units === 'km') {
    if (metres < 1000) return t('fmt.m', { n: toTen(metres) })
    const km = metres / 1000
    return t('fmt.km', { n: km < 10 ? tenths(km) : fmtNumber(Math.round(km)) })
  }
  const yards = metres / METRES_PER_YARD
  if (yards < YARDS_LIMIT) return t('fmt.yd', { n: toTen(yards) })
  const miles = metres / METRES_PER_MILE
  return t('fmt.mi', { n: miles < 10 ? tenths(miles) : fmtNumber(Math.round(miles)) })
}

/**
 * The phrase for something close (D-UX-06, alerts.md 6.3): "right here" under 15 m, else "about N yards" or
 * "about N m" rounded to 10. The distance is first rounded to whole metres, as the alert engine does. Number and unit
 * never part (together).
 */
export function fmtAbout(metres: number, units: Units): string {
  return together(aboutWords(metres, units))
}

function aboutWords(metres: number, units: Units): string {
  if (!Number.isFinite(metres) || metres < 0) return ''
  const m = Math.round(metres)
  if (m < RIGHT_HERE_M) return t('notify.phrase.here')
  if (units === 'km') return t('notify.phrase.km', { n: Math.round(m / 10) * 10 })
  return t('notify.phrase.mi', { n: Math.round((m * YARDS_PER_METRE_ABOUT) / 10) * 10 })
}

const COMPASS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'] as const

/** One of the eight compass words for a bearing in degrees clockwise from north (D-UX-07, alerts.md 4.2). */
export function fmtBearing(degrees: number): string {
  if (!Number.isFinite(degrees)) return ''
  const deg = ((degrees % 360) + 360) % 360
  const idx = Math.floor(((deg + 22.5) % 360) / 45)
  return t(`fmt.compass.${COMPASS[idx] ?? 'n'}` as TextKey)
}

interface CalendarDate {
  year: number
  month?: number
  day?: number
}

const DATE_ONLY = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/

function daysIn(year: number, month: number): number {
  return new Date(year, month, 0).getDate()
}

function calendarDate(value: string | number | Date): CalendarDate | null {
  if (typeof value === 'string') {
    const m = DATE_ONLY.exec(value.trim())
    if (m) {
      // A calendar date is read as written, never through Date's UTC parsing (BUG-009).
      const year = Number(m[1])
      const month = m[2] === undefined ? undefined : Number(m[2])
      const day = m[3] === undefined ? undefined : Number(m[3])
      if (month !== undefined && (month < 1 || month > 12)) return null
      if (day !== undefined && month !== undefined && (day < 1 || day > daysIn(year, month))) return null
      return { year, month, day }
    }
    // Anything else must be a full instant with a time (ISO 8601); it is shown on the phone's local day.
    if (!/^\d{4}-\d{2}-\d{2}T/.test(value.trim())) return null
  }
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return null
  return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() }
}

/**
 * A date for people (D-UX-04): "5 Dec 2026" (short, lists and tags) or "5 December 2026" (long, sentences);
 * "December 2026" or "2026" for a partial date. value is a calendar date text (YYYY-MM-DD, YYYY-MM, YYYY), an ISO
 * instant, epoch milliseconds or a Date; instants are shown on the local day. Anything else gives "".
 */
export function fmtDate(value: string | number | Date, style: DateStyle): string {
  const d = calendarDate(value)
  if (!d) return ''
  const year = String(d.year)
  if (d.month === undefined) return t('fmt.date_year', { year })
  const month = t(`fmt.month.${d.month}` as TextKey)
  if (d.day === undefined) return t('fmt.date_month', { month, year })
  if (style === 'long') return t('fmt.date_long', { day: String(d.day), month, year })
  return t('fmt.date_short', { day: String(d.day), mon: t(`fmt.mon.${d.month}` as TextKey), year })
}

/** The Places near distance steps (S-06, WEB-045): the same numbers in miles or kilometres. */
export const NEAR_STEPS = [1, 2, 3, 5, 7, 10, 15, 20, 25, 30, 40, 50, 75, 100] as const
export const NEAR_DEFAULT_INDEX = 5

/** A saved step index if it is a whole number from 0 to 13, else the default (BUG-014). */
export function nearStepIndex(saved: unknown): number {
  return typeof saved === 'number' && Number.isInteger(saved) && saved >= 0 && saved < NEAR_STEPS.length
    ? saved
    : NEAR_DEFAULT_INDEX
}

/** The step's distance in metres. */
export function nearStepMetres(index: number, units: Units): number {
  const n = NEAR_STEPS[nearStepIndex(index)] as number
  return n * (units === 'km' ? 1000 : METRES_PER_MILE)
}

/** The step's label: "1 mile", "10 miles", "1 kilometre", "5 kilometres", number and unit never parted (together). */
export function fmtNearStep(index: number, units: Units): string {
  const n = NEAR_STEPS[nearStepIndex(index)] as number
  if (units === 'km') return together(n === 1 ? t('near.step_km_one') : t('near.step_km_other', { n }))
  return together(n === 1 ? t('near.step_mi_one') : t('near.step_mi_other', { n }))
}
