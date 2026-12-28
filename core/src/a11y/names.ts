// The name and target-size checks of testing.md section 7, as plain functions over a description of an
// element, so they can run in Vitest, in happy-dom and (copied as data) in the browser tests.

export interface ElementInfo {
  tag: string
  role?: string
  type?: string
  href?: string
  tabindex?: number
  hidden?: boolean
  ariaLabel?: string
  /** The text of the element aria-labelledby points to. */
  labelledByText?: string
  /** The text of the <label> for an input. */
  labelText?: string
  /** The element's own text content. */
  text?: string
  alt?: string
  title?: string
  placeholder?: string
  /** Bounding box in css pixels, padding included. */
  width?: number
  height?: number
}

export type ViolationCode = 'no-name' | 'symbol-only-name' | 'untranslated-name' | 'small-target'

export interface Violation {
  index: number
  code: ViolationCode
  detail: string
}

const squash = (s: string | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim()

/** button, a[href], input (not hidden), select, textarea, [role=button], [tabindex] of 0 or more; not when hidden. */
export function isInteractive(e: ElementInfo): boolean {
  if (e.hidden) return false
  switch (e.tag) {
    case 'button':
    case 'select':
    case 'textarea':
      return true
    case 'a':
      if (e.href !== undefined) return true
      break
    case 'input':
      return e.type !== 'hidden'
  }
  if (e.role === 'button') return true
  return e.tabindex !== undefined && e.tabindex >= 0
}

/**
 * The accessible name: aria-labelledby text, aria-label, the native source (a label for a form control, the
 * text for the rest), alt, title. A placeholder alone is not a name. Empty when there is none.
 */
export function accessibleName(e: ElementInfo): string {
  const form = e.tag === 'input' || e.tag === 'select' || e.tag === 'textarea'
  const candidates = [e.labelledByText, e.ariaLabel, form ? e.labelText : e.text, e.alt, e.title]
  for (const c of candidates) {
    const s = squash(c)
    if (s !== '') return s
  }
  return ''
}

/**
 * Every interactive element needs a real name (not empty, not a bare symbol, not an untranslated text key)
 * and a hit area of at least minTarget (default 48) css pixels each way. An unknown size fails.
 */
export function checkElements(els: readonly ElementInfo[], o: { minTarget?: number } = {}): Violation[] {
  const min = o.minTarget ?? 48
  const out: Violation[] = []
  els.forEach((e, index) => {
    if (!isInteractive(e)) return
    const name = accessibleName(e)
    const label = `${e.tag}${e.role ? `[role=${e.role}]` : ''}`
    if (name === '') out.push({ index, code: 'no-name', detail: `${label} has no accessible name` })
    else if (!/[\p{L}\p{N}]/u.test(name)) out.push({ index, code: 'symbol-only-name', detail: `${label} is named "${name}"` })
    // "card.more" is a key nobody translated; "milestonesociety.co.uk" is a website, and says so to a reader
    else if (/^[a-z0-9_]+(\.[a-z0-9_]+)+$/.test(name) && !/\.(?:co|org)\.uk$|\.(?:org|com|io)$/.test(name)) {
      out.push({ index, code: 'untranslated-name', detail: `${label} is named "${name}", which looks like a text key` })
    }
    const w = e.width
    const h = e.height
    if (w === undefined || h === undefined || w < min || h < min) {
      out.push({ index, code: 'small-target', detail: `${label} is ${w ?? '?'} by ${h ?? '?'}, needs ${min}` })
    }
  })
  return out
}
