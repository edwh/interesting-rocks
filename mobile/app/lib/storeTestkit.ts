// Helpers for tests of stores and components that need the services and Pinia (no test code in the app itself).
import { createApp } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import type { Pinia } from 'pinia'
import type { Services } from '@rocks/core/ports'
import { SERVICES_KEY } from '~/composables/useServices'
import { fakeServices } from './adapters/fakes'
import type { Fakes } from './adapters/fakes'

export interface TestApp {
  pinia: Pinia
  services: Services
  fakes: Fakes
}

/**
 * An app with Pinia and a set of fake services provided, and Pinia made active, so `useXStore()` works in a test
 * and the store's setup finds `useServices()`. Pass `over` to replace services.
 */
export function makeTestApp(over: Partial<Services> = {}): TestApp {
  const { services, fakes } = fakeServices(over)
  const app = createApp({ render: () => null })
  const pinia = createPinia()
  app.use(pinia)
  app.provide(SERVICES_KEY, services)
  setActivePinia(pinia)
  return { pinia, services, fakes }
}
