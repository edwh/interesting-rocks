import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import { makeKit, mountWith } from '~/lib/list/testkit'
import type { Kit } from '~/lib/list/testkit'
import { useUiStore } from '~/stores/ui'
import FromBar from './FromBar.vue'
import type { LocalPlace } from './suggest'

const angel: LocalPlace = { id: 'angel', name: 'Angel of the North', sub: 'Art · Gateshead', lat5: 5495000, lon5: -158000, icon: 'star', color: '#e34948', ink: '#ffffff' }
const base = { near: null, stepIndex: 5, units: 'mi', local: [], hits: null, status: 'idle', online: true }

let kit: Kit
let wrappers: VueWrapper[] = []
beforeEach(() => {
  kit = makeKit()
})
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})
function bar(props: Record<string, unknown> = {}) {
  const w = mountWith(kit, FromBar, { props: { ...base, ...props }, attach: true })
  wrappers.push(w)
  return w
}
const field = (w: VueWrapper) => w.get('[data-testid=from-field]')
const kinds = (w: VueWrapper) => w.findAll('[role=option]').map((o) => o.attributes('data-testid')?.replace('from-option-', ''))

describe('FromBar', () => {
  it('CT-FROM-01 the field is a combobox with a name, and My location is the first row on focus [REQ-04][REQ-06]', async () => {
    const w = bar()
    const f = field(w)
    expect(f.attributes('role')).toBe('combobox')
    expect(f.attributes('aria-autocomplete')).toBe('list')
    expect(f.attributes('aria-label')).toBe(t('near.label'))
    expect(f.attributes('placeholder')).toBe(t('near.placeholder'))
    await f.trigger('focus')
    expect(f.attributes('aria-expanded')).toBe('true')
    expect(kinds(w)).toEqual(['mine'])
    expect(w.get('[role=option]').text()).toContain(t('near.mine'))
    expect(w.get('[role=option]').text()).toContain(t('near.mine_sub'))
    expect(f.attributes('aria-controls')).toBe(w.get('[role=listbox]').attributes('id'))
  })

  it('CT-FROM-02 typing tells the page what was typed, offers local places from three characters and a lookup row from two, and sends nothing itself [REQ-04][REQ-14]', async () => {
    const w = bar({ local: [angel] })
    await field(w).setValue('an')
    expect(kinds(w)).toEqual(['mine', 'lookup'])
    await field(w).setValue('ang')
    expect(kinds(w)).toEqual(['mine', 'place', 'lookup'])
    expect(w.emitted('input')).toEqual([['an'], ['ang']])
    expect(w.emitted('lookup')).toBeUndefined()
    const lookup = w.get('[data-testid=from-option-lookup]')
    expect(lookup.text()).toContain(t('near.lookup', { text: 'ang' }))
    expect(lookup.text()).toContain(t('near.lookup_sub'))
  })

  it('CT-FROM-03 offline the lookup row says it needs a connection and cannot be chosen [REQ-04][REQ-14]', async () => {
    const w = bar({ online: false })
    await field(w).setValue('pr3 2nx')
    const row = w.get('[data-testid=from-option-lookup]')
    expect(row.text()).toContain(t('near.lookup_offline_sub'))
    expect(row.attributes('aria-disabled')).toBe('true')
    await row.trigger('click')
    await field(w).trigger('keydown', { key: 'Enter' })
    expect(w.emitted('lookup')).toBeUndefined()
  })

  it('CT-FROM-04 choosing the lookup row asks once for that text and keeps the panel for the answers [REQ-04][REQ-14]', async () => {
    const w = bar()
    await field(w).setValue('pr3 2nx')
    await w.get('[data-testid=from-option-lookup]').trigger('click')
    expect(w.emitted('lookup')).toEqual([[{ text: 'pr3 2nx', pickFirst: false }]])
    expect(field(w).attributes('aria-expanded')).toBe('true')
  })

  it('CT-FROM-05 Enter with nothing highlighted looks up the typed text and asks for the first result to be taken [REQ-04]', async () => {
    const w = bar()
    await field(w).setValue('lancaster')
    await field(w).trigger('keydown', { key: 'Enter' })
    expect(w.emitted('lookup')).toEqual([[{ text: 'lancaster', pickFirst: true }]])
  })

  it('CT-FROM-06 Up and Down move through the rows and wrap, naming the row in aria-activedescendant, and Enter takes it [REQ-04]', async () => {
    const w = bar({ local: [angel] })
    await field(w).setValue('ang')
    await field(w).trigger('keydown', { key: 'ArrowDown' })
    expect(field(w).attributes('aria-activedescendant')).toBe(w.findAll('[role=option]')[0]?.attributes('id'))
    await field(w).trigger('keydown', { key: 'ArrowUp' })
    const last = w.findAll('[role=option]')[2]
    expect(field(w).attributes('aria-activedescendant')).toBe(last?.attributes('id'))
    expect(last?.attributes('aria-selected')).toBe('true')
    await field(w).trigger('keydown', { key: 'ArrowDown' })
    await field(w).trigger('keydown', { key: 'ArrowDown' })
    await field(w).trigger('keydown', { key: 'Enter' })
    expect(w.emitted('pick-start')).toEqual([[{ kind: 'place', id: 'angel', label: 'Angel of the North', lat5: 5495000, lon5: -158000 }]])
  })

  it('CT-FROM-07 choosing My location and a found postcode each raise pick-start and close the panel [REQ-04][REQ-06]', async () => {
    const w = bar()
    await field(w).trigger('focus')
    await w.get('[data-testid=from-option-mine]').trigger('click')
    expect(w.emitted('pick-start')).toEqual([[{ kind: 'mine' }]])
    expect(field(w).attributes('aria-expanded')).toBe('false')
    const found = bar({ hits: [{ kind: 'postcode', label: 'PR3 2NX', detail: 'Wyre', lat: 53.9, lon: -2.7 }] })
    await field(found).setValue('pr3 2nx')
    expect(found.get('[data-testid=from-option-hit]').text()).toContain('Wyre')
    await found.get('[data-testid=from-option-hit]').trigger('click')
    expect(found.emitted('pick-start')).toEqual([[{ kind: 'hit', label: 'PR3 2NX', lat: 53.9, lon: -2.7 }]])
  })

  it('CT-FROM-12 choosing a start point puts the keyboard away: the field loses the focus, for a found town, a place, My location and a start taken by Enter [REQ-04]', async () => {
    const focused = (w: VueWrapper) => document.activeElement === field(w).element
    const found = bar({ local: [angel], hits: [{ kind: 'place', label: 'York', detail: 'City, York', lat: 53.96, lon: -1.08 }] })
    ;(field(found).element as HTMLInputElement).focus()
    await field(found).setValue('york')
    expect(focused(found)).toBe(true)
    await found.get('[data-testid=from-option-hit]').trigger('mousedown')
    await found.get('[data-testid=from-option-hit]').trigger('click')
    expect(focused(found)).toBe(false)

    for (const kind of ['mine', 'place'] as const) {
      const w = bar({ local: [angel] })
      ;(field(w).element as HTMLInputElement).focus()
      await field(w).setValue('angel')
      await w.get(`[data-testid=from-option-${kind}]`).trigger('click')
      expect(focused(w), kind).toBe(false)
    }

    // Enter: the page takes the first answer later, and the field lets go when the start point arrives.
    const enter = bar()
    ;(field(enter).element as HTMLInputElement).focus()
    await field(enter).setValue('york')
    await field(enter).trigger('keydown', { key: 'Enter' })
    expect(focused(enter)).toBe(true)
    await enter.setProps({ near: { name: 'York', waiting: false } })
    expect(focused(enter)).toBe(false)
  })

  it('CT-FROM-11 the places of the map and the found towns each have their own heading above them [REQ-04]', async () => {
    const w = bar({ local: [angel], hits: [{ kind: 'place', label: 'Angel', lat: 54, lon: -2 }] })
    await field(w).setValue('angel')
    expect(w.get('[data-testid=from-head-place]').text()).toBe(t('near.places_head'))
    expect(w.get('[data-testid=from-head-hit]').text()).toBe(t('near.results_head'))
    expect(w.findAll('[role=presentation].group-title')).toHaveLength(2)
    expect(w.findAll('[role=option]')).toHaveLength(3)
  })

  it('CT-FROM-08Escape and Back close the panel and the text stays [REQ-03]', async () => {
    const w = bar()
    const ui = useUiStore()
    await field(w).setValue('lanc')
    expect(ui.has('suggest', 'from')).toBe(true)
    await field(w).trigger('keydown', { key: 'Escape' })
    expect(field(w).attributes('aria-expanded')).toBe('false')
    expect((field(w).element as HTMLInputElement).value).toBe('lanc')
    expect(ui.has('suggest', 'from')).toBe(false)
    await field(w).setValue('lancs')
    ui.closeTop()
    await w.vm.$nextTick()
    expect(field(w).attributes('aria-expanded')).toBe('false')
    expect((field(w).element as HTMLInputElement).value).toBe('lancs')
    expect(ui.has(LAYER.MENU)).toBe(false)
  })

  it('CT-FROM-09 the status line says what the lookup is doing in words and the field clears with its button [REQ-04]', async () => {
    const looking = bar({ status: 'looking' })
    expect(looking.get('[data-testid=from-status]').text()).toBe(t('near.looking'))
    expect(bar({ status: 'none' }).get('[data-testid=from-status]').text()).toBe(t('near.none'))
    expect(bar({ status: 'failed' }).get('[data-testid=from-status]').text()).toBe(t('near.failed'))
    expect(bar().get('[data-testid=from-status]').attributes('aria-live')).toBe('polite')
    await field(looking).setValue('york')
    await looking.get('[data-testid=near-clear-field]').trigger('click')
    expect(looking.emitted('clear')).toHaveLength(1)
    expect((field(looking).element as HTMLInputElement).value).toBe('')
  })

  it('CT-FROM-10 once a start point is chosen the distance card shows under the field and passes its events up [REQ-04]', async () => {
    const w = bar({ near: { name: 'PR3 2NX', waiting: false } })
    expect(w.get('[data-testid=near-label]').text()).toBe('Within 10 miles of PR3 2NX')
    await w.get('[data-testid=near-further]').trigger('click')
    await w.get('[data-testid=near-clear]').trigger('click')
    expect(w.emitted('step')).toEqual([[6]])
    expect(w.emitted('commit')).toEqual([[6]])
    expect(w.emitted('clear')).toHaveLength(1)
  })

  it('CT-FROM-13 while a position is picked on the map the distance card is not drawn over it, the field stays, and the card is back when pick mode closes [REQ-08][REQ-23]', async () => {
    const w = bar({ near: { name: 'PR3 2NX', waiting: false } })
    const ui = useUiStore()
    expect(w.find('[data-testid=near-label]').exists()).toBe(true)
    ui.openLayer(LAYER.PICK)
    await w.vm.$nextTick()
    expect(w.find('[data-testid=near-label]').exists()).toBe(false)
    expect(w.find('[data-testid=near-clear]').exists()).toBe(false)
    expect(w.find('[data-testid=from-field]').exists()).toBe(true)
    ui.closeLayer(LAYER.PICK)
    await w.vm.$nextTick()
    expect(w.get('[data-testid=near-label]').text()).toBe('Within 10 miles of PR3 2NX')
    // nothing was said to the page meanwhile: the start point and its distance are as they were
    expect(w.emitted('clear')).toBeUndefined()
    expect(w.emitted('step')).toBeUndefined()
  })
})
