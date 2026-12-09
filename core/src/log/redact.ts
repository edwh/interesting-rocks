// What may never be written to the log: email addresses, tokens and the coordinates of the person
// (architecture.md section 10, D-ARCH-27). Place ids and counts are fine.

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/g
const TOKEN = /[A-Za-z0-9_-]{24,}/g
const NUMBER = /-?\d{1,3}\.\d{4,}/g

/** Replaces emails with [email], runs of 24 or more [A-Za-z0-9_-] with [token], long decimals with [num]. */
export function redact(text: string): string {
  return text.replace(EMAIL, '[email]').replace(TOKEN, '[token]').replace(NUMBER, '[num]')
}

type DataValue = string | number | boolean

/** redact() on every string value; a number with four or more decimals becomes the text [num]. */
export function redactData(data: Record<string, DataValue> | undefined): Record<string, DataValue> | undefined {
  if (data === undefined) return undefined
  const out: Record<string, DataValue> = {}
  for (const [k, v] of Object.entries(data)) {
    if (typeof v === 'string') out[k] = redact(v)
    else if (typeof v === 'number') out[k] = /-?\d{1,3}\.\d{4,}/.test(String(v)) ? '[num]' : v
    else out[k] = v
  }
  return out
}
