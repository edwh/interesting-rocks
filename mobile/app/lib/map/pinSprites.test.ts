import { describe, expect, it } from 'vitest'
import { pinGeometry } from '@rocks/core/icons'
import type { PinVariant } from '@rocks/core/icons'
import { LIGHT_PALETTE, paletteFrom, spriteHalf, spriteKey } from './pinSprites'

const open: PinVariant = { access: 'open', multi: false, visited: false, wanted: false }

describe('paletteFrom', () => {
  it('CU-SPRITE-01 reads each colour from the design tokens and falls back to the light value where a token is empty [REQ-03]', () => {
    const vars: Record<string, string> = { '--sand': ' #e07a5c ', '--panel': '#1c211e', '--pin-ink': '' }
    const p = paletteFrom((name) => vars[name] ?? '')
    expect(p.sand).toBe('#e07a5c')
    expect(p.panel).toBe('#1c211e')
    expect(p.pinInk).toBe(LIGHT_PALETTE.pinInk)
    expect(p.wanted).toBe(LIGHT_PALETTE.wanted)
  })
})

describe('spriteHalf', () => {
  it('CU-SPRITE-02 is big enough for the rings, the badges and the selected ring, and grows with them [REQ-03]', () => {
    const plain = spriteHalf(pinGeometry(open, false), false)
    const limited = spriteHalf(pinGeometry({ ...open, access: 'limited' }, false), false)
    const badged = spriteHalf(pinGeometry({ ...open, visited: true, wanted: true }, false), false)
    const selected = spriteHalf(pinGeometry(open, false), true)
    expect(plain).toBeGreaterThanOrEqual(10 + 2 + 3) // radius plus shadow
    expect(limited).toBeGreaterThan(plain) // the two outer rings reach 4 px beyond the disc
    expect(badged).toBeGreaterThan(plain) // the badges sit outside the disc
    expect(selected).toBeGreaterThan(plain) // 1.3 times larger inside a 3 px ring
    expect(Number.isInteger(plain)).toBe(true)
  })
})

describe('spriteKey', () => {
  it('CU-SPRITE-03 is one key per layer, look, selection and pixel ratio, so a sprite is drawn once [REQ-03]', () => {
    const k = (sel: boolean, dpr: number, v = open) => spriteKey(4, v, sel, dpr)
    expect(k(false, 2)).toBe(k(false, 2))
    expect(k(true, 2)).not.toBe(k(false, 2))
    expect(k(false, 3)).not.toBe(k(false, 2))
    expect(k(false, 2, { ...open, visited: true })).not.toBe(k(false, 2))
    expect(spriteKey(5, open, false, 2)).not.toBe(k(false, 2))
  })
})
