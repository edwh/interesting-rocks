import { inject } from 'vue'
import type { InjectionKey } from 'vue'
import type { Services } from '@rocks/core/ports'

/** The key the services plugin provides under; tests provide a fake set under the same key. */
export const SERVICES_KEY: InjectionKey<Services> = Symbol('rocks.services')

/**
 * The app's services (clock, prefs, http, position and the rest). Components and stores reach adapters only
 * through this; nothing imports an adapter directly (architecture.md R7). Works inside a component's setup and
 * inside a setup store, which Pinia runs in the app's context.
 */
export function useServices(): Services {
  const s = inject(SERVICES_KEY, null)
  if (s === null) throw new Error('useServices: no services provided. Is the services plugin installed?')
  return s
}
