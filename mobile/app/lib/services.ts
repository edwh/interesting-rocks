// createServices: the one place the app's adapters are chosen and put together (architecture.md section 2, 5.1).
// There are no module-level singletons: the plugin calls this once and provides the result.
import { resolveConfig } from '@rocks/core/config'
import type { AddressOverrides, BuildDefaults, ResolvedConfig, RuntimeConfig } from '@rocks/core/config'
import type { DataInstaller, GeocoderPort, PointsStore, Services, StorageFactory } from '@rocks/core/ports'
import { createAdNetwork } from './adapters/adNetwork'
import { createAds } from './adapters/ads'
import { createAlerts } from './adapters/alerts'
import { createAppLife } from './adapters/appLife'
import { createBeacon } from './adapters/beacon'
import { createCapture, type MediaShape } from './adapters/capture'
import { createClock } from './adapters/clock'
import type { AdapterEnv } from './adapters/env'
import { createFiles } from './adapters/files'
import { createGeocoder } from './adapters/geocoder'
import { createHaptics } from './adapters/haptics'
import { createHeading } from './adapters/heading'
import { createHttp } from './adapters/http'
import { createLinks } from './adapters/links'
import { createLog } from './adapters/log'
import { createNetwork } from './adapters/network'
import { createPhotoFiles } from './adapters/photoFiles'
import { createPosition } from './adapters/position'
import { createPrefs } from './adapters/prefs'
import { createSecureStore } from './adapters/secure'
import { createShare } from './adapters/share'
import { createUpload } from './adapters/upload'
import { onScreenOnly } from './position/onScreen'
import type { IrTest } from './testhooks'

/** Where the person's developer-corner overrides live (architecture.md section 4). */
export const DEV_OVERRIDES_KEY = 'ir.dev.overrides.v1'

/** The pieces the storage task builds. Left out, using them says so loudly. The postcode lookup defaults to the real one. */
export interface ServiceParts {
  storage?: StorageFactory
  points?: PointsStore
  installer?: DataInstaller
  geocoder?: GeocoderPort | ((deps: Pick<Services, 'http' | 'clock'>) => GeocoderPort)
}

export interface ServiceEnv {
  /** Capacitor.isNativePlatform(): see adapters/env.ts. */
  native: boolean
  defaults: BuildDefaults
  /** The page's own URL fragment, taken before the router rewrites it (a place link on the website's form). */
  launchFragment?: string
}

export interface CreatedServices {
  services: Services
  /** Where each address came from, and which were refused, for the developer corner and the log. */
  resolved: ResolvedConfig
}

function unwired(what: string): never {
  throw new Error(`createServices: no ${what} was given`)
}
/** A stand-in that throws, with a clear name, if anything uses a part nobody wired. */
function missing<T extends object>(what: string): T {
  return new Proxy({} as T, { get: (_t, p) => (p === 'then' || typeof p === 'symbol' ? undefined : () => unwired(`${what} (${String(p)})`)) })
}

/**
 * Builds the services. Order: clock, prefs, config (hooks over developer overrides over build defaults), files,
 * log, then the rest; any adapter in `hooks.adapters` replaces the real one (merged over the result), and
 * `hooks.clock` replaces the clock for everything that is built from it.
 */
export async function createServices(env: ServiceEnv, hooks: IrTest | undefined, parts: ServiceParts = {}): Promise<CreatedServices> {
  const replaced = hooks?.adapters ?? {}
  const clock = hooks?.clock ?? replaced.clock ?? createClock()
  const prefs = replaced.prefs ?? createPrefs(env)
  const overrides = await prefs.get<AddressOverrides>(DEV_OVERRIDES_KEY, {})
  const resolved = resolveConfig(env.defaults, overrides, hooks?.config)
  const config: RuntimeConfig = resolved.config
  const adapterEnv: AdapterEnv = { native: env.native, config, clock }

  const files = replaced.files ?? createFiles(env)
  const ring = createLog({ clock, files, config })
  const log = replaced.log ?? ring
  for (const r of resolved.refused) log.warn('config', r.message, { key: r.key, source: r.source, reason: r.reason })

  const http = replaced.http ?? createHttp(adapterEnv)
  const geocoder =
    replaced.geocoder ??
    (typeof parts.geocoder === 'function' ? parts.geocoder({ http, clock }) : parts.geocoder) ??
    createGeocoder({ http })

  const appLife = replaced.appLife ?? createAppLife({ ...adapterEnv, launchFragment: env.launchFragment, launchUrl: hooks?.launchUrl })
  // The web side uses position only while the app is on screen; the alerts plugin alone uses it in the background
  // (alerts.md 4).
  const onScreen = onScreenOnly(
    { position: replaced.position ?? createPosition(env), heading: replaced.heading ?? createHeading(adapterEnv) },
    appLife,
  )

  const beacon = replaced.beacon ?? createBeacon({ config, clock, silent: hooks?.noBeacon })
  // Debug and e2e builds report the shape of each camera-plugin answer (beacon photo-media, for the emulator scenarios).
  const inspect = config.build === 'release' ? undefined : (shape: MediaShape): void => beacon.emit('photo-media', shape)

  const services: Services = {
    clock,
    prefs,
    secure: replaced.secure ?? createSecureStore(env, prefs),
    http,
    position: onScreen.position,
    heading: onScreen.heading,
    network: replaced.network ?? createNetwork(env),
    haptics: replaced.haptics ?? createHaptics(env),
    share: replaced.share ?? createShare(env),
    files,
    appLife,
    links: replaced.links ?? createLinks(env, log),
    alerts: replaced.alerts ?? createAlerts(),
    ads: replaced.ads ?? createAds({ http, prefs, clock, config, log }),
    adNetwork: replaced.adNetwork ?? createAdNetwork({ native: env.native, unit: env.defaults.adBannerUnit ?? '', unitIos: env.defaults.adBannerUnitIos ?? '' }),
    geocoder,
    upload: replaced.upload ?? createUpload(env),
    photoFiles: replaced.photoFiles ?? createPhotoFiles(env),
    capture: replaced.capture ?? createCapture(env, inspect),
    log,
    beacon,
    config,
    storage: replaced.storage ?? parts.storage ?? missing<StorageFactory>('storage factory'),
    points: replaced.points ?? parts.points ?? missing<PointsStore>('points store'),
    installer: replaced.installer ?? parts.installer ?? missing<DataInstaller>('data installer'),
  }
  return { services, resolved }
}

/** The log the services built, started: loads what earlier runs wrote and begins the periodic flush. */
export async function startLog(services: Services): Promise<void> {
  const log = services.log as { start?: () => Promise<void> }
  await log.start?.()
}
