import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import ConfirmDialog from './ConfirmDialog.vue'

let wrappers: VueWrapper[] = []
beforeEach(() => {
  document.body.innerHTML = '<button id="opener">Open</button>'
})
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

function open(props: Record<string, unknown> = {}) {
  const w = mount(ConfirmDialog, {
    props: { title: 'Delete it?', body: 'This cannot be undone.', confirmLabel: 'Delete', cancelLabel: 'Cancel', ...props },
    attachTo: document.body,
  })
  wrappers.push(w)
  return w
}

describe('ConfirmDialog', () => {
  it('CT-DIALOG-01 focus starts on the title and returns to what opened it [REQ-03]', () => {
    const opener = document.getElementById('opener') as HTMLElement
    opener.focus()
    const w = open()
    expect(document.activeElement).toBe(w.get('h2').element)
    w.unmount()
    wrappers = []
    expect(document.activeElement).toBe(opener)
  })

  it('CT-DIALOG-02 Escape and a tap outside cancel, the buttons confirm and answer third [REQ-03]', async () => {
    const w = open({ thirdLabel: 'Throw away' })
    await w.get('[role=alertdialog]').trigger('keydown', { key: 'Escape' })
    await w.get('.dialog-scrim').trigger('click')
    await w.get('[data-testid=dialog-confirm]').trigger('click')
    await w.get('[data-testid=dialog-third]').trigger('click')
    await w.get('[data-testid=dialog-cancel]').trigger('click')
    expect(w.emitted('cancel')).toHaveLength(3)
    expect(w.emitted('confirm')).toHaveLength(1)
    expect(w.emitted('third')).toHaveLength(1)
  })

  it('CT-DIALOG-03 the safe choice comes first and the destructive one is drawn as danger [REQ-03]', () => {
    const w = open({ destructive: true })
    const buttons = w.findAll('button')
    expect(buttons[0]?.attributes('data-testid')).toBe('dialog-cancel')
    expect(buttons[buttons.length - 1]?.classes()).toContain('btn-danger')
  })

  it('CT-DIALOG-03b three choices stand one above the other: the main one first, Cancel last, in the same order for focus [REQ-03]', () => {
    const w = open({ thirdLabel: 'Which way?', confirmLabel: 'Open maps app' })
    expect(w.get('.dialog-actions').classes()).toContain('stacked')
    expect(w.findAll('.dialog-actions button').map((b) => b.attributes('data-testid'))).toEqual(['dialog-confirm', 'dialog-third', 'dialog-cancel'])
    expect(open().get('.dialog-actions').classes()).not.toContain('stacked')
  })

  it('CT-DIALOG-04 it is a modal alert dialog named by its title [REQ-03]', () => {
    const w = open()
    const d = w.get('[role=alertdialog]')
    expect(d.attributes('aria-modal')).toBe('true')
    expect(d.attributes('aria-labelledby')).toBe(w.get('h2').attributes('id'))
  })
})
