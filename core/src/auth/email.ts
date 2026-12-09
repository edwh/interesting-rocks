// Email normalisation (api.md 5.2, fixtures/auth/email-normalise.json). The address is trimmed of spaces and lower-cased
// and nothing else is changed; the result is valid or null. The server applies the same rule.

const LOCAL_CHARS = /^[A-Za-z0-9.!#$%&'*+/=?^_{|}~-]+$/
const LABEL = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/
const LAST_LABEL = /^[a-z]{2,}$/

/** The normalised address, or null when it is not acceptable (the server's 400 bad_email). */
export function normaliseEmail(input: string): string | null {
  if (typeof input !== 'string') return null
  let a = 0
  let b = input.length
  while (a < b && input.charCodeAt(a) === 0x20) a++
  while (b > a && input.charCodeAt(b - 1) === 0x20) b--
  const s = input.slice(a, b)
  if (s.length < 3 || s.length > 254) return null
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x21 || c > 0x7e) return null // ASCII, printable, no space
  }
  const at = s.indexOf('@')
  if (at < 0 || at !== s.lastIndexOf('@')) return null
  const local = s.slice(0, at)
  const domain = s.slice(at + 1).toLowerCase()
  if (local.length < 1 || local.length > 64 || !LOCAL_CHARS.test(local)) return null
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return null
  const labels = domain.split('.')
  if (labels.length < 2) return null
  for (const l of labels) {
    if (l.length < 1 || l.length > 63 || !LABEL.test(l)) return null
  }
  if (!LAST_LABEL.test(labels[labels.length - 1]!)) return null
  return `${local.toLowerCase()}@${domain}`
}
