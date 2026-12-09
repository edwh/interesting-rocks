import { describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import type { DataInstaller } from '@rocks/core/ports'
import { SERVICES_KEY } from '~/composables/useServices'
import { SETTINGS_KEY } from '~/lib/settings'
import { makeTestApp } from '~/lib/storeTestkit'
import { useSettingsStore } from '~/stores/settings'
import DataPage from './DataPage.vue'

function fakeInstaller(fetchManifest: (url: string) => Promise<{ status: number; text: string }>): DataInstaller {
  return {
    kind: 'web',
    network: async () => ({ connected: true, metered: false }),
    readActive: async () => ({
      format: 1,
      current: {
        dataVersion: '2026-12-06.abc', dataDate: '2026-12-06', revision: 1, contentHash: '', schemaVersion: 1, pointsFormat: 1,
        foldVersion: 1, dbName: '', pointsFile: '', photoBase: '', places: 2345, installedAt: 0, source: 'asset',
      },
      previous: null,
      healthyStarts: 1,
    }),
    fetchManifest,
  } as unknown as DataInstaller
}

async function page(dataUrl: string, fetchManifest = async (_url: string) => ({ status: 500, text: '' })) {
  const app = makeTestApp({ installer: fakeInstaller(fetchManifest) })
  app.services.config = { ...app.services.config, dataUrl }
  const w = mount(DataPage, { global: { plugins: [app.pinia], provide: { [SERVICES_KEY as symbol]: app.services } } })
  await flushPromises()
  return { w, ...app }
}

describe('DataPage', () => {
  it('CT-DATA-04 shows the places on the phone from the active version [REQ-05]', async () => {
    const { w } = await page('')
    expect(w.get('[data-testid=data-status]').text()).toContain(t('data.count', { n: '2,345' }))
    expect(w.get('[data-testid=data-status]').text()).toContain(t('data.version', { date: '6 December 2026' }))
  })

  it('CT-DATA-07 the update choice is kept in the settings [REQ-05]', async () => {
    const { w, fakes } = await page('')
    await w.findAll('[data-testid=data-mode] input')[1]?.setValue(true)
    await useSettingsStore().settled()
    expect(await fakes.prefs.get<Record<string, unknown>>(SETTINGS_KEY, {})).toMatchObject({ dataMode: 'ask' })
  })

  it('CT-DATA-05 Check for updates with no address says there is nowhere to check; with one it asks and answers [REQ-05]', async () => {
    const none = await page('')
    await none.w.get('[data-testid=data-check]').trigger('click')
    await flushPromises()
    expect(none.w.get('[role=status]').text()).toBe(t('data.no_source'))
    const asked: string[] = []
    const failing = await page('https://rocks.example.org/data/', async (url) => {
      asked.push(url)
      return { status: 404, text: '' }
    })
    await failing.w.get('[data-testid=data-check]').trigger('click')
    await flushPromises()
    expect(asked).toEqual(['https://rocks.example.org/data/manifest.json'])
    expect(failing.w.get('[role=status]').text()).toBe(t('data.failed_check'))
  })
})
