import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import LayerGroups from './LayerGroups.vue'
import type { LayerItem } from './LayerRow.vue'

function item(o: Partial<LayerItem> & { key: string; name: string; family: string }): LayerItem {
  return { idx: 0, description: '', defaultOn: true, icon: 'star', color: '#e34948', ink: '#ffffff', total: 10, done: 0, on: true, ...o }
}
const layers: LayerItem[] = [
  item({ idx: 0, key: 'art', name: 'Andy Goldsworthy', family: 'art', total: 87, description: 'Sheepfolds and arches' }),
  item({ idx: 1, key: 'wells', name: 'Holy wells', family: 'old', description: 'Springs with a story', done: 3, total: 40 }),
  item({ idx: 2, key: 'rocks', name: 'Interesting rocks', family: 'nature', description: 'Glacial erratics and tors', on: false }),
  item({ idx: 3, key: 'listed', name: 'Listed buildings', family: 'listed', description: 'Grade I', on: true }),
]
const open = (props: Record<string, unknown> = {}) => mount(LayerGroups, { props: { layers, openGroups: {}, ...props } })

describe('LayerGroups', () => {
  it('CT-LAYERS-01 groups are in order of first appearance, old and listed share one group, and each says how many are on [REQ-04]', () => {
    const w = open()
    expect(w.findAll('[data-testid^=filters-group-]').map((g) => g.attributes('data-testid'))).toEqual([
      'filters-group-art', 'filters-group-old', 'filters-group-nature',
    ])
    expect(w.get('[data-testid=filters-group-old]').text()).toContain(t('filters.group_sum', { on: 2, total: 2 }))
    expect(w.get('[data-testid=filters-group-nature]').text()).toContain(t('filters.group_sum', { on: 0, total: 1 }))
    expect(w.get('#layers-head').text()).toContain(t('filters.layers_sum', { on: 3, total: 4 }))
  })

  it('CT-LAYERS-02 All on and All off are disabled when they would change nothing [REQ-04]', async () => {
    const w = open()
    expect(w.get('[data-testid=filters-all-on]').attributes('disabled')).toBeUndefined()
    expect(w.get('[data-testid=filters-all-off]').attributes('disabled')).toBeUndefined()
    await w.get('[data-testid=filters-all-off]').trigger('click')
    expect(w.emitted('all')).toEqual([[false]])
    const allOn = open({ layers: layers.map((l) => ({ ...l, on: true })) })
    expect(allOn.get('[data-testid=filters-all-on]').attributes('disabled')).toBeDefined()
    const allOff = open({ layers: layers.map((l) => ({ ...l, on: false })) })
    expect(allOff.get('[data-testid=filters-all-off]').attributes('disabled')).toBeDefined()
  })

  it('CT-LAYERS-03 a layer row is a switch that reads its state and the whole row toggles it [REQ-04]', async () => {
    const w = open()
    const row = w.get('[data-testid=layer-switch-rocks]')
    expect(row.attributes('role')).toBe('switch')
    expect(row.attributes('aria-checked')).toBe('false')
    await row.trigger('click')
    expect(w.emitted('toggle-layer')).toEqual([['rocks', true]])
    expect(w.get('[data-testid=layer-switch-art]').attributes('aria-checked')).toBe('true')
  })

  it('CT-LAYERS-04 the count is done over total once some of the layer is visited, else the total [REQ-04][REQ-09]', () => {
    const w = open()
    expect(w.get('[data-testid=layer-switch-wells]').text()).toContain('3/40')
    expect(w.get('[data-testid=layer-switch-art]').text()).toContain('87')
    expect(w.get('[data-testid=layer-switch-art]').text()).not.toContain('/')
  })

  it('CT-LAYERS-05 a folded group is hidden and its chevron button says so, and the button asks to fold it the other way [REQ-04]', async () => {
    const w = open({ openGroups: { art: false } })
    const head = w.get('[data-testid=filters-group-art] .group-row')
    expect(head.attributes('aria-expanded')).toBe('false')
    expect(w.get('#group-body-art').attributes('style')).toContain('display: none')
    expect(w.get('#group-body-old').attributes('style') ?? '').not.toContain('display: none')
    await head.trigger('click')
    expect(w.emitted('fold')).toEqual([['art', true]])
  })

  it('CT-LAYERS-06 find matches a layer by its description or its group name, forces matching groups open and keeps the saved state [REQ-04]', async () => {
    const w = open({ openGroups: { nature: false, art: false } })
    const find = w.get('[data-testid=filters-find]')
    await find.setValue('erratic')
    expect(w.findAll('[data-testid^=filters-group-]').map((g) => g.attributes('data-testid'))).toEqual(['filters-group-nature'])
    expect(w.get('[data-testid=filters-group-nature] .group-row').attributes('aria-expanded')).toBe('true')
    await find.setValue('art in the')
    expect(w.findAll('[data-testid^=filters-group-]').map((g) => g.attributes('data-testid'))).toEqual(['filters-group-art'])
    await find.setValue('')
    expect(w.get('[data-testid=filters-group-nature] .group-row').attributes('aria-expanded')).toBe('false')
    expect(w.emitted('fold')).toBeUndefined()
  })

  it('CT-LAYERS-07 find with no match says so politely and the box has a name [REQ-04]', async () => {
    const w = open()
    await w.get('[data-testid=filters-find]').setValue('zzzz')
    const none = w.get('[data-testid=filters-find-none]')
    expect(none.text()).toBe(t('filters.find_none'))
    expect(none.attributes('role')).toBe('status')
    expect(w.get('[data-testid=filters-find]').attributes('aria-label')).toBe(t('filters.find_label'))
  })
})
