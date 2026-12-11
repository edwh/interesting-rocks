import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import DistanceCard from './DistanceCard.vue'

const card = (o: Record<string, unknown> = {}) => mount(DistanceCard, { props: { name: 'PR3 2NX', waiting: false, stepIndex: 5, units: 'mi', ...o } })

describe('DistanceCard', () => {
  it('CT-DIST-01 reads Within 10 miles of the name, one mile in the singular and kilometres when chosen [REQ-04][REQ-06]', () => {
    expect(card().get('[data-testid=near-label]').text()).toBe('Within 10 miles of PR3 2NX')
    expect(card({ stepIndex: 0 }).get('[data-testid=near-label]').text()).toBe('Within 1 mile of PR3 2NX')
    expect(card({ units: 'km', stepIndex: 5 }).get('[data-testid=near-label]').text()).toBe('Within 10 kilometres of PR3 2NX')
    expect(card({ units: 'km', stepIndex: 0 }).get('[data-testid=near-label]').text()).toBe('Within 1 kilometre of PR3 2NX')
  })

  it('CT-DIST-02 the slider has a name, its range, its value and a valuetext that follows the units [REQ-04]', () => {
    const s = card().get('[data-testid=near-slider]')
    expect(s.attributes('aria-label')).toBe(t('near.slider'))
    expect([s.attributes('min'), s.attributes('max')]).toEqual(['0', '13'])
    expect((s.element as HTMLInputElement).value).toBe('5')
    expect(s.attributes('aria-valuetext')).toBe('10 miles')
    expect(card({ units: 'km', stepIndex: 13 }).get('[data-testid=near-slider]').attributes('aria-valuetext')).toBe('100 kilometres')
  })

  it('CT-DIST-03 dragging raises step, releasing raises commit once, and the end labels name the shortest and longest [REQ-04]', async () => {
    const w = card()
    const s = w.get('[data-testid=near-slider]')
    ;(s.element as HTMLInputElement).value = '8'
    await s.trigger('input')
    expect(w.emitted('step')).toEqual([[8]])
    expect(w.emitted('commit')).toBeUndefined()
    await s.trigger('change')
    expect(w.emitted('commit')).toEqual([[8]])
    expect(w.text()).toContain('1 mile')
    expect(w.text()).toContain('100 miles')
  })

  it('CT-DIST-04 Nearer and Further move one step, commit at once, and stop at the ends [REQ-04]', async () => {
    const w = card()
    await w.get('[data-testid=near-nearer]').trigger('click')
    await w.get('[data-testid=near-further]').trigger('click')
    expect(w.emitted('step')).toEqual([[4], [6]])
    expect(w.emitted('commit')).toEqual([[4], [6]])
    expect(card({ stepIndex: 0 }).get('[data-testid=near-nearer]').attributes('disabled')).toBeDefined()
    expect(card({ stepIndex: 13 }).get('[data-testid=near-further]').attributes('disabled')).toBeDefined()
  })

  it('CT-DIST-05 with my location chosen and no fix it says it is waiting, and the clear button raises clear [REQ-06]', async () => {
    const w = card({ waiting: true, name: t('near.yours') })
    expect(w.get('[data-testid=near-label]').text()).toBe(t('near.waiting'))
    await w.get('[data-testid=near-clear]').trigger('click')
    expect(w.emitted('clear')).toHaveLength(1)
    expect(w.get('[data-testid=near-clear]').attributes('aria-label')).toBe(t('near.clear'))
  })
})
