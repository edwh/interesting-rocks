import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import Page from '../app/pages/index.vue'

describe('index page', () => {
  it('shows the name, the version and a distance from @rocks/core', () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const w = mount(Page, { global: { plugins: [pinia] } })
    expect(w.get('[data-testid=app-name]').text()).toBe('Interesting Rocks')
    expect(w.get('[data-testid=app-version]').text()).toBe(`Version ${__APP_VERSION__}`)
    expect(w.get('[data-testid=distance]').text()).toMatch(/London to Cerne Abbas: \d+(\.\d)? mi at \d+ degrees/)
  })
})
