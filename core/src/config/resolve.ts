import type { AddressKey, AddressOverrides, BuildKind, ConfigSource, RuntimeConfig } from './types'
import { checkAddress } from './urls'
import type { AddressRefusal } from './urls'

/** None: the map is in the app (decision I-99). An address here, or in IR_TILE_URL, puts online tiles over it again. */
export const DEFAULT_TILE_URL = ''
/** The project's website; its map is at /map/ (links/parse.ts). The photo address is a separate setting. */
export const DEFAULT_WEBSITE_URL = 'https://interesting-rocks.org/'

/** What the build wrote in. An address left out is "not set"; '' is "none". */
export interface BuildDefaults {
  version: string
  versionCode: number
  build: BuildKind
  gitDescribe: string
  appId: string
  scheme: string
  websiteUrl?: string
  serverUrl?: string
  dataUrl?: string
  tileUrl?: string
  /** The AdMob banner unit this build asks for, '' or absent for none (decision I-38). Not an address, not overridable. */
  adBannerUnit?: string
  /** The same for the iPhone and iPad app (an iPhone build made with adverts), '' or absent for none. */
  adBannerUnitIos?: string
}

export interface RefusedAddress {
  message: 'config: address refused'
  key: AddressKey
  source: ConfigSource
  reason: AddressRefusal
}

export interface ResolvedConfig {
  config: RuntimeConfig
  /** Where each address came from; an address taken from a default (data from server, tiles) says 'build'. */
  sources: Record<AddressKey, ConfigSource>
  /** One entry per refused address, highest source first. The caller logs each with the message. */
  refused: RefusedAddress[]
}

const KEYS: readonly AddressKey[] = ['serverUrl', 'dataUrl', 'tileUrl']

/**
 * Resolves the settings once at start-up. Precedence, highest first: test hooks, developer-corner overrides,
 * build defaults. Hooks are honoured only when the build is not release. An address that breaks the URL
 * rules is recorded in `refused` and the next lower source is used.
 */
export function resolveConfig(
  defaults: BuildDefaults,
  overrides?: AddressOverrides,
  hooks?: Partial<RuntimeConfig>,
): ResolvedConfig {
  const useHooks = defaults.build !== 'release' && hooks !== undefined
  const h: Partial<RuntimeConfig> = useHooks ? hooks : {}
  const build: BuildKind = h.build ?? defaults.build
  const refused: RefusedAddress[] = []
  const sources = { serverUrl: 'build', dataUrl: 'build', tileUrl: 'build' } as Record<AddressKey, ConfigSource>
  const picked: Partial<Record<AddressKey, string>> = {}

  for (const key of KEYS) {
    const candidates: [ConfigSource, string | undefined][] = [
      ['hooks', h[key]],
      ['override', overrides?.[key]],
      ['build', defaults[key]],
    ]
    for (const [source, raw] of candidates) {
      if (raw === undefined) continue
      const r = checkAddress(key, raw, build)
      if (r.ok) {
        picked[key] = r.url
        sources[key] = source
        break
      }
      refused.push({ message: 'config: address refused', key, source, reason: r.reason })
    }
  }

  const serverUrl = picked.serverUrl ?? ''
  const dataUrl = picked.dataUrl ?? (serverUrl === '' ? '' : `${serverUrl}data/`)
  const tileUrl = picked.tileUrl ?? DEFAULT_TILE_URL
  const version = h.version ?? defaults.version
  const websiteUrl = h.websiteUrl ?? defaults.websiteUrl ?? DEFAULT_WEBSITE_URL

  const config: RuntimeConfig = {
    version,
    versionCode: h.versionCode ?? defaults.versionCode,
    build,
    gitDescribe: h.gitDescribe ?? defaults.gitDescribe,
    appId: h.appId ?? defaults.appId,
    scheme: h.scheme ?? defaults.scheme,
    serverUrl,
    dataUrl,
    tileUrl,
    websiteUrl,
    userAgentToken: h.userAgentToken ?? `InterestingRocks/${version} (+${websiteUrl})`,
  }
  return { config, sources, refused }
}
