import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import BearingArrow from './BearingArrow.vue'

const rotation = (w: ReturnType<typeof mount>, id: 'bearing-arrow' | 'bearing-north'): string =>
  /rotate\(([\d.]+)deg\)/.exec(w.get(`[data-testid=${id}]`).attributes('style') ?? '')?.[1] ?? ''

describe('BearingArrow', () => {
  it('CT-ARROW-01 it turns by the bearing minus the heading, and the north mark by minus the heading [REQ-06]', () => {
    const w = mount(BearingArrow, { props: { bearing: 45, heading: 90 } })
    expect(rotation(w, 'bearing-arrow')).toBe('315')
    expect(rotation(w, 'bearing-north')).toBe('270')
    expect(w.get('svg').attributes('data-north-up')).toBe('false')
  })

  it('CT-ARROW-02 with no heading it is north-up: the arrow is at the true bearing and north stays at the top [REQ-06]', () => {
    const w = mount(BearingArrow, { props: { bearing: 200, heading: null } })
    expect(rotation(w, 'bearing-arrow')).toBe('200')
    expect(rotation(w, 'bearing-north')).toBe('0')
    expect(w.get('svg').attributes('data-north-up')).toBe('true')
  })

  it('CT-ARROW-03 it follows a change of heading as the person turns, and is hidden from readers [REQ-06]', async () => {
    const w = mount(BearingArrow, { props: { bearing: 90, heading: 0 } })
    expect(rotation(w, 'bearing-arrow')).toBe('90')
    await w.setProps({ heading: 45 })
    expect(rotation(w, 'bearing-arrow')).toBe('45')
    expect(w.get('svg').attributes('aria-hidden')).toBe('true')
  })
})
