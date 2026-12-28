// A complete set of services made of fakes, for component, store and boot tests (and for the browser tests through
// window.__IR_TEST__.adapters). Every fake is handed back typed, so a test can script it.
import { resolveConfig } from '@rocks/core/config'
import type { BuildDefaults, RuntimeConfig } from '@rocks/core/config'
import type { DataInstaller, PointsStore, Services, StorageFactory } from '@rocks/core/ports'
import { FakeAdNetwork } from './adNetwork/fake'
import { FakeAds } from './ads/fake'
import { FakeAlerts } from './alerts/fake'
import { FakeAppLife } from './appLife/fake'
import { FakeBeacon } from './beacon/fake'
import { FakeClock } from './clock/fake'
import { FakeFiles } from './files/fake'
import { FakeGeocoder } from './geocoder/fake'
import { FakeHaptics } from './haptics/fake'
import { FakeHeading } from './heading/fake'
import { FakeHttp } from './http/fake'
import { FakeLinks } from './links/fake'
import { FakeLog } from './log/fake'
import { FakeNetwork } from './network/fake'
import { FakeCapture } from './capture/fake'
import { MemoryPhotoFiles } from './photoFiles/fake'
import { FakePosition } from './position/fake'
import { FakePrefs } from './prefs/fake'
import { FakeSecureStore } from './secure/fake'
import { FakeShare } from './share/fake'
import { FakeUpload } from './upload/fake'

export interface Fakes {
  clock: FakeClock
  prefs: FakePrefs
  secure: FakeSecureStore
  http: FakeHttp
  position: FakePosition
  heading: FakeHeading
  network: FakeNetwork
  haptics: FakeHaptics
  share: FakeShare
  files: FakeFiles
  appLife: FakeAppLife
  links: FakeLinks
  alerts: FakeAlerts
  ads: FakeAds
  /** Absent ('browser') unless a test makes a network of its own: the slot then behaves exactly as before the network. */
  adNetwork: FakeAdNetwork
  geocoder: FakeGeocoder
  upload: FakeUpload
  photoFiles: MemoryPhotoFiles
  capture: FakeCapture
  log: FakeLog
  beacon: FakeBeacon
}

export interface FakeServices {
  services: Services
  fakes: Fakes
}

/** A debug-build configuration with no server, for tests; fields can be overridden. */
export function testConfig(over: Partial<RuntimeConfig> = {}): RuntimeConfig {
  const defaults: BuildDefaults = {
    // old enough for nothing and new enough for the fixtures, whose made-up Society record needs 0.11.0
    version: '0.11.0',
    versionCode: 110000,
    build: 'debug',
    gitDescribe: 'test',
    appId: 'io.github.edwh.interestingrocks',
    scheme: 'interestingrocks',
  }
  return { ...resolveConfig(defaults).config, ...over }
}

/** Storage parts nobody wired: loud if used. Tests that need storage pass their own through `over`. */
function unwired<T extends object>(what: string): T {
  return new Proxy({} as T, {
    get: (_t, p) => (p === 'then' || typeof p === 'symbol' ? undefined : () => { throw new Error(`fakeServices: no ${what} was given (${String(p)})`) }),
  })
}

/**
 * Every port a fake, the clock stopped at epoch 0, the network online on wifi, location granted, no server set up.
 * `over` replaces any of the services (the storage ones, which belong to the storage task, are loud stubs here).
 */
export function fakeServices(over: Partial<Services> = {}, config: Partial<RuntimeConfig> = {}): FakeServices {
  const clock = new FakeClock()
  const fakes: Fakes = {
    clock,
    prefs: new FakePrefs(),
    secure: new FakeSecureStore(),
    http: new FakeHttp(clock),
    position: new FakePosition(),
    heading: new FakeHeading(),
    network: new FakeNetwork(),
    haptics: new FakeHaptics(),
    share: new FakeShare(),
    files: new FakeFiles(),
    appLife: new FakeAppLife(),
    links: new FakeLinks(),
    alerts: new FakeAlerts(),
    ads: new FakeAds(() => clock.now()),
    adNetwork: new FakeAdNetwork('browser'),
    geocoder: new FakeGeocoder(),
    upload: new FakeUpload(),
    photoFiles: new MemoryPhotoFiles(),
    capture: new FakeCapture(),
    log: new FakeLog(),
    beacon: new FakeBeacon(),
  }
  const services: Services = {
    ...fakes,
    alerts: fakes.alerts,
    config: testConfig(config),
    storage: unwired<StorageFactory>('storage factory'),
    points: unwired<PointsStore>('points store'),
    installer: unwired<DataInstaller>('data installer'),
    ...over,
  }
  return { services, fakes }
}
