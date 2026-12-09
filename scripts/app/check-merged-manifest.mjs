#!/usr/bin/env node
// Reads the merged Android manifests Gradle made for the app (all libraries and plugins folded in) and refuses what the
// design forbids (alerts.md 11, 14; testing.md 10): no background-location permission in any form, no debug receiver in
// the release manifest and the debug one behind the DUMP permission, only the location foreground-service type, nothing
// exported that need not be, the geo queries entry, the foreground-service location permission and the service itself.
//
//   node scripts/app/check-merged-manifest.mjs [release|debug ...]   default: both
//
// The manifests are the ones `gradlew :app:processReleaseMainManifest :app:processDebugMainManifest` writes (make
// run-android runs those first). Exit 1 and one line per problem when a check fails; 0 and one line when all pass.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const PKG = 'io.github.edwh.interestingrocks'
const SERVICE = `${PKG}.alerts.platform.ExploreService`
const DEBUG_RECEIVER = `${PKG}.alerts.debug.DebugReceiver`

/** Components that may be exported (everything else must not be): the launcher activity and the library's profile receiver. */
const EXPORTED_ALLOWED = new Set([`${PKG}.MainActivity`, 'androidx.profileinstaller.ProfileInstallReceiver'])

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

/** The problems of one merged manifest; variant is 'release' or 'debug'. An empty list means it passes. */
export function checkManifest(source, { variant }) {
  const problems = []
  const xml = source.replace(/<!--[\s\S]*?-->/g, '') // comments say things; only elements count
  const permissions = [...xml.matchAll(/<uses-permission(?:-sdk-23)?\b[^>]*android:name="([^"]*)"/g)].map((m) => m[1])
  if (permissions.some((p) => p === 'android.permission.ACCESS_BACKGROUND_LOCATION') || /ACCESS_BACKGROUND_LOCATION/.test(xml)) {
    problems.push(`${variant}: the manifest asks for ACCESS_BACKGROUND_LOCATION (alerts run in a foreground service, never in the background)`)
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
    const ok = EXPORTED_ALLOWED.has(c.name) || (variant === 'debug' && c.name === DEBUG_RECEIVER)
    if (!ok) problems.push(`${variant}: ${c.kind} ${c.name} is exported (nothing of the alerts plugin may be, except the debug receiver in debug)`)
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
    const problems = checkManifest(readFileSync(file, 'utf8'), { variant })
    for (const p of problems) console.log(`FAILED: ${p}`)
    if (problems.length) failed = true
    else console.log(`merged ${variant} manifest: ok`)
  }
  console.log(failed ? 'FAILED: merged manifest check' : 'PASSED: merged manifest check')
  process.exit(failed ? 1 : 0)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2))
