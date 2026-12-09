// Helpers for the tests of the browse screens: a services set made of the core's fakes, a Pinia that runs its stores
// inside an app that provides them (so useServices() works inside a store), and a mount that gives components the
// same. Only tests import this file.
import { createApp } from 'vue'
import { mount } from '@vue/test-utils'
import type { Component } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import type { Pinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { Router } from 'vue-router'
import { FakeClock, MemoryPrefs } from '@rocks/core/ports'
import type { AppLog, Services } from '@rocks/core/ports'
import { SERVICES_KEY } from '~/composables/useServices'

const quietLog: AppLog = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  entries: () => [],
  flush: async () => {},
} as unknown as AppLog

export interface Kit {
  services: Services
  prefs: MemoryPrefs
  clock: FakeClock
  pinia: Pinia
}

/** Only the ports the browse screens use are real; the rest are absent and throw if reached. */
export function makeKit(extra: Partial<Services> = {}, prefs: MemoryPrefs = new MemoryPrefs()): Kit {
  const clock = new FakeClock({ nowMs: Date.UTC(2026, 11, 9, 12, 0, 0) })
  const services = { prefs, clock, log: quietLog, ...extra } as unknown as Services
  const pinia = createPinia()
  const app = createApp({})
  app.provide(SERVICES_KEY, services)
  app.use(pinia)
  setActivePinia(pinia)
  return { services, prefs, clock, pinia }
}

/** A router that knows only these paths (each draws nothing), for components that push routes. */
export function routerWith(paths: string[]): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: { template: '<div />' } }, ...paths.map((path) => ({ path, component: { template: '<div />' } }))],
  })
}

/** Mounts a component with the kit's Pinia and services, and a router when one is given. */
export function mountWith(kit: Kit, component: Component, o: { props?: Record<string, unknown>; router?: Router; attach?: boolean } = {}) {
  return mount(component, {
    props: o.props,
    attachTo: o.attach ? document.body : undefined,
    global: {
      plugins: o.router ? [kit.pinia, o.router] : [kit.pinia],
      provide: { [SERVICES_KEY as symbol]: kit.services },
    },
  })
}
