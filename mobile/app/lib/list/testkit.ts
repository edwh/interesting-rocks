// Helpers for the tests of the browse screens: a services set made of the core's fakes, and a Pinia that runs
// its stores inside an app that provides them (so useServices() works inside a store).
import { createApp } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import type { Pinia } from 'pinia'
import { FakeClock, MemoryPrefs } from '@rocks/core/ports'
import type { Services } from '@rocks/core/ports'
import { SERVICES_KEY } from '~/composables/useServices'

export interface Kit {
  services: Services
  prefs: MemoryPrefs
  clock: FakeClock
  pinia: Pinia
}

/** Only the ports the browse screens use are real; the rest are absent and throw if reached. */
export function makeKit(extra: Partial<Services> = {}, prefs: MemoryPrefs = new MemoryPrefs()): Kit {
  const clock = new FakeClock({ nowMs: Date.UTC(2026, 11, 9, 12, 0, 0) })
  const services = { prefs, clock, ...extra } as unknown as Services
  const pinia = createPinia()
  const app = createApp({})
  app.provide(SERVICES_KEY, services)
  app.use(pinia)
  setActivePinia(pinia)
  return { services, prefs, clock, pinia }
}
