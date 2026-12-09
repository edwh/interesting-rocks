// What every build tool reads: nuxt.config.ts, capacitor.config.ts, playwright.config.ts and the browser-test
// harness. One file, so the version, the identity and the build kind are decided in one place (architecture.md
// section 4 and 11.3). Plain ES module with no imports of the app, so the Capacitor CLI can load it too.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SAMPLE_BANNER_ID } from '../scripts/app/ad-ids.mjs'
import { SAMPLE_IOS_BANNER_ID } from '../scripts/app/ios-ads.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

export const BUILD_KINDS = ['release', 'debug', 'e2e']

/** versionCode = MAJOR*1000000 + MINOR*10000 + PATCH*100 + RESPIN (architecture.md 11.3). */
export function versionCode(version, respin = 0) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
  if (!m) throw new Error(`VERSION "${version}" is not MAJOR.MINOR.PATCH`)
  return Number(m[1]) * 1000000 + Number(m[2]) * 10000 + Number(m[3]) * 100 + respin
}

/** The build kind: IR_BUILD, else debug. A value that is not one of the three is an error, not a quiet default. */
export function buildKind(env = process.env) {
  const k = env.IR_BUILD ?? 'debug'
  if (!BUILD_KINDS.includes(k)) throw new Error(`IR_BUILD must be one of ${BUILD_KINDS.join(', ')}, not "${k}"`)
  return k
}

function describe(env) {
  if (env.IR_GIT_DESCRIBE) return env.IR_GIT_DESCRIBE
  try {
    return execFileSync('git', ['describe', '--tags', '--always', '--dirty'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return 'unknown'
  }
}

export function readBuildInfo(env = process.env) {
  const version = readFileSync(join(root, 'VERSION'), 'utf8').trim()
  const identity = JSON.parse(readFileSync(join(here, 'app-identity.json'), 'utf8'))
  const build = buildKind(env)
  return {
    root,
    version,
    versionCode: versionCode(version),
    build,
    gitDescribe: describe(env),
    identity,
    appId: identity.appId,
    scheme: identity.scheme,
    websiteUrl: identity.websiteUrl,
    userAgentToken: `${identity.userAgentToken}/${version} (+${identity.websiteUrl})`,
    serverUrl: env.IR_SERVER_URL ?? '',
    dataUrl: env.IR_DATA_URL ?? '',
    tileUrl: env.IR_TILE_URL ?? '',
    /**
     * The AdMob banner unit the app asks for (decision I-38): a release asks for the one in IR_ADMOB_BANNER_ID, or for
     * none ('': a release without the advertising kit); every other build asks only for Google's test unit, which can
     * only ever show test adverts. Used only where the build carries the kit (an Android build; see adapters/adNetwork).
     */
    adBannerUnit: build === 'release' ? (env.IR_ADMOB_BANNER_ID ?? '').trim() : SAMPLE_BANNER_ID,
    /**
     * The same for the iPhone and iPad app: a release asks for IR_ADMOB_IOS_BANNER_ID (the CircleCI context's), or for
     * none; every other build only for Google's iOS test unit. Used only where the build carries the kit (an iPhone
     * build made with adverts, scripts/app/ios-ads.mjs). The simulator's web build in CircleCI is a release given the
     * test unit, so the simulator shows only test adverts.
     */
    adBannerUnitIos: build === 'release' ? (env.IR_ADMOB_IOS_BANNER_ID ?? '').trim() : SAMPLE_IOS_BANNER_ID,
    /** Folder holding the snapshot copied into the app; '' means mobile/public/data/snapshot is used as it is. */
    bundledData: env.IR_BUNDLED_DATA ?? '',
    /** Nuxt output folder; the e2e build uses .output-e2e. */
    out: env.IR_OUT ?? '.output',
  }
}
