#!/usr/bin/env node
// The licence check (architecture.md section 12, D-ARCH-28; decisions.md I-14).
//
// 1. What ships: every row of mobile/app/assets/licences.json (written by the app build from the client bundle,
//    mobile/modules/licences) must be under the allow-list and carry its licence text.
// 2. What does not ship: every other package of mobile/package-lock.json. GPL, AGPL, LGPL, SSPL, UNLICENSED and
//    commercial licences fail outright; any other licence outside the allow-list fails until it is named, with a
//    reason, in scripts/app/licence-exceptions.json. A name ending in "*" names every package starting so.
//
// 3. The native libraries of the APK (review 2, AP-04; architecture.md section 12 item 3): scripts/app/android-licences.json
//    has a rule per group of them (by Maven group and artifact, or Gradle project) and the release build's resolved
//    runtime dependency list. Every dependency must be covered by exactly one rule, every rule must cover something,
//    each rule's licence must be inside the allow-list or be the one accepted exception (Google Play services under
//    Google's terms, decision I-13), and the app list must carry a row for each rule. When the Android SDK is here, the
//    list is first compared with what Gradle resolves now:
//      cd mobile/android && ./gradlew --no-daemon :app:dependencies --configuration releaseRuntimeClasspath
//
//   node scripts/app/check-licences.mjs [--list <licences.json>] [--lock <package-lock.json>] [--exceptions <file>]
//        [--android <android-licences.json>] [--gradle-output <saved report> | --no-gradle] [--refresh-android]
//
//   --gradle-output  read a saved Gradle report instead of running Gradle
//   --no-gradle      do not run Gradle; check the resolved list kept in android-licences.json
//   --refresh-android  write what Gradle resolves into android-licences.json (then check as usual)
//
// Exit 0 when all is well, 1 with one line per problem otherwise.

import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GRADLE_ARGS, GRADLE_ARGS_ADS, androidRows, parseGradleDependencies } from '../../mobile/modules/licences/android.mjs'
import { npmPackageReader } from '../../mobile/modules/licences/collect.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const LIST_PATH = join(ROOT, 'mobile', 'app', 'assets', 'licences.json')
export const LOCK_PATH = join(ROOT, 'mobile', 'package-lock.json')
export const EXCEPTIONS_PATH = join(ROOT, 'scripts', 'app', 'licence-exceptions.json')
export const ANDROID_PATH = join(ROOT, 'scripts', 'app', 'android-licences.json')
const TEXTS_DIR = join(ROOT, 'mobile', 'modules', 'licences', 'texts')
const ANDROID_DIR = join(ROOT, 'mobile', 'android')

/**
 * Terms outside the allow-list that a decision accepts for what ships, each for one named library and licence only.
 * I-13: play-services-location is used under Google's terms (architecture.md O-ARCH-01), listed as such, not as open source.
 */
export const TERMS = {
  'I-13': { name: 'Google Play services', licence: 'Android Software Development Kit License' },
  // I-38: Google's Mobile Ads and consent kits, only in a build with the advertising kit (LICENSE-ADDITIONAL-PERMISSIONS.md).
  'I-38': { name: "Google Mobile Ads and Google's consent kit", licence: 'Android Software Development Kit License' },
}

/** The project's own packages (mobile/plugins), under the repository's own licence (decision I-30). */
export const OWN = { names: ['ir-alerts', 'ir-data'], licence: 'AGPL-3.0-only' }

/** True when the row is the library a decision accepts, under the licence it names, or one of the project's own. */
function acceptedTerms(p) {
  if (OWN.names.includes(p.name) && p.licence === OWN.licence) return true
  const t = typeof p.terms === 'string' ? TERMS[p.terms] : undefined
  return t !== undefined && t.name === p.name && t.licence === p.licence && /^https:\/\//.test(p.homepage ?? '')
}

/** The allow-list for what ships (brief A, architecture.md section 12). */
export const ALLOWED = ['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'CC0-1.0', 'Unlicense', 'BlueOak-1.0.0', 'OFL-1.1']
/** Never allowed anywhere, exception or not. */
const FORBIDDEN = /GPL|SSPL|^UNLICENSED$|commercial|proprietary/i

/** Reads an SPDX expression into a tree; null when it does not parse. */
function parse(expr) {
  const tokens = String(expr).match(/\(|\)|[^\s()]+/g) ?? []
  let i = 0
  function atom() {
    const tok = tokens[i]
    if (tok === undefined) return null
    if (tok === '(') {
      i++
      const inner = or()
      if (inner === null || tokens[i] !== ')') return null
      i++
      return inner
    }
    if (tok === ')' || /^(AND|OR|WITH)$/i.test(tok)) return null
    i++
    // "X WITH exception" is X with an added permission: judged as X.
    if (tokens[i]?.toUpperCase() === 'WITH') {
      if (tokens[i + 1] === undefined || tokens[i + 1] === '(' || tokens[i + 1] === ')') return null
      i += 2
    }
    return { id: tok.replace(/\+$/, '') }
  }
  function and() {
    const parts = [atom()]
    while (tokens[i]?.toUpperCase() === 'AND') {
      i++
      parts.push(atom())
    }
    if (parts.includes(null)) return null
    return parts.length === 1 ? parts[0] : { and: parts }
  }
  function or() {
    const parts = [and()]
    while (tokens[i]?.toUpperCase() === 'OR') {
      i++
      parts.push(and())
    }
    if (parts.includes(null)) return null
    return parts.length === 1 ? parts[0] : { or: parts }
  }
  if (tokens.length === 0) return null
  const tree = or()
  return tree !== null && i === tokens.length ? tree : null
}

/** True when the licence can be taken on terms that each pass `ok`. */
function satisfiable(node, ok) {
  if ('id' in node) return ok(node.id)
  if ('and' in node) return node.and.every((n) => satisfiable(n, ok))
  return node.or.some((n) => satisfiable(n, ok))
}

/** Inside the allow-list: an OR needs one allowed side, an AND needs every part allowed. */
export function licenceAllowed(expr) {
  const tree = parse(expr)
  return tree !== null && satisfiable(tree, (id) => ALLOWED.includes(id))
}

/** Forbidden when no way of taking the licence avoids a forbidden one (an unreadable licence is not forbidden). */
export function licenceForbidden(expr) {
  const tree = parse(expr)
  if (tree === null) return FORBIDDEN.test(String(expr))
  return !satisfiable(tree, (id) => !FORBIDDEN.test(id))
}

/**
 * The shipped list: each package under the allow-list and with a licence text.
 * @param {{ packages: { name: string, version: string, licence: string, textId: string }[], texts: Record<string, string> }} file
 * @returns {string[]} problems
 */
export function checkShipped(file) {
  const problems = []
  for (const p of file.packages ?? []) {
    const who = `${p.name}@${p.version}`
    if (!p.licence) problems.push(`${who} ships with no licence`)
    else if (!licenceAllowed(p.licence) && !acceptedTerms(p)) problems.push(`${who} ships under ${p.licence}, outside the allow-list`)
    const text = p.textId ? file.texts?.[p.textId] : undefined
    if (typeof text !== 'string' || text.trim() === '') problems.push(`${who} has no licence text`)
  }
  return problems
}

/** Reads the rule texts from mobile/modules/licences/texts and the plugins' npm packages from mobile/node_modules. */
export function androidReader() {
  const reader = {
    readFile: (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null),
    listDir: (p) => {
      try {
        return readdirSync(p)
      } catch {
        return []
      }
    },
  }
  const index = JSON.parse(readFileSync(join(TEXTS_DIR, 'index.json'), 'utf8'))
  const carried = (name) => (index[name] ? reader.readFile(join(TEXTS_DIR, index[name])) : null)
  return {
    text: (file) => (/^[A-Za-z0-9_.-]+$/.test(file) ? reader.readFile(join(TEXTS_DIR, file)) : null),
    npm: npmPackageReader(reader, join(ROOT, 'mobile', 'node_modules'), carried),
  }
}

/**
 * The native libraries: every dependency covered by exactly one rule, every rule covering something and complete, and
 * each row inside the allow-list or the accepted exception of its decision.
 * @param {{ rules: object[], resolved: { command: string, dependencies: string[] } }} file android-licences.json
 * @param {{ text: (f: string) => string | null, npm: (n: string) => object | null }} read
 * @param {string[]} [deps] the resolved list to check against (default: the file's)
 * @returns {string[]} problems
 */
export function checkAndroid(file, read, deps, releaseDeps) {
  const { rows, problems } = androidRows(file, read, deps, releaseDeps)
  for (const r of rows) {
    const who = r.version ? `${r.name}@${r.version}` : r.name
    if (!r.licence) problems.push(`${who} (a native library) has no licence`)
    else if (!licenceAllowed(r.licence) && !acceptedTerms(r)) {
      problems.push(`${who} (a native library) is under ${r.licence}, outside the allow-list${r.terms ? `, and decision ${r.terms} does not accept it` : ''}`)
    }
    if (!r.text || r.text.trim() === '') problems.push(`${who} (a native library) has no licence text`)
  }
  return problems
}

/** Each native row is in the app list (the app build merges them; a stale list fails). */
export function checkAndroidInList(list, rows) {
  const have = new Set((list.packages ?? []).map((p) => `${p.name}@${p.version}`))
  return rows.filter((r) => !have.has(`${r.name}@${r.version}`)).map((r) => `the app list has no row for ${r.name} (a native library): rebuild the app (make app) to write it`)
}

/** The Android SDK, when this machine has one. */
function androidHome() {
  for (const d of [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, join(homedir(), 'Android', 'Sdk')]) if (d && existsSync(d)) return d
  return null
}

/** What Gradle resolves now for the release build, or an error. */
function runGradle(sdk, args = GRADLE_ARGS) {
  const r = spawnSync('./gradlew', args, { cwd: ANDROID_DIR, env: { ...process.env, ANDROID_HOME: sdk }, encoding: 'utf8', timeout: 900_000, maxBuffer: 64 * 1024 * 1024 })
  if (r.status !== 0) return { error: `gradle failed (${r.error?.message ?? `exit ${r.status}`}): ${(r.stderr || r.stdout || '').trim().split('\n').slice(-5).join(' | ')}` }
  return { text: r.stdout }
}

function exceptionFor(name, licence, exceptions) {
  return exceptions.find((e) => {
    const matches = e.name.endsWith('*') ? name.startsWith(e.name.slice(0, -1)) : name === e.name
    return matches && (e.licence ?? '') === licence && typeof e.reason === 'string' && e.reason.trim() !== ''
  })
}

/**
 * The packages that do not ship (everything installed but the shipped names).
 * @param {{ packages: Record<string, { version?: string, license?: string, dev?: boolean, link?: boolean, extraneous?: boolean }> }} lock
 * @param {Set<string>} shippedNames
 * @param {{ name: string, licence: string, reason: string }[]} exceptions
 * @returns {string[]} problems
 */
export function checkDevTree(lock, shippedNames, exceptions) {
  const problems = []
  const seen = new Set()
  for (const [path, entry] of Object.entries(lock.packages ?? {})) {
    if (!path.startsWith('node_modules/') && !path.includes('/node_modules/')) continue
    if (entry.link || entry.extraneous) continue
    const name = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length)
    if (shippedNames.has(name)) continue
    const licence = typeof entry.license === 'string' ? entry.license.trim() : ''
    const who = `${name}@${entry.version ?? '?'}`
    if (seen.has(`${who} ${licence}`)) continue
    seen.add(`${who} ${licence}`)
    if (licence !== '' && licenceAllowed(licence)) continue
    if (licence !== '' && licenceForbidden(licence)) {
      problems.push(`${who} is under ${licence}, which is never allowed, even at build time`)
      continue
    }
    if (exceptionFor(name, licence, exceptions)) continue
    problems.push(`${who} is under ${licence || 'no licence'}: name it with a reason in scripts/app/licence-exceptions.json`)
  }
  return problems
}

function argValue(argv, flag, fallback) {
  const i = argv.indexOf(flag)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}

export function main(argv = process.argv.slice(2), env = process.env) {
  // A release made with the AdMob ids (scripts/app/release-aab.sh, decision I-38) carries the advertising kit, and its
  // runtime classpath is then exactly the list of a build with the kit (resolvedWithAds), which the kit's rules cover.
  // Without the ids a release must carry none of the kit, as before.
  const withAds = (env.IR_ADMOB_APP_ID ?? '').trim() !== ''
  const listPath = argValue(argv, '--list', LIST_PATH)
  const lockPath = argValue(argv, '--lock', LOCK_PATH)
  const exceptionsPath = argValue(argv, '--exceptions', EXCEPTIONS_PATH)
  if (!existsSync(listPath)) {
    console.error(`licences: ${listPath} is missing; the app build writes it (mobile/modules/licences)`)
    return 1
  }
  const list = JSON.parse(readFileSync(listPath, 'utf8'))
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
  const exceptions = existsSync(exceptionsPath) ? JSON.parse(readFileSync(exceptionsPath, 'utf8')).exceptions ?? [] : []
  const problems = [...checkShipped(list), ...checkDevTree(lock, new Set(list.packages.map((p) => p.name)), exceptions)]

  // The native libraries.
  const androidPath = argValue(argv, '--android', ANDROID_PATH)
  const android = JSON.parse(readFileSync(androidPath, 'utf8'))
  const read = androidReader()
  let deps = android.resolved?.dependencies ?? []
  let source = 'the resolved list kept in android-licences.json'
  let report = null
  // The list of a build with the advertising kit (decision I-38): kept in the file, compared with Gradle's when Gradle runs.
  let adsDeps = android.resolvedWithAds?.dependencies ?? []
  let adsReport = null
  const saved = argValue(argv, '--gradle-output', null)
  if (saved !== null) {
    report = { text: readFileSync(saved, 'utf8') }
    source = `Gradle report ${saved}`
  } else if (!argv.includes('--no-gradle')) {
    const sdk = androidHome()
    if (sdk !== null && existsSync(join(ANDROID_DIR, 'gradlew'))) {
      report = runGradle(sdk)
      adsReport = runGradle(sdk, GRADLE_ARGS_ADS)
      source = 'Gradle report of this checkout'
    } else {
      source += ' (no Android SDK here, Gradle not run)'
    }
  }
  if (adsReport !== null) {
    let liveAds = null
    if (adsReport.error) problems.push(adsReport.error)
    else {
      try {
        liveAds = parseGradleDependencies(adsReport.text)
      } catch (e) {
        problems.push(String(e.message))
      }
    }
    if (liveAds !== null) {
      if (argv.includes('--refresh-android')) {
        android.resolvedWithAds = { command: `cd mobile/android && ANDROID_HOME=$HOME/Android/Sdk ./gradlew ${GRADLE_ARGS_ADS.join(' ')}`, ...android.resolvedWithAds, dependencies: liveAds }
      } else if (JSON.stringify(liveAds) !== JSON.stringify(adsDeps)) {
        problems.push("the resolved list of a build with the advertising kit in scripts/app/android-licences.json is not Gradle's: run node scripts/app/check-licences.mjs --refresh-android")
      }
      adsDeps = liveAds
    }
  }
  if (report !== null) {
    let live = null
    if (report.error) problems.push(report.error)
    else {
      try {
        live = parseGradleDependencies(report.text)
      } catch (e) {
        problems.push(String(e.message))
      }
    }
    if (live !== null) {
      if (withAds) {
        if (argv.includes('--refresh-android')) problems.push('--refresh-android writes the list of a release without the AdMob ids: run it with IR_ADMOB_APP_ID unset')
        else if (JSON.stringify(live) !== JSON.stringify(adsDeps)) {
          problems.push('a release with the AdMob ids (IR_ADMOB_APP_ID set) must resolve exactly the list of a build with the advertising kit (resolvedWithAds in scripts/app/android-licences.json), and it does not: run node scripts/app/check-licences.mjs --refresh-android with the ids unset, and look at what differs')
        }
      } else if (argv.includes('--refresh-android')) {
        android.resolved = { ...android.resolved, dependencies: live }
        writeFileSync(androidPath, `${JSON.stringify(android, null, 1)}\n`)
        console.log(`android: wrote ${live.length} resolved dependencies into ${androidPath}`)
      } else if (JSON.stringify(live) !== JSON.stringify(deps)) {
        problems.push("the resolved list in scripts/app/android-licences.json is not the release build's: run node scripts/app/check-licences.mjs --refresh-android")
      }
      deps = live
    } else {
      deps = []
    }
  }
  if (withAds && deps.length > 0) {
    // The kit's rules may cover this release's libraries; that a release without the ids carries none of the kit is
    // still checked, against the release list kept in the file. The rows are those the app build writes (both lists).
    const withoutIds = android.resolved?.dependencies ?? []
    const all = [...new Set([...withoutIds, ...adsDeps, ...deps])].sort()
    problems.push(...checkAndroid(android, read, all, withoutIds))
    problems.push(...checkAndroidInList(list, androidRows(android, read, all, withoutIds).rows))
  } else if (report === null || deps.length > 0) {
    const all = [...new Set([...deps, ...adsDeps])].sort()
    problems.push(...checkAndroid(android, read, all, deps))
    problems.push(...checkAndroidInList(list, androidRows(android, read, all, deps).rows))
  }

  for (const p of problems) console.log(`FAIL ${p}`)
  if (problems.length > 0) {
    console.log(`licences: ${problems.length} problems`)
    return 1
  }
  console.log(`licences: ${list.packages.length} shipped packages inside the allow-list, build-only tree clear`)
  if (withAds) {
    console.log(`android: ${deps.length} native dependencies of the release build, which carries the advertising kit (IR_ADMOB_APP_ID set): the list of a build with the kit, each covered by a rule (${source})`)
    console.log(`android: a release without the ids would carry none of the kit (the release list kept in scripts/app/android-licences.json)`)
  } else {
    console.log(`android: ${deps.length} native dependencies of the release build, each covered by a rule (${source})`)
    console.log(`android: ${adsDeps.length} native dependencies of a build with the advertising kit, each covered by a rule; none of the kit's in the release build`)
  }
  return 0
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main())
