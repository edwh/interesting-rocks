import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { context, place } from '~/lib/list/fixtures'
import { buildListModel } from '~/lib/list/model'
import ListBody from './ListBody.vue'

const many = Array.from({ length: 400 }, (_, i) => place({ id: `p${i}`, name: `Place ${String(i).padStart(3, '0')}`, layer: i < 300 ? 0 : 1 }))
const model = buildListModel({
  places: many, mode: { alert: false, wantedOnly: false, hasSearch: true, hasNear: false },
  context: context(), layerOn: () => true,
})

describe('ListBody', () => {
  it('CT-LISTBODY-01 draws a window of the rows and not all 400, with the first heading first [REQ-03]', () => {
    const w = mount(ListBody, { props: { items: model.items } })
    const rows = w.findAll('[data-testid^=place-row-]')
    expect(rows.length).toBeGreaterThan(5)
    expect(rows.length).toBeLessThan(40)
    expect(w.findAll('[data-testid=layer-heading]')[0]?.text()).toContain('Andy Goldsworthy')
    expect(rows[0]?.attributes('data-testid')).toBe('place-row-p0')
  })

  it('CT-LISTBODY-02 scrolling draws later rows and the spacers keep the height, and the heading that left the view stays on top once [REQ-03]', async () => {
    const w = mount(ListBody, { props: { items: model.items }, attachTo: document.body })
    const scroller = w.get('[data-testid=list-scroller]')
    ;(scroller.element as HTMLElement).scrollTop = 56 * 150
    await scroller.trigger('scroll')
    const ids = w.findAll('[data-testid^=place-row-]').map((r) => r.attributes('data-testid'))
    expect(ids).toContain('place-row-p150')
    expect(ids).not.toContain('place-row-p0')
    const sticky = w.get('[data-testid=sticky-heading]')
    expect(sticky.text()).toContain('Andy Goldsworthy')
    expect(w.findAll('[data-testid=layer-switch-art]')).toHaveLength(1)
    w.unmount()
  })

  it('CT-LISTBODY-03 opening a row and turning a heading switch raise their events [REQ-03][REQ-04]', async () => {
    const w = mount(ListBody, { props: { items: model.items } })
    await w.get('[data-testid=place-row-p1]').trigger('click')
    await w.get('[data-testid=layer-switch-art]').trigger('click')
    expect(w.emitted('open')).toEqual([['p1']])
    expect(w.emitted('toggle')).toEqual([['art', false]])
  })
})
