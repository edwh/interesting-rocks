import { describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import { SERVICES_KEY } from '~/composables/useServices'
import { makeTestApp } from '~/lib/storeTestkit'
import { DEV_OVERRIDES_KEY } from './devCorner'
import DeveloperPage from './DeveloperPage.vue'

async function page(config: Record<string, unknown> = {}) {
  const app = makeTestApp()
  app.services.config = { ...app.services.config, ...config }
  const w = mount(DeveloperPage, {
    props: { dataVersion: '2026-12-06.abc', dataStatus: null, busy: false },
    global: { plugins: [app.pinia], provide: { [SERVICES_KEY as symbol]: app.services } },
  })
  await flushPromises()
  return { w, ...app }
}

describe('DeveloperPage', () => {
  it('CT-DEV-01 the log viewer shows the entries, and Copy diagnostics hands them over through exportFile [REQ-17][REQ-14]', async () => {
    const { w, fakes } = await page()
    fakes.log.info('boot', 'started')
    fakes.log.error('data', 'no manifest for someone@example.org')
    await w.get('[data-testid=dev-copy]').trigger('click')
    await flushPromises()
    expect(fakes.files.exported).toHaveLength(1)
    const sent = fakes.files.exported[0]
    expect(sent?.mime).toBe('text/plain')
    expect(sent?.text).toContain('2026-12-06.abc')
    expect(sent?.text).toContain('data no manifest for [email]')
    expect(sent?.text).not.toContain('someone@example.org')
    expect(w.get('[role=status]').text()).toBe(t('dev.copied'))
    expect(w.findAll('[data-testid=dev-log] li').length).toBeGreaterThanOrEqual(2)
  })

  it('CT-DEV-06 a saved address is kept for the next start; the build default never replaces it [REQ-17]', async () => {
    const { w, fakes } = await page({ build: 'release' })
    await w.get('[data-testid=dev-server] input').setValue('https://mine.example.org')
    await w.get('[data-testid=dev-server]').trigger('submit')
    await flushPromises()
    expect(await fakes.prefs.get(DEV_OVERRIDES_KEY, {})).toEqual({ serverUrl: 'https://mine.example.org/' })
  })

  it('CT-DEV-07 Test the connection reports the server version, or the address it could not reach [REQ-17]', async () => {
    const { w, fakes } = await page({ serverUrl: 'https://rocks.example.org/' })
    fakes.http.on('GET', 'https://rocks.example.org/v1/health', () => ({ status: 200, headers: {}, text: JSON.stringify({ ok: true, version: '1.0.0' }) }))
    await w.get('[data-testid=dev-test]').trigger('click')
    await flushPromises()
    expect(w.get('[role=status]').text()).toBe(t('dev.test_ok', { v: '1.0.0' }))
    const none = await page({ serverUrl: 'https://down.example.org/' })
    none.fakes.http.on('GET', /down/, () => ({ status: 503, headers: {}, text: '{"ok":false}' }))
    await none.w.get('[data-testid=dev-test]').trigger('click')
    await flushPromises()
    expect(none.w.get('[role=status]').text()).toBe(t('dev.test_fail', { url: 'https://down.example.org/' }))
  })

  it('CT-DEV-08 Check for updates and Put the bundled places back are raised for the page [REQ-05][REQ-17]', async () => {
    const { w } = await page()
    await w.get('[data-testid=dev-check]').trigger('click')
    await w.get('[data-testid=dev-reset]').trigger('click')
    expect(w.emitted('check-data')).toHaveLength(1)
    expect(w.emitted('reset-places')).toHaveLength(1)
  })
})
