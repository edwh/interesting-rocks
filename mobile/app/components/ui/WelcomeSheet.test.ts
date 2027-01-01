import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ROUTE } from '@rocks/core/nav'
import { makeTestApp } from '~/lib/storeTestkit'
import type { TestApp } from '~/lib/storeTestkit'
import { SERVICES_KEY } from '~/composables/useServices'
import { SETTINGS_KEY } from '~/lib/settings'
import { useSettingsStore } from '~/stores/settings'
import WelcomeSheet from './WelcomeSheet.vue'

let app: TestApp
let wrappers: VueWrapper[] = []
beforeEach(() => {
  app = makeTestApp()
})
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

async function show() {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { render: () => null } }] })
  await router.push('/')
  const w = mount(WelcomeSheet, { attachTo: document.body, global: { plugins: [app.pinia, router], provide: { [SERVICES_KEY as symbol]: app.services } } })
  wrappers.push(w)
  return { w, router }
}

describe('WelcomeSheet', () => {
  it('CT-WELCOME-01 it says what the app is, offline, private and account free, in the catalogue words, and asks for nothing [REQ-03]', async () => {
    const { w } = await show()
    const text = w.text()
    for (const s of [
      'Interesting Rocks',
      'Land art, sculpture and odd corners of Britain.',
      'The map is fully offline: it and the places are stored on this phone, so they work without a signal.',
      'We only send your location with a report you write, to help pin down where things are, and you can leave it out.',
      "You don't need an account for the map, search, filters or nearby alerts.",
      'See the map',
      'How your information is used',
    ]) {
      expect(text, s).toContain(s)
    }
    expect(app.fakes.position.requested).toBe(0)
  })

  it('CT-WELCOME-05 it says that marking places and sending reports need a free account, never that a list needs none [REQ-03][REQ-09]', async () => {
    const { w } = await show()
    const text = w.text()
    expect(text).toContain('To mark places or send reports, sign in with a free account.')
    expect(text).not.toContain('keep a list')
  })

  it('CT-WELCOME-02 See the map closes it and remembers that it was seen, so it does not come back [REQ-03]', async () => {
    const { w } = await show()
    await w.get('[data-testid=welcome-go]').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
    await useSettingsStore().settled()
    expect(await app.services.prefs.get(SETTINGS_KEY, null)).toMatchObject({ welcomeSeen: true })
  })

  it('CT-WELCOME-03 the close button and the dimmed map count as seeing it too [REQ-03]', async () => {
    const { w } = await show()
    await w.get('[data-testid=sheet-scrim]').trigger('click')
    expect(useSettingsStore().welcomeSeen).toBe(true)
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('CT-WELCOME-06 Back, which takes the sheet off the layer stack without its own close, counts as seeing it too, so the offer of alerts can follow and the sheet does not come back [REQ-03][REQ-12]', async () => {
    const { w } = await show()
    w.unmount()
    wrappers = wrappers.filter((x) => x !== w)
    expect(useSettingsStore().welcomeSeen).toBe(true)
    await useSettingsStore().settled()
    expect(await app.services.prefs.get(SETTINGS_KEY, null)).toMatchObject({ welcomeSeen: true })
  })

  it('CT-WELCOME-04 the privacy link closes it and opens the privacy notice [REQ-14]', async () => {
    const { w, router } = await show()
    await w.get('[data-testid=welcome-privacy]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(ROUTE.SETTINGS_PRIVACY)
    expect(w.emitted('close')).toHaveLength(1)
  })
})
