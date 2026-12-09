import { describe, expect, it } from 'vitest'
import { contrastViolations, controlViolations } from './a11y'
import type { ControlInfo, TextSample } from './a11y'

// The checks themselves are tested against bad input, so that a browser test that finds nothing wrong is believable
// (testing.md section 7, ST-A11Y-01..04).

const control = (over: Partial<ControlInfo>): ControlInfo => ({
  tag: 'button',
  text: 'Open',
  width: 48,
  height: 48,
  where: 'x',
  inline: false,
  region: '',
  ...over,
})
const sample = (over: Partial<TextSample>): TextSample => ({ text: 'Hello', fg: 'rgb(0, 0, 0)', bg: 'rgb(255, 255, 255)', sizePx: 16, bold: false, where: 'p', ...over })

describe('ST-A11Y controls of the browser tests', () => {
  it('ST-A11Y-01 a button with no name is a violation, and a good one is not [REQ-03]', () => {
    expect(controlViolations([control({ text: '' })]).map((v) => v.code)).toEqual(['no-name'])
    expect(controlViolations([control({})])).toEqual([])
    expect(controlViolations([control({ text: '', ariaLabel: 'Close' })])).toEqual([])
  })

  it('ST-A11Y-02 a 20 px target is a violation, an inline link in a sentence is not, and the reviewed credit may be 24 px [REQ-03]', () => {
    expect(controlViolations([control({ width: 20, height: 20 })]).map((v) => v.code)).toEqual(['small-target'])
    expect(controlViolations([control({ tag: 'a', href: '#', text: 'a link', width: 60, height: 19, inline: true })])).toEqual([])
    expect(controlViolations([control({ tag: 'a', href: '#', text: 'credit', width: 167, height: 24, region: 'map-attribution' })])).toEqual([])
    // The exception has a floor: a credit under 24 px is still a violation.
    expect(controlViolations([control({ tag: 'a', href: '#', text: 'credit', width: 167, height: 16, region: 'map-attribution' })]).map((v) => v.code)).toEqual(['small-target'])
    // A target of 47 by 48 is not enough.
    expect(controlViolations([control({ width: 47, height: 48 })]).map((v) => v.code)).toEqual(['small-target'])
  })

  it('ST-A11Y-03 grey on white at 2 to 1 is a violation, text over a picture needs a reviewed reason, and large text needs only 3 [REQ-03]', () => {
    expect(contrastViolations([sample({ fg: 'rgb(170, 170, 170)' })], [])).toHaveLength(1)
    expect(contrastViolations([sample({})], [])).toEqual([])
    expect(contrastViolations([sample({ unknown: 'a picture or gradient', where: 'photo-count' })], [])).toHaveLength(1)
    expect(contrastViolations([sample({ unknown: 'a picture or gradient', where: 'photo-count' })], ['photo-count'])).toEqual([])
    // 3.4 to 1 passes as large text (24 px) and fails as small text.
    const grey = 'rgb(140, 140, 140)'
    expect(contrastViolations([sample({ fg: grey, sizePx: 24 })], [])).toEqual([])
    expect(contrastViolations([sample({ fg: grey, sizePx: 16 })], [])).toHaveLength(1)
  })
})
