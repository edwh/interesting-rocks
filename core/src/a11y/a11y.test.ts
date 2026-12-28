import { describe, expect, it } from 'vitest'
import {
  accessibleName,
  checkElements,
  checkTokenPairs,
  contrastRatio,
  isInteractive,
  isLargeText,
  meetsContrast,
  parseColour,
} from './index'
import type { ElementInfo, TokenFile } from './index'

describe('contrastRatio', () => {
  it('CU-A11Y-02 matches the published reference values [REQ-03]', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5)
    expect(contrastRatio('#767676', '#ffffff')).toBeCloseTo(4.54, 2)
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2)
    expect(contrastRatio('#808080', '#808080')).toBeCloseTo(1, 5)
    expect(contrastRatio('#ff0000', '#ffffff')).toBeCloseTo(4.0, 1)
  })

  it('CU-A11Y-03 short hex, rgb() and rgba() forms read the same colours [REQ-03]', () => {
    expect(parseColour('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 })
    expect(parseColour('#1d2320')).toEqual({ r: 0x1d, g: 0x23, b: 0x20, a: 1 })
    expect(parseColour('rgb(10, 20, 30)')).toEqual({ r: 10, g: 20, b: 30, a: 1 })
    expect(parseColour('rgba(10,20,30,0.5)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 })
    expect(parseColour('#00000080').a).toBeCloseTo(128 / 255, 5)
    expect(contrastRatio('rgb(0,0,0)', '#fff')).toBeCloseTo(21, 5)
  })

  it('CU-A11Y-04 a colour that cannot be read throws, so a typo in a token cannot pass [REQ-03]', () => {
    for (const bad of ['', 'red', '#12', '#ggg', 'rgb(1,2)', 'rgb(300,0,0)', '#12345']) {
      expect(() => parseColour(bad), bad).toThrow()
    }
  })

  it('CU-A11Y-05 a translucent foreground is blended over the background first [REQ-03]', () => {
    // 50 percent black over white is mid grey #808080 (rounded), ratio 3.95
    expect(contrastRatio('rgba(0,0,0,0.5)', '#ffffff')).toBeCloseTo(contrastRatio('#808080', '#ffffff'), 1)
    expect(contrastRatio('rgba(255,255,255,0)', '#ffffff')).toBeCloseTo(1, 5)
  })

  it('CU-A11Y-06 the thresholds are 4.5 for text, 3 for large text and graphics [REQ-03]', () => {
    expect(meetsContrast(4.5, 'text')).toBe(true)
    expect(meetsContrast(4.49, 'text')).toBe(false)
    expect(meetsContrast(3, 'large')).toBe(true)
    expect(meetsContrast(2.99, 'large')).toBe(false)
    expect(meetsContrast(3, 'graphic')).toBe(true)
    expect(meetsContrast(2.9, 'graphic')).toBe(false)
  })

  it('CU-A11Y-07 text is large from 24 px, or from 18.66 px when bold [REQ-03]', () => {
    expect(isLargeText(24, false)).toBe(true)
    expect(isLargeText(23.9, false)).toBe(false)
    expect(isLargeText(18.66, true)).toBe(true)
    expect(isLargeText(18.6, true)).toBe(false)
  })
})

describe('checkTokenPairs', () => {
  const tokens: TokenFile = {
    version: 1,
    themes: {
      light: { bg: '#eceeea', panel: '#f7f8f5', ink: '#1d2320', faint: '#bbbbbb' },
      dark: { bg: '#101311', panel: '#181c19', ink: '#ecefea', faint: '#2a2f2c' },
    },
    pairs: [
      { fg: 'ink', bg: 'panel', min: 4.5, use: 'body text' },
      { fg: 'faint', bg: 'panel', min: 3, use: 'control border' },
    ],
  }

  it('CU-A11Y-08 every pair in every theme is measured and a failing pair is reported with its numbers [REQ-03]', () => {
    const v = checkTokenPairs(tokens)
    expect(v.map((x) => `${x.theme}:${x.fg}/${x.bg}`)).toEqual(['light:faint/panel', 'dark:faint/panel'])
    expect(v[0]?.min).toBe(3)
    expect(v[0]?.ratio).toBeLessThan(3)
  })

  it('CU-A11Y-09 a pair that names a token a theme lacks is a violation, not a silent pass [REQ-03]', () => {
    const t: TokenFile = { ...tokens, pairs: [{ fg: 'ink', bg: 'missing', min: 4.5, use: 'x' }] }
    const v = checkTokenPairs(t)
    expect(v).toHaveLength(2)
    expect(v[0]?.problem).toBe('unknown-token')
  })

  it('CU-A11Y-10 a file with no pairs or no themes is a violation [REQ-03]', () => {
    expect(checkTokenPairs({ version: 1, themes: {}, pairs: [] }).length).toBeGreaterThan(0)
    expect(checkTokenPairs({ ...tokens, pairs: [] }).length).toBeGreaterThan(0)
  })
})

const btn = (o: Partial<ElementInfo> = {}): ElementInfo => ({ tag: 'button', width: 48, height: 48, ...o })

describe('accessibleName', () => {
  it('CU-A11Y-11 the name comes from labelledby, then aria-label, then the native source, then title [REQ-03]', () => {
    expect(accessibleName(btn({ labelledByText: ' By  id ', ariaLabel: 'x', text: 'y' }))).toBe('By id')
    expect(accessibleName(btn({ ariaLabel: 'Close', text: 'x' }))).toBe('Close')
    expect(accessibleName(btn({ text: ' Show\n on map ' }))).toBe('Show on map')
    expect(accessibleName(btn({ title: 'Tip' }))).toBe('Tip')
    expect(accessibleName(btn())).toBe('')
  })

  it('CU-A11Y-12 an input takes its label, an image input its alt, and placeholder alone is not a name [REQ-03]', () => {
    expect(accessibleName({ tag: 'input', type: 'text', labelText: 'Search' })).toBe('Search')
    expect(accessibleName({ tag: 'input', type: 'image', alt: 'Go' })).toBe('Go')
    expect(accessibleName({ tag: 'input', type: 'text', placeholder: 'Search' })).toBe('')
  })
})

describe('checkElements', () => {
  it('CU-A11Y-13 which elements count as interactive [REQ-03]', () => {
    expect(isInteractive(btn())).toBe(true)
    expect(isInteractive({ tag: 'a', href: '#x' })).toBe(true)
    expect(isInteractive({ tag: 'a' })).toBe(false)
    expect(isInteractive({ tag: 'input', type: 'hidden' })).toBe(false)
    expect(isInteractive({ tag: 'input', type: 'text' })).toBe(true)
    expect(isInteractive({ tag: 'select' })).toBe(true)
    expect(isInteractive({ tag: 'textarea' })).toBe(true)
    expect(isInteractive({ tag: 'div', role: 'button' })).toBe(true)
    expect(isInteractive({ tag: 'div', tabindex: 0 })).toBe(true)
    expect(isInteractive({ tag: 'div', tabindex: -1 })).toBe(false)
    expect(isInteractive({ tag: 'div' })).toBe(false)
    expect(isInteractive(btn({ hidden: true }))).toBe(false)
  })

  it('CU-A11Y-14 a button with no name is a violation [REQ-03]', () => {
    const v = checkElements([btn({ text: 'Fine' }), btn()])
    expect(v.map((x) => [x.index, x.code])).toEqual([[1, 'no-name']])
  })

  it('CU-A11Y-15 a 20 px target is a violation and 48 px passes, hidden and non-interactive are skipped [REQ-03]', () => {
    const v = checkElements([
      btn({ text: 'a', width: 20, height: 48 }),
      btn({ text: 'b', width: 48, height: 47.5 }),
      btn({ text: 'c', width: 48, height: 48 }),
      btn({ text: 'd', width: 10, height: 10, hidden: true }),
      { tag: 'div', width: 5, height: 5 },
    ])
    expect(v.map((x) => [x.index, x.code])).toEqual([
      [0, 'small-target'],
      [1, 'small-target'],
    ])
  })

  it('CU-A11Y-16 a name that is only a symbol, or is a text key left untranslated, is a violation [REQ-03]', () => {
    const v = checkElements([
      btn({ ariaLabel: '×' }),
      btn({ ariaLabel: '✕ ' }),
      btn({ ariaLabel: 'card.visit.mark' }),
      btn({ ariaLabel: 'Close' }),
      btn({ ariaLabel: 'milestonesociety.co.uk' }), // the address of a website is a name
      btn({ ariaLabel: 'card.org' }),
      btn({ ariaLabel: 'org.card' }),
    ])
    expect(v.map((x) => [x.index, x.code])).toEqual([
      [0, 'symbol-only-name'],
      [1, 'symbol-only-name'],
      [2, 'untranslated-name'],
      [6, 'untranslated-name'],
    ])
  })

  it('CU-A11Y-17 an element with no size known is not passed as large enough [REQ-03]', () => {
    const v = checkElements([{ tag: 'button', text: 'x' }])
    expect(v.map((x) => x.code)).toEqual(['small-target'])
  })

  it('CU-A11Y-18 the minimum target can be changed by the caller [REQ-03]', () => {
    expect(checkElements([btn({ text: 'a', width: 44, height: 44 })], { minTarget: 44 })).toEqual([])
  })
})
