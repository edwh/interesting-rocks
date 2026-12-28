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
  const w = mount(VisitButton, { props: { visitedOn, visitedText, canShare: true } })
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

  it('CT-VISIT-02 once visited a line says when, which is not a button, and there are two: Edit my visit and Share [REQ-09]', async () => {
    const w = show('2026-12-05', t('card.visit.done', { date: '5 Dec 2026' }))
    const done = w.get('[data-testid=card-visit-done]')
    expect(done.text()).toBe('Visited 5 Dec 2026')
    expect(done.element.tagName).toBe('P')
    expect(w.findAll('button').map((b) => b.text())).toEqual([t('card.visit.edit'), t('card.visit.share')])
    await w.get('[data-testid=card-visit-edit]').trigger('click')
    await w.get('[data-testid=card-visit-share]').trigger('click')
    expect([w.emitted('edit'), w.emitted('share'), w.emitted('mark')].map((e) => e?.length)).toEqual([1, 1, undefined])
  })

  it('CT-VISIT-05 no Share where there is nothing to share [REQ-09]', async () => {
    const w = show('2026-12-05', 'Visited 5 Dec 2026')
    await w.setProps({ canShare: false })
    expect(w.findAll('button').map((b) => b.attributes('data-testid'))).toEqual(['card-visit-edit'])
  })
})
