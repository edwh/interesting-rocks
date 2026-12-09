// Builds the services once and provides them (architecture.md 5.1). Runs before anything else of ours. Everything the
// start-up sequence needs from the platform is made here; the sequence itself is plugins/boot.client.ts.
import { SERVICES_KEY } from '~/composables/useServices'
import { isNativePlatform } from '~/lib/adapters/env'
import { buildDefaults } from '~/lib/build'
import { loadStorageParts } from '~/lib/boot/storageParts'
import { createServices, startLog } from '~/lib/services'
import { initHooks } from '~/lib/testhooks'

export default defineNuxtPlugin({
  name: 'services',
  enforce: 'pre',
  async setup(nuxtApp) {
    const native = isNativePlatform()
    const defaults = buildDefaults()
    // The one place the seam is read; ignored (and removed) in a release build.
    const hooks = initHooks(defaults.build)
    // A website-form place link (#wells-01) was set aside by the loading template before the router could see it.
    const launchFragment = (window as unknown as { __irLaunchFragment?: string }).__irLaunchFragment
    const parts = await loadStorageParts({ native })
    const { services, resolved } = await createServices({ native, defaults, launchFragment }, hooks, parts)
    await startLog(services)
    services.log.info('boot', 'services ready', { build: services.config.build, native, version: services.config.version })
    for (const key of ['serverUrl', 'dataUrl', 'tileUrl'] as const) {
      services.log.debug('boot', 'address', { key, source: resolved.sources[key] })
    }
    nuxtApp.vueApp.provide(SERVICES_KEY, services)
    return { provide: { services } }
  },
})
