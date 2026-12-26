import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { FakeClock } from '@rocks/core/ports'
import type { Services } from '@rocks/core/ports'
import { SERVICES_KEY } from '~/composables/useServices'
import { resetHooks } from '~/lib/testhooks'
import { useUiStore } from '~/stores/ui'
import AppToasts from './AppToasts.vue'

let wrappers: VueWrapper[] = []
let clock: FakeClock

beforeEach(() => {
  resetHooks()
  clock = new FakeClock()
  setActivePinia(createPinia())
})
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

function mountToasts() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const w = mount(AppToasts, {
    global: { plugins: [pinia], provide: { [SERVICES_KEY as symbol]: { clock } as unknown as Services } },
  })
  wrappers.push(w)
  return { w, ui: useUiStore() }
}

describe('AppToasts', () => {
  it('CT-TOAST-01 one snackbar at a time: the second waits until the first has gone after 5 seconds [REQ-03]', async () => {
    const { w, ui } = mountToasts()
    ui.toast('First')
    ui.toast('Second')
    await nextTick()
    expect(w.get('[data-testid=snackbar]').text()).toBe('First')
    clock.advance(4999)
    await nextTick()
    expect(w.get('[data-testid=snackbar]').text()).toBe('First')
    clock.advance(1)
    await nextTick()
    expect(w.get('[data-testid=snackbar]').text()).toBe('Second')
  })

  it('CT-TOAST-02 a snackbar with an action lasts 12 seconds, and the action runs and dismisses it [REQ-03]', async () => {
    const { w, ui } = mountToasts()
    let undone = 0
    ui.toast('Removed', { label: 'Undo', run: () => undone++ })
    await nextTick()
    clock.advance(11999)
    await nextTick()
    expect(w.find('[data-testid=snackbar]').exists()).toBe(true)
    await w.get('[data-testid=snackbar-action]').trigger('click')
    expect(undone).toBe(1)
    expect(w.find('[data-testid=snackbar]').exists()).toBe(false)
  })

  it('CT-TOAST-03 it is announced politely as a status region [REQ-03]', () => {
    const { w } = mountToasts()
    expect(w.get('[role=status]').attributes('aria-live')).toBe('polite')
  })

  it('CT-TOAST-04 a sideways swipe dismisses it early [REQ-03]', async () => {
    const { w, ui } = mountToasts()
    ui.toast('Gone soon')
    await nextTick()
    const el = w.get('[data-testid=snackbar]')
    await el.trigger('pointerdown', { clientX: 200 })
    await el.trigger('pointerup', { clientX: 60 })
    expect(w.find('[data-testid=snackbar]').exists()).toBe(false)
  })

  it('CT-TOAST-06 a snackbar stays as long as its words need: 5 seconds up to ten words, then longer, and never less than 12 with an action [REQ-03]', async () => {
    const { w, ui } = mountToasts()
    const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ')
    const lasts = async (text: string, action?: { label: string; run: () => void }) => {
      ui.toast(text, action)
      await nextTick()
      let ms = 0
      while (w.find('[data-testid=snackbar]').exists() && ms < 60_000) {
        clock.advance(50)
        ms += 50
        await nextTick()
      }
      return ms
    }
    expect(await lasts(words(1))).toBe(5000)
    expect(await lasts(words(10))).toBe(5000)
    expect(await lasts(words(18))).toBe(7800)
    expect(await lasts(words(24))).toBe(9900)
    expect(await lasts(words(18), { label: 'Undo', run: () => undefined })).toBe(12000)
  })

  it('CT-TOAST-05 the room at the bottom is published as --bottom-clear for the snackbar and sheets [REQ-03]', async () => {
    const { ui } = mountToasts()
    ui.setBottomClear(88)
    await nextTick()
    expect(document.documentElement.style.getPropertyValue('--bottom-clear')).toBe('88px')
  })
})
