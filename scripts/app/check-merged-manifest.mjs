#!/usr/bin/env node
// Reads the merged Android manifests Gradle made for the app (all libraries and plugins folded in) and refuses what the
// design forbids (alerts.md 11, 14; testing.md 10): no background-location permission in any form, no debug receiver in
// the release manifest and the debug one behind the DUMP permission, only the location foreground-service type, nothing
// exported that need not be, the geo queries entry, the foreground-service location permission and the service itself.
// And the advertising kit (decision I-38): a debug build carries it under Google's sample application id; a release
// carries it, under exactly the id given, only when IR_ADMOB_APP_ID is set, and otherwise has no trace of it.
// And the sign-in link (decision I-39): the app claims https://<host>/signin, verified, for the host given to the build in
// IR_LINK_HOST, and no other web address; a build given no host claims no real one.
// And photos (REQ-22, photos.md 13): no CAMERA, READ_MEDIA_*, READ_EXTERNAL_STORAGE or ACCESS_MEDIA_LOCATION.
//
//   node scripts/app/check-merged-manifest.mjs [release|debug ...]   default: both (IR_ADMOB_APP_ID and IR_LINK_HOST as
//                                                                    for the build)
//
// The manifests are the ones `gradlew :app:processReleaseMainManifest :app:processDebugMainManifest` writes (make
// run-android runs those first). Exit 1 and one line per problem when a check fails; 0 and one line when all pass.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SAMPLE_APP_ID } from './ad-ids.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const PKG = 'io.github.edwh.interestingrocks'
const SERVICE = `${PKG}.alerts.platform.ExploreService`
const DEBUG_RECEIVER = `${PKG}.alerts.debug.DebugReceiver`

/** Components that may be exported (everything else must not be): the launcher activity and the library's profile receiver. */
const EXPORTED_ALLOWED = new Set([`${PKG}.MainActivity`, 'androidx.profileinstaller.ProfileInstallReceiver'])
/**
 * Library components that may be exported only behind the permission named, which only the system holds: WorkManager's,
 * which Google's advertising kit brings into a build with the kit (decision I-38).
 */
const EXPORTED_BEHIND = new Map([
  ['androidx.work.impl.background.systemjob.SystemJobService', 'android.permission.BIND_JOB_SERVICE'],
  ['androidx.work.impl.diagnostics.DiagnosticsReceiver', 'android.permission.DUMP'],
])

export function manifestPath(variant, root = ROOT) {
  const V = variant[0].toUpperCase() + variant.slice(1)
  return join(root, 'mobile', 'android', 'app', 'build', 'intermediates', 'merged_manifests', variant, `process${V}Manifest`, 'AndroidManifest.xml')
}

const attr = (tag, name) => new RegExp(`android:${name}="([^"]*)"`).exec(tag)?.[1] ?? null

/** Every activity, service, receiver and provider: { kind, name, exported, permission, foregroundServiceType }. */
export function componentsOf(xml) {
  const out = []
  const re = /<(activity|activity-alias|service|receiver|provider)\b([^>]*?)(\/>|>([\s\S]*?)<\/\1>)/g
  for (const m of xml.matchAll(re)) {
    const tag = m[2]
    const hasFilter = /<intent-filter\b/.test(m[4] ?? '')
    const explicit = attr(tag, 'exported')
    out.push({
      kind: m[1],
      name: attr(tag, 'name') ?? '',
      // Without android:exported a component with an intent filter is exported (and the build refuses it on API 31+).
      exported: explicit === null ? hasFilter : explicit === 'true',
      permission: attr(tag, 'permission'),
      foregroundServiceType: attr(tag, 'foregroundServiceType'),
    })
  }
  return out
}

/** Permissions photos must never bring in (photos.md 13): the camera, the media reads, and the photo's hidden position. */
const PHOTO_REFUSED = /^android\.permission\.(CAMERA|READ_MEDIA_[A-Z_]+|READ_EXTERNAL_STORAGE|ACCESS_MEDIA_LOCATION)$/

/** The problems of one merged manifest; variant is 'release' or 'debug'. An empty list means it passes. */
export function checkManifest(source, { variant }) {
  const problems = []
  const xml = source.replace(/<!--[\s\S]*?-->/g, '') // comments say things; only elements count
  const permissions = [...xml.matchAll(/<uses-permission(?:-sdk-23)?\b[^>]*android:name="([^"]*)"/g)].map((m) => m[1])
  if (permissions.some((p) => p === 'android.permission.ACCESS_BACKGROUND_LOCATION') || /ACCESS_BACKGROUND_LOCATION/.test(xml)) {
    problems.push(`${variant}: the manifest asks for ACCESS_BACKGROUND_LOCATION (alerts run in a foreground service, never in the background)`)
  }
  // Photos (REQ-22, photos.md 13, ST-PHOTO-01): the system camera and the system photo picker need no permission, so none
  // is held. Declaring CAMERA without holding it would even make the system camera intent fail.
  for (const p of permissions) {
    if (PHOTO_REFUSED.test(p)) problems.push(`${variant}: the manifest asks for ${p.split('.').pop()} (photos use the system camera and picker, which need no permission)`)
  }
  if (!permissions.includes('android.permission.FOREGROUND_SERVICE_LOCATION')) {
    problems.push(`${variant}: the permission FOREGROUND_SERVICE_LOCATION is missing`)
  }
  if (!/<queries>[\s\S]*?<action android:name="android\.intent\.action\.VIEW"\s*\/>\s*<data android:scheme="geo"\s*\/>[\s\S]*?<\/queries>/.test(xml)) {
    problems.push(`${variant}: no <queries> entry for ACTION_VIEW with the geo scheme (Directions could not see a map app on Android 11 and later)`)
  }

  const components = componentsOf(xml)
  const hasDebug = components.some((c) => c.name === DEBUG_RECEIVER)
  if (variant === 'release' && (hasDebug || /alerts\.debug\./.test(xml))) problems.push('release: the manifest holds the DebugReceiver or a debug action (it must exist only in debug builds)')
  if (variant === 'debug') {
    const d = components.find((c) => c.name === DEBUG_RECEIVER)
    if (!d) problems.push('debug: the DebugReceiver is missing (the emulator scenarios send their commands to it)')
    else if (d.permission !== 'android.permission.DUMP') problems.push(`debug: the DebugReceiver is exported but not behind the DUMP permission (permission: ${d.permission})`)
  }

  const service = components.find((c) => c.name === SERVICE)
  if (!service) problems.push(`${variant}: the foreground service ${SERVICE} is not in the manifest`)
  for (const c of components) {
    if (c.foregroundServiceType !== null && c.foregroundServiceType !== 'location') {
      problems.push(`${variant}: ${c.name} has foregroundServiceType "${c.foregroundServiceType}" (only "location" is allowed)`)
    }
  }
  if (service && service.foregroundServiceType !== 'location') problems.push(`${variant}: ${SERVICE} has no foregroundServiceType="location"`)

  for (const c of components) {
    if (!c.exported) continue
    const ok =
      EXPORTED_ALLOWED.has(c.name) ||
      (variant === 'debug' && c.name === DEBUG_RECEIVER) ||
      (EXPORTED_BEHIND.has(c.name) && c.permission === EXPORTED_BEHIND.get(c.name))
    if (!ok) problems.push(`${variant}: ${c.kind} ${c.name} is exported (nothing of the alerts plugin may be, except the debug receiver in debug)`)
  }
  return problems
}


/**
 * Which advertising kit a variant must carry (decision I-38, mobile/android/app/build.gradle): the AdMob application
 * id its manifest must name, or null for none of the kit at all. A debug build always has the kit under Google's sample
 * id; a release has it only when IR_ADMOB_APP_ID is set for the build.
 */
export function expectedAdsAppId(variant, env = process.env) {
  if (variant === 'debug') return SAMPLE_APP_ID
  const id = (env.IR_ADMOB_APP_ID ?? '').trim()
  return id === '' ? null : id
}

/**
 * The advertising kit in a merged manifest (decision I-38). With `expect` null the build must carry none of it, so
 * the store declarations of a build without adverts stay true: no advertising-ID permission, none of Android's
 * ad-services permissions, no start-up provider or activity of Google's ads kit or consent kit, no application id.
 * With `expect` an id, the manifest names exactly that application id, once (Google's kit stops the app at start
 * without one).
 */
export function checkAdsKit(source, { variant, expect }) {
  const problems = []
  const xml = source.replace(/<!--[\s\S]*?-->/g, '')
  const ids = [...xml.matchAll(/<meta-data\b[^>]*android:name="com\.google\.android\.gms\.ads\.APPLICATION_ID"[^>]*>/g)].map((m) => attr(m[0], 'value'))
  if (expect === null) {
    const traces = []
    for (const m of xml.matchAll(/<uses-permission(?:-sdk-23)?\b[^>]*android:name="([^"]*)"/g)) {
      if (m[1] === 'com.google.android.gms.permission.AD_ID' || m[1].startsWith('android.permission.ACCESS_ADSERVICES_')) traces.push(`the permission ${m[1]}`)
    }
    for (const c of componentsOf(xml)) {
      if (/^com\.google\.android\.(gms\.ads|ump)\./.test(c.name)) traces.push(`the ${c.kind} ${c.name}`)
    }
    if (ids.length > 0) traces.push('an AdMob APPLICATION_ID')
    for (const t of traces) problems.push(`${variant}: ${t} is in a build that must have no advertising kit (IR_ADMOB_APP_ID is not set)`)
    return problems
  }
  if (ids.length === 0) problems.push(`${variant}: no AdMob application id (com.google.android.gms.ads.APPLICATION_ID) in a build with the advertising kit: the app would stop at start`)
  else if (ids.length > 1) problems.push(`${variant}: more than one AdMob APPLICATION_ID`)
  else if (ids[0] !== expect) problems.push(`${variant}: the AdMob APPLICATION_ID is ${ids[0]}, not ${expect}`)
  return problems
}

/** The host a build given no IR_LINK_HOST writes into its sign-in link filter: a name that can never be a real host. */
export const NO_LINK_HOST = 'signin.invalid'

/**
 * Which host a build's sign-in link filter must claim (decision I-39, mobile/android/app/build.gradle): the one given
 * to the build in IR_LINK_HOST, or null when none was given.
 */
export function expectedLinkHost(env = process.env) {
  const host = (env.IR_LINK_HOST ?? '').trim()
  return host === '' ? null : host
}

/** Every intent filter that names a web scheme: { owner, autoVerify, actions, categories, schemes, hosts, paths, otherPaths }. */
function webFilters(xml) {
  const out = []
  const components = /<(activity|activity-alias|service|receiver|provider)\b([^>]*?)>([\s\S]*?)<\/\1>/g
  for (const c of xml.matchAll(components)) {
    for (const f of c[3].matchAll(/<intent-filter\b([^>]*)>([\s\S]*?)<\/intent-filter>/g)) {
      const all = (tag, name) => [...f[2].matchAll(new RegExp(`<${tag}\\b[^>]*>`, 'g'))].map((m) => attr(m[0], name)).filter((v) => v !== null)
      const schemes = all('data', 'scheme')
      if (!schemes.some((x) => x === 'https' || x === 'http')) continue
      out.push({
        owner: attr(c[2], 'name') ?? '',
        autoVerify: attr(f[1], 'autoVerify'),
        actions: all('action', 'name'),
        categories: all('category', 'name'),
        schemes,
        hosts: all('data', 'host'),
        paths: all('data', 'path'),
        otherPaths: [...all('data', 'pathPrefix'), ...all('data', 'pathPattern'), ...all('data', 'pathSuffix'), ...all('data', 'pathAdvancedPattern')],
      })
    }
  }
  return out
}

/** The web addresses the app claims, each with a filter of its own: the emailed sign-in link and the pages of places. */
const LINKS = [
  { what: 'sign-in link', paths: ['/signin'], otherPaths: [], says: 'the path /signin' },
  { what: 'place link', paths: [], otherPaths: ['/place/'], says: 'the prefix /place/' },
]

/**
 * The web links in a merged manifest: the emailed link https://<server>/signin?t=... opens the app (decision I-39), and so
 * does the website's page of a place, https://<server>/place/<id>, which a shared visit links to (ux.md S-29). Two web
 * filters in the whole manifest, on the launcher activity, for a person's tap in a browser or a mail app (VIEW, DEFAULT,
 * BROWSABLE), for https only, one for exactly the path /signin and one for exactly the prefix /place/. With `expect` a host: that host, verified
 * (autoVerify), so that Android opens the link in the app without asking; the server's /.well-known/assetlinks.json
 * is the other half. With `expect` null the build was given no host: it must claim only NO_LINK_HOST and ask for no
 * verification, so that a debug or test build never takes a real link.
 */
export function checkSignInLink(source, { variant, expect }) {
  const problems = []
  const xml = source.replace(/<!--[\s\S]*?-->/g, '')
  const filters = webFilters(xml)
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])
  const isFor = (f, l) => same(f.paths, l.paths) && same(f.otherPaths, l.otherPaths)
  for (const l of LINKS) {
    const n = filters.filter((f) => isFor(f, l)).length
    if (n === 0) problems.push(`${variant}: no ${l.what} filter (an intent filter for https://<host> and exactly ${l.says} on the launcher activity)`)
    if (n > 1) problems.push(`${variant}: more than one ${l.what} filter`)
  }
  const wantHost = expect ?? NO_LINK_HOST
  for (const f of filters) {
    const what = LINKS.find((l) => isFor(f, l))?.what ?? 'web link'
    if (f.owner !== `${PKG}.MainActivity`) problems.push(`${variant}: a web link filter is on ${f.owner}, not on ${PKG}.MainActivity`)
    if (f.schemes.some((x) => x !== 'https')) problems.push(`${variant}: the ${what} filter takes ${f.schemes.filter((x) => x !== 'https').join(', ')} (only https; plain http must never open the app)`)
    if (!f.actions.includes('android.intent.action.VIEW')) problems.push(`${variant}: the ${what} filter has no VIEW action`)
    for (const c of ['android.intent.category.DEFAULT', 'android.intent.category.BROWSABLE']) {
      if (!f.categories.includes(c)) problems.push(`${variant}: the ${what} filter lacks the category ${c.split('.').pop()}`)
    }
    if (f.hosts.length !== 1 || f.hosts[0] !== wantHost) problems.push(`${variant}: the ${what} filter's host is ${f.hosts.join(', ') || 'missing'}, not ${wantHost}${expect === null ? ' (the build was given no IR_LINK_HOST)' : ''}`)
    if (what === 'web link') problems.push(`${variant}: a web link filter must claim exactly the path /signin or the prefix /place/ (path: ${f.paths.join(', ') || 'none'}; prefixes and patterns: ${f.otherPaths.join(', ') || 'none'})`)
    if (expect !== null && f.autoVerify !== 'true') problems.push(`${variant}: the ${what} filter has no autoVerify="true" (Android would ask which app opens the link, or open the browser)`)
    if (expect === null && f.autoVerify === 'true') problems.push(`${variant}: the ${what} filter asks for autoVerify although the build was given no IR_LINK_HOST`)
  }
  return problems
}

function main(argv) {
  const variants = argv.length ? argv : ['release', 'debug']
  let failed = false
  for (const variant of variants) {
    const file = manifestPath(variant)
    if (!existsSync(file)) {
      console.log(`FAILED: no merged ${variant} manifest at ${file} (run gradlew :app:process${variant[0].toUpperCase() + variant.slice(1)}MainManifest first)`)
      failed = true
      continue
    }
    const source = readFileSync(file, 'utf8')
    const problems = [
      ...checkManifest(source, { variant }),
      ...checkAdsKit(source, { variant, expect: expectedAdsAppId(variant) }),
      ...checkSignInLink(source, { variant, expect: expectedLinkHost() }),
    ]
    for (const p of problems) console.log(`FAILED: ${p}`)
    if (problems.length) failed = true
    else console.log(`merged ${variant} manifest: ok`)
  }
  console.log(failed ? 'FAILED: merged manifest check' : 'PASSED: merged manifest check')
  process.exit(failed ? 1 : 0)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2))
