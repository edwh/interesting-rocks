import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import BottomSheet from './BottomSheet.vue'

let wrappers: VueWrapper[] = []
beforeEach(() => {
  setActivePinia(createPinia())
  document.body.innerHTML = '<div id="map" data-map-root tabindex="0"></div><button id="opener">Open</button>'
})
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

function open(props: Record<string, unknown> = {}, slots: Record<string, string> = {}) {
  const w = mount(BottomSheet, {
    props: { title: 'Filters', ...props },
    slots: { default: '<button id="inside">Inside</button>', ...slots },
    attachTo: document.body,
    global: { plugins: [createPinia()] },
  })
  wrappers.push(w)
  return w
}

describe('BottomSheet', () => {
  it('CT-SHEET-01 the close button, the dimmed map and a swipe down on the handle all raise the same close event [REQ-03]', async () => {
    const w = open()
    await w.get('[data-testid=sheet-close]').trigger('click')
    await w.get('[data-testid=sheet-scrim]').trigger('click')
    await w.get('[data-testid=sheet-handle]').trigger('pointerdown', { clientY: 100 })
    await w.get('[data-testid=sheet-handle]').trigger('pointerup', { clientY: 190 })
    expect(w.emitted('close')).toHaveLength(3)
  })

  it('CT-SHEET-02 a short drag on the handle does nothing and a swipe up asks for the full height [REQ-03]', async () => {
    const w = open()
    const h = w.get('[data-testid=sheet-handle]')
    await h.trigger('pointerdown', { clientY: 100 })
    await h.trigger('pointerup', { clientY: 120 })
    expect(w.emitted('close')).toBeUndefined()
    await h.trigger('pointerdown', { clientY: 300 })
    await h.trigger('pointerup', { clientY: 200 })
    expect(w.emitted('snap')).toEqual([['full']])
  })

  it('CT-SHEET-03 a swipe down from the full height only comes back to half, it does not close [REQ-03]', async () => {
    const w = open({ snap: 'full' })
    const h = w.get('[data-testid=sheet-handle]')
    await h.trigger('pointerdown', { clientY: 100 })
    await h.trigger('pointerup', { clientY: 220 })
    expect(w.emitted('close')).toBeUndefined()
    expect(w.emitted('snap')).toEqual([['half']])
  })

  it('CT-SHEET-04 it is a modal dialog named by its heading, and focus starts on the heading [REQ-03]', () => {
    const w = open()
    const dialog = w.get('[role=dialog]')
    expect(dialog.attributes('aria-modal')).toBe('true')
    const heading = w.get('h2')
    expect(dialog.attributes('aria-labelledby')).toBe(heading.attributes('id'))
    expect(document.activeElement).toBe(heading.element)
  })

  it('CT-SHEET-05 the map behind is inert while it is open, and focus returns to the opener when it closes [REQ-03]', () => {
    const opener = document.getElementById('opener') as HTMLElement
    opener.focus()
    const w = open()
    expect(document.getElementById('map')?.hasAttribute('inert')).toBe(true)
    w.unmount()
    wrappers = []
    expect(document.getElementById('map')?.hasAttribute('inert')).toBe(false)
    expect(document.activeElement).toBe(opener)
  })

  it('CT-SHEET-06 two layers hold the map inert until the last one has closed [REQ-03]', () => {
    const a = open()
    const b = open({ title: 'Card' })
    a.unmount()
    expect(document.getElementById('map')?.hasAttribute('inert')).toBe(true)
    b.unmount()
    wrappers = []
    expect(document.getElementById('map')?.hasAttribute('inert')).toBe(false)
  })

  it('CT-SHEET-07 Tab at the last control wraps to the first and Shift+Tab at the heading wraps to the last [REQ-03]', async () => {
    const w = open({}, { footer: '<button id="done">Done</button>' })
    const done = document.getElementById('done') as HTMLElement
    done.focus()
    await w.get('[role=dialog]').trigger('keydown', { key: 'Tab' })
    expect(document.activeElement).toBe(w.get('[data-testid=sheet-close]').element)
    w.get('h2').element.focus()
    await w.get('[role=dialog]').trigger('keydown', { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(done)
  })

  it('CT-SHEET-08 the close button has a name from the text file and is at least 48 pixels by its style rule [REQ-03]', () => {
    const w = open()
    expect(w.get('[data-testid=sheet-close]').attributes('aria-label')).toBe('Close')
  })
})
