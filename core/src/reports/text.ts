// String rules shared by report validation and canonical form (fixtures/reports/README.md).

/** NFC, then trim U+0020, U+0009, U+000A and U+000D from both ends and nothing else. */
export function cleanText(s: string): string {
  const n = s.normalize('NFC')
  let a = 0
  let b = n.length
  while (a < b && isTrimChar(n.charCodeAt(a))) a++
  while (b > a && isTrimChar(n.charCodeAt(b - 1))) b--
  return n.slice(a, b)
}

function isTrimChar(c: number): boolean {
  return c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d
}

/** Length in Unicode code points. */
export function codePointLength(s: string): number {
  let n = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1)
      if (d >= 0xdc00 && d <= 0xdfff) i++
    }
    n++
  }
  return n
}

/** U+0000 to U+001F and U+007F to U+009F. With allowLineFeed, U+000A is allowed. */
export function hasControlChar(s: string, allowLineFeed = false): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if ((c < 0x20 || (c >= 0x7f && c <= 0x9f)) && !(allowLineFeed && c === 0x0a)) return true
  }
  return false
}

export function countLineFeeds(s: string): number {
  let n = 0
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 0x0a) n++
  return n
}

/** Rounds to 5 decimals, half away from zero; negative zero becomes 0. */
export function round5(x: number): number {
  const r = Math.round(Math.abs(x) * 1e5) / 1e5
  return r === 0 ? 0 : x < 0 ? -r : r
}
