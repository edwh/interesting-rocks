// The name a photo is credited with (photos.md section 6.2 and 7, "Public name"): 2 to 40 code points of letters,
// combining marks, digits, the space and . - ' (and ’, U+2019, the apostrophe iPhones type) only, after NFC and trimming. So
// no email address (@) and no web address (://, /) can be one. The same rule as the server's (core/fixtures/photos/records.json).

import { cleanText, codePointLength } from '../reports/text'

const ALLOWED = /^[\p{L}\p{M}\p{Nd} .'’-]+$/u

/** null when the (already cleaned) name is fine, else the reason. */
export function creditProblem(name: string): 'bad_length' | 'bad_format' | null {
  const n = codePointLength(name)
  if (n < 2 || n > 40) return 'bad_length'
  if (!ALLOWED.test(name) || name.includes('@') || name.includes('://')) return 'bad_format'
  return null
}

/** Cleans a typed name and checks it: the agreement screen and Account (account.credit_*) use this. */
export function checkCredit(raw: string): { ok: true; credit: string } | { ok: false; reason: 'bad_length' | 'bad_format' } {
  const credit = cleanText(raw)
  const problem = creditProblem(credit)
  return problem === null ? { ok: true, credit } : { ok: false, reason: problem }
}
