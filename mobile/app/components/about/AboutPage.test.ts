import { describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import { SERVICES_KEY } from '~/composables/useServices'
import { makeTestApp } from '~/lib/storeTestkit'
import { useUiStore } from '~/stores/ui'
import { DEV_ON_KEY } from '~/components/settings/devCorner'
import AboutPage from './AboutPage.vue'

async function page(build: 'release' | 'debug') {
  const app = makeTestApp()
  app.services.config = { ...app.services.config, build, version: '1.2.3' }
  const w = mount(AboutPage, {
    props: { dataDate: '2026-12-06' },
    global: { plugins: [app.pinia], provide: { [SERVICES_KEY as symbol]: app.services } },
  })
  await flushPromises()
  return { w, ...app }
}

describe('AboutPage', () => {
  it('CT-ABOUT-03 in a release build seven taps turn the corner on, remember it and say so [REQ-17]', async () => {
    const { w, fakes } = await page('release')
    expect(w.get('[data-testid=about-version]').text()).toBe(t('about.version', { v: '1.2.3' }))
    expect(w.find('[data-testid=about-dev]').exists()).toBe(false)
    for (let i = 0; i < 7; i++) {
      await w.get('[data-testid=about-version]').trigger('click')
      fakes.clock.advance(500)
    }
    await flushPromises()
    expect(await fakes.prefs.get(DEV_ON_KEY, false)).toBe(true)
    expect(useUiStore().toasts.map((x) => x.text)).toEqual([t('about.dev_on')])
    expect(w.find('[data-testid=about-dev]').exists()).toBe(true)
  })

  it('CT-ABOUT-04 a debug build shows the developer corner row from the start; Source code opens the website [REQ-17][REQ-13]', async () => {
    const { w, fakes, services } = await page('debug')
    expect(w.find('[data-testid=about-dev]').exists()).toBe(true)
    await w.get('[data-testid=about-source]').trigger('click')
    await flushPromises()
    expect(fakes.links.opened).toEqual([services.config.websiteUrl])
    await w.get('[data-testid=about-credits]').trigger('click')
    expect(w.emitted('open')).toEqual([['credits']])
  })
})
