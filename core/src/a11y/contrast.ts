// WCAG 2.2 relative luminance and contrast ratio (testing.md section 7, CU-A11Y-01 and 02). Our own, small:
// no third-party accessibility checker is allowed (its licence).

export interface Colour {
  r: number
  g: number
  b: number
  /** 0 to 1. */
  a: number
}

/** Reads #rgb, #rrggbb, #rrggbbaa, rgb(r, g, b) and rgba(r, g, b, a). Throws on anything else. */
export function parseColour(text: string): Colour {
  const t = text.trim().toLowerCase()
  let m = /^#([0-9a-f]{3})$/.exec(t)
  if (m) {
    const h = m[1] ?? ''
    return { r: parseInt(h[0]! + h[0]!, 16), g: parseInt(h[1]! + h[1]!, 16), b: parseInt(h[2]! + h[2]!, 16), a: 1 }
  }
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(t)
  if (m) {
    const h = m[1] ?? ''
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: m[2] === undefined ? 1 : parseInt(m[2], 16) / 255,
    }
  }
  m = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([0-9]*\.?[0-9]+)\s*)?\)$/.exec(t)
  if (m) {
    const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])]
    const a = m[4] === undefined ? 1 : Number(m[4])
    if (r > 255 || g > 255 || b > 255 || a > 1) throw new Error(`parseColour: out of range: "${text}"`)
    return { r, g, b, a }
  }
  throw new Error(`parseColour: cannot read "${text}"`)
}

function channel(v: number): number {
  const s = v / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

/** WCAG relative luminance of an opaque colour. */
export function relativeLuminance(c: Colour): number {
  return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b)
}

function over(fg: Colour, bg: Colour): Colour {
  return {
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  }
}

/** Contrast ratio, 1 to 21. A translucent foreground is blended over the background first. */
export function contrastRatio(fg: string, bg: string): number {
  const back = parseColour(bg)
  const front = over(parseColour(fg), over(back, { r: 255, g: 255, b: 255, a: 1 }))
  const l1 = relativeLuminance(front)
  const l2 = relativeLuminance(over(back, { r: 255, g: 255, b: 255, a: 1 }))
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1]
  return (hi + 0.05) / (lo + 0.05)
}

export type ContrastUse = 'text' | 'large' | 'graphic'

/** 4.5 for text, 3 for large text and for interface parts and graphics. */
export function meetsContrast(ratio: number, use: ContrastUse): boolean {
  return ratio >= (use === 'text' ? 4.5 : 3)
}

/** Large text: 24 px or more, or 18.66 px or more when bold. */
export function isLargeText(sizePx: number, bold: boolean): boolean {
  return sizePx >= 24 || (bold && sizePx >= 18.66)
}

export interface TokenPair {
  fg: string
  bg: string
  min: number
  use: string
}
/** The machine form of the colour table (ux.md D-UX-36). */
export interface TokenFile {
  version: number
  themes: Record<string, Record<string, string>>
  pairs: TokenPair[]
  overImages?: { element: string; reason: string }[]
}
export interface TokenViolation {
  theme: string
  fg: string
  bg: string
  min: number
  ratio: number
  use: string
  problem: 'low-contrast' | 'unknown-token' | 'empty'
}

/** Measures every pair in every theme. An empty file, or a pair naming a colour a theme lacks, is a violation. */
export function checkTokenPairs(file: TokenFile): TokenViolation[] {
  const out: TokenViolation[] = []
  const themes = Object.entries(file.themes)
  if (themes.length === 0 || file.pairs.length === 0) {
    return [{ theme: '', fg: '', bg: '', min: 0, ratio: 0, use: 'file has no themes or no pairs', problem: 'empty' }]
  }
  for (const [theme, colours] of themes) {
    for (const p of file.pairs) {
      const fg = colours[p.fg]
      const bg = colours[p.bg]
      if (fg === undefined || bg === undefined) {
        out.push({ theme, fg: p.fg, bg: p.bg, min: p.min, ratio: 0, use: p.use, problem: 'unknown-token' })
        continue
      }
      const ratio = contrastRatio(fg, bg)
      if (ratio < p.min) out.push({ theme, fg: p.fg, bg: p.bg, min: p.min, ratio, use: p.use, problem: 'low-contrast' })
    }
  }
  return out
}
