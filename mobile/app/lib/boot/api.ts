// The handles the app gives the test seam after start-up (architecture.md section 3: IrTestApi). Plain functions over
// what the plugin already holds, so a browser test never needs Pinia's internals. The map and sync parts are added
// by their owners with `Object.assign(api, { map })`.
import type { Services } from '@rocks/core/ports'
import type { BackResult } from '../layers'
import type { BootStage, IrTestApi } from '../testhooks'

export interface TestApiDeps {
  services: Services
  stage(): BootStage
  ready(): Promise<void>
  ui: { layers: readonly { kind: string }[]; closeAll(): void }
  router: { push(path: string): Promise<unknown> | unknown; path(): string }
  pressBack(): Promise<BackResult>
  openLink(url: string): Promise<void>
  idle(): Promise<void>
}

export function buildTestApi(d: TestApiDeps): IrTestApi {
  return {
    ready: () => d.ready(),
    stage: () => d.stage(),
    services: d.services,
    router: {
      push: async (p) => void (await d.router.push(p)),
      path: () => d.router.path(),
    },
    layers: {
      stack: () => d.ui.layers.map((l) => l.kind),
      closeAll: () => d.ui.closeAll(),
    },
    pressBack: () => d.pressBack(),
    openLink: (u) => d.openLink(u),
    idle: () => d.idle(),
  }
}
