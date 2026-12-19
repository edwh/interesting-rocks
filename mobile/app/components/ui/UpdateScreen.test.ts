import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import UpdateScreen from './UpdateScreen.vue'

describe('UpdateScreen', () => {
  it('CT-UPDATE-01 the screen says plainly that this version must be updated and nothing is lost, as a modal alert with Update focused [REQ-26]', async () => {
    const w = mount(UpdateScreen, { attachTo: document.body })
    const s = w.get('[data-testid=update-screen]')
    expect(s.attributes('role')).toBe('alertdialog')
    expect(s.attributes('aria-modal')).toBe('true')
    expect(s.get('h1').text()).toBe('Update Interesting Rocks')
    expect(s.text()).toContain('This version of the app no longer works with our server. Update it to carry on. Everything saved on your phone is kept.')
    expect(document.activeElement).toBe(w.get('[data-testid=update-button]').element)
    await w.get('[data-testid=update-button]').trigger('click')
    expect(w.emitted('update')).toHaveLength(1)
    w.unmount()
  })
})
