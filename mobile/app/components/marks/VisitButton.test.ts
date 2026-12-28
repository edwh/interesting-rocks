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
  const w = mount(VisitButton, { props: { visitedOn, visitedText, today: '2026-12-09', moreText: 'Add photos or a comment', canShare: true } })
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

  it('CT-VISIT-02 once visited it shows the date, whose tap opens and closes the row with the date and Remove; nothing is removed by that tap [REQ-09]', async () => {
    const w = show('2026-12-05', t('card.visit.done', { date: '5 Dec 2026' }))
    const done = w.get('[data-testid=card-visit-done]')
    expect(done.text()).toBe('Visited 5 Dec 2026')
    expect(done.attributes('aria-label')).toBe(`Visited 5 Dec 2026. ${t('card.visit.edit')}`)
    expect(done.attributes('aria-expanded')).toBe('false')
    expect(w.find('[data-testid=card-visit-edit]').exists()).toBe(false)
    await done.trigger('click')
    expect(done.attributes('aria-expanded')).toBe('true')
    expect(w.get('[data-testid=card-visit-edit]').attributes('id')).toBe(done.attributes('aria-controls'))
    expect(w.emitted('unmark')).toBeUndefined()
    expect(w.get('[data-testid=card-visit-remove]').text()).toBe(t('card.visit.remove'))
    await w.get('[data-testid=card-visit-remove]').trigger('click')
    expect(w.emitted('unmark')).toHaveLength(1)
    // marked again, the row does not open by itself
    await w.setProps({ visitedOn: null, visitedText: null })
    await w.setProps({ visitedOn: '2026-12-09', visitedText: 'Visited 9 Dec 2026' })
    expect(w.find('[data-testid=card-visit-edit]').exists()).toBe(false)
  })

  it('CT-VISIT-03 the date starts at the visit day, stops at today, and a picked day raises change-date [REQ-09]', async () => {
    const w = show('2026-12-05', 'Visited 5 Dec 2026')
    await w.get('[data-testid=card-visit-done]').trigger('click')
    const input = w.get('[data-testid=card-visit-date]')
    expect(input.attributes('max')).toBe('2026-12-09')
    expect((input.element as HTMLInputElement).value).toBe('2026-12-05')
    expect(w.get('[data-testid=card-visit-edit] label').text()).toBe(t('card.visit.date_label'))
    ;(input.element as HTMLInputElement).value = '2026-11-20'
    await input.trigger('change')
    expect(w.emitted('change-date')).toEqual([['2026-11-20']])
  })

  it('CT-VISIT-04 an empty, unchanged or later day is ignored [REQ-09]', async () => {
    const w = show('2026-12-05', 'Visited 5 Dec 2026')
    await w.get('[data-testid=card-visit-done]').trigger('click')
    const input = w.get('[data-testid=card-visit-date]')
    for (const v of ['', '2026-12-05', '2026-12-10']) {
      ;(input.element as HTMLInputElement).value = v
      await input.trigger('change')
    }
    expect(w.emitted('change-date')).toBeUndefined()
  })

  it('CT-VISIT-05 Share and the way back into the visit raise their events; no Share where there is nothing to share [REQ-09]', async () => {
    const w = show('2026-12-05', 'Visited 5 Dec 2026')
    await w.get('[data-testid=card-visit-share]').trigger('click')
    await w.get('[data-testid=card-visit-more]').trigger('click')
    expect([w.emitted('share'), w.emitted('more')].map((e) => e?.length)).toEqual([1, 1])
    await w.setProps({ canShare: false })
    expect(w.find('[data-testid=card-visit-share]').exists()).toBe(false)
  })
})
