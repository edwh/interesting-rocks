// What the build wrote in (architecture.md section 4). nuxt.config.ts defines these constants from the VERSION file,
// app-identity.json and the IR_* environment variables; vitest.config.ts gives them fixed test values.
import type { BuildDefaults } from '@rocks/core/config'
import type { BuildKind } from '@rocks/core/config'

declare const __APP_VERSION__: string
declare const __IR_BUILD__: string
declare const __IR_VERSION_CODE__: number
declare const __IR_GIT_DESCRIBE__: string
declare const __IR_APP_ID__: string
declare const __IR_SCHEME__: string
declare const __IR_WEBSITE_URL__: string
declare const __IR_SERVER_URL__: string
declare const __IR_DATA_URL__: string
declare const __IR_TILE_URL__: string
declare const __IR_AD_BANNER_UNIT__: string
declare const __IR_AD_BANNER_UNIT_IOS__: string

const KINDS: readonly string[] = ['release', 'debug', 'e2e']

/** An address the build left empty is "not given" (the next default applies), not "none". */
const given = (s: string): string | undefined => (s === '' ? undefined : s)

export function buildDefaults(): BuildDefaults {
  const build: BuildKind = KINDS.includes(__IR_BUILD__) ? (__IR_BUILD__ as BuildKind) : 'debug'
  return {
    version: __APP_VERSION__,
    versionCode: __IR_VERSION_CODE__,
    build,
    gitDescribe: __IR_GIT_DESCRIBE__,
    appId: typeof __IR_APP_ID__ === 'string' ? __IR_APP_ID__ : 'io.github.edwh.interestingrocks',
    scheme: typeof __IR_SCHEME__ === 'string' ? __IR_SCHEME__ : 'interestingrocks',
    websiteUrl: typeof __IR_WEBSITE_URL__ === 'string' ? given(__IR_WEBSITE_URL__) : undefined,
    serverUrl: given(__IR_SERVER_URL__),
    dataUrl: given(__IR_DATA_URL__),
    tileUrl: given(__IR_TILE_URL__),
    adBannerUnit: typeof __IR_AD_BANNER_UNIT__ === 'string' ? __IR_AD_BANNER_UNIT__ : '',
    adBannerUnitIos: typeof __IR_AD_BANNER_UNIT_IOS__ === 'string' ? __IR_AD_BANNER_UNIT_IOS__ : '',
  }
}
