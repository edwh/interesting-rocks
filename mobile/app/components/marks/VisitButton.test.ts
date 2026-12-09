import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import VisitButton from './VisitButton.vue'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

function show(visitedOn: string | null, visitedText: string | null = null) {
  const w = mount(VisitButton, { props: { visitedOn, visitedText, today: '2026-12-09' } })
  wrappers.push(w)
  return w
}

describe('VisitButton', () => {
  it('CT-VISIT-01 not yet visited it offers Mark as visited, and a tap raises mark [REQ-09]', async () => {
    const w = show(null)
    expect(w.get('[data-testid=card-visit-mark]').text()).toBe(t('card.visit.mark'))
    expect(w.find('[data-testid=card-visit-done]').exists()).toBe(false)
    await w.get('[data-testid=card-visit-mark]').trigger('click')
    expect(w.emitted('mark')).toHaveLength(1)
  })

  it('CT-VISIT-02 once visited it shows the date, a tap removes the visit, and Change date is offered [REQ-09]', async () => {
    const w = show('2026-12-05', t('card.visit.done', { date: '5 Dec 2026' }))
    expect(w.get('[data-testid=card-visit-done]').text()).toBe('Visited 5 Dec 2026')
    expect(w.get('[data-testid=card-visit-done]').attributes('aria-pressed')).toBe('true')
    expect(w.get('[data-testid=card-visit-change]').text()).toBe(t('card.visit.change'))
    await w.get('[data-testid=card-visit-done]').trigger('click')
    expect(w.emitted('unmark')).toHaveLength(1)
  })

  it('CT-VISIT-03 the date picker starts at the visit day, stops at today, and a picked day raises change-date [REQ-09]', async () => {
    const w = show('2026-12-05', 'Visited 5 Dec 2026')
    const input = w.get('[data-testid=card-visit-date]')
    expect(input.attributes('max')).toBe('2026-12-09')
    expect((input.element as HTMLInputElement).value).toBe('2026-12-05')
    expect(input.attributes('aria-label')).toBe(t('card.visit.date_label'))
    ;(input.element as HTMLInputElement).value = '2026-11-20'
    await input.trigger('change')
    expect(w.emitted('change-date')).toEqual([['2026-11-20']])
  })

  it('CT-VISIT-04 an empty, unchanged or later day is ignored [REQ-09]', async () => {
    const w = show('2026-12-05', 'Visited 5 Dec 2026')
    const input = w.get('[data-testid=card-visit-date]')
    for (const v of ['', '2026-12-05', '2026-12-10']) {
      ;(input.element as HTMLInputElement).value = v
      await input.trigger('change')
    }
    expect(w.emitted('change-date')).toBeUndefined()
  })

  it('CT-VISIT-05 Change date asks the picker to open [REQ-09]', async () => {
    const w = mount(VisitButton, { props: { visitedOn: '2026-12-05', visitedText: 'x', today: '2026-12-09' }, attachTo: document.body })
    wrappers.push(w)
    const input = w.get('[data-testid=card-visit-date]').element as HTMLInputElement
    let opened = 0
    input.showPicker = () => {
      opened++
    }
    await w.get('[data-testid=card-visit-change]').trigger('click')
    expect(opened).toBe(1)
  })
})
