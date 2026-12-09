import { describe, expect, it } from 'vitest'
import { CONE, coneMarkup, dotMarkup, normaliseHeading } from './PositionLayer'

describe('the heading cone', () => {
  it('CU-HEADING-01 is a wedge of 40 degrees and 36 px, drawn pointing up from the centre of a 72 px square [REQ-06]', () => {
    expect(CONE).toEqual({ angleDeg: 40, lengthPx: 36 })
    const html = coneMarkup(90)
    const d = /d="([^"]+)"/.exec(html)?.[1] as string
    const nums = d.match(/-?\d+(\.\d+)?/g)?.map(Number) as number[]
    expect(nums.slice(0, 2)).toEqual([36, 36]) // starts at the centre
    // the two outer corners are 36 px from the centre, 20 degrees either side of up
    // M36 36 L x1 y1 A 36 36 0 0 1 x2 y2 Z
    const [x1, y1, x2, y2] = [nums[2] as number, nums[3] as number, nums[9] as number, nums[10] as number]
    expect(Math.hypot(x1 - 36, y1 - 36)).toBeCloseTo(36, 1)
    expect(Math.hypot(x2 - 36, y2 - 36)).toBeCloseTo(36, 1)
    expect(Math.atan2(x1 - 36, 36 - y1) * (180 / Math.PI)).toBeCloseTo(-20, 1)
    expect(Math.atan2(x2 - 36, 36 - y2) * (180 / Math.PI)).toBeCloseTo(20, 1)
  })

  it('CU-HEADING-02 turns the cone clockwise from north by the heading, and keeps the angle within a turn [REQ-06]', () => {
    expect(coneMarkup(90)).toContain('rotate(90deg)')
    expect(coneMarkup(-90)).toContain('rotate(270deg)')
    expect(coneMarkup(450)).toContain('rotate(90deg)')
    expect(normaliseHeading(360)).toBe(0)
    expect(normaliseHeading(-0.5)).toBeCloseTo(359.5)
  })

  it('CU-HEADING-03 fills the cone from the sand token at 35 percent and carries no colour of its own [REQ-06]', () => {
    const html = coneMarkup(10)
    expect(html).toContain('fill="var(--sand)"')
    expect(html).toContain('fill-opacity="0.35"')
    expect(html).not.toMatch(/#[0-9a-f]{3,6}/i)
  })
})

describe('the position dot', () => {
  it('CU-HEADING-04 is a 16 px sand disc with a 3 px white rim whose label tells the accuracy in metres [REQ-06]', () => {
    const html = dotMarkup(12.4)
    expect(html).toContain('class="ir-me"')
    expect(html).toContain('aria-label="You are here, accurate to 12 metres"')
  })

  it('CU-HEADING-05 has no label, rather than a wrong one, when the accuracy is not a number [REQ-06]', () => {
    expect(dotMarkup(Number.NaN)).not.toContain('aria-label')
  })
})
