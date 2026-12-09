#!/usr/bin/env node
// Google's adverts in the iPhone and iPad app (decision I-38, docs/app/ads-release.md, docs/app/ios-release.md). The
// committed project has no advertising kit: its Package.swift, Info.plist and PrivacyInfo.xcprivacy are those of the
// build on TestFlight. A build carries the kit only when the CircleCI job is given both iOS ids and the pipeline allows
// it; then this script does, in the job's own checkout and never in a commit:
//   - says whether this build has adverts (decide), from the pipeline's ios_ads and the two ids;
//   - lifts the plugin's pin of Google's kit from 13.11.0 to KIT_VERSION (pin-kit): 13.11.0 has no switch for the
//     kit's own collection of the phone's coarse location, which the app turns off in AppDelegate.swift;
//   - adds Google's application id and SKAdNetwork list to Info.plist (info-plist) and what the kit collects to the
//     privacy manifest (privacy);
//   - checks what cap sync generated (check-package), the Swift packages Xcode resolved (check-resolved) and the app
//     that was built (check-app), each for a build with adverts and for one without.
// The ids are the build's environment:
//   IR_ADMOB_IOS_APP_ID     the iPhone app's AdMob application id, ca-app-pub-<16 digits>~<10 digits>, into Info.plist
//   IR_ADMOB_IOS_BANNER_ID  its banner unit, ca-app-pub-<16 digits>/<10 digits>, into the web build (mobile/build-info.mjs)
// No id is in the repository except Google's public sample ids, which the simulator and debug builds use and a release
// refuses. The ids themselves are never printed.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { APP_RE, SAMPLE_PUBLISHER, UNIT_RE } from './ad-ids.mjs'
import { parsePlist, writePlist } from './plist.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** Google's published iOS sample ids (https://developers.google.com/admob/ios/quick-start and .../ios/test-ads, 9 December 2026). */
export const SAMPLE_IOS_APP_ID = 'ca-app-pub-3940256099942544~1458002511'
/** The anchored adaptive test banner for iOS (the fixed-size one is .../2934735716). */
export const SAMPLE_IOS_BANNER_ID = 'ca-app-pub-3940256099942544/2435281174'

/** The advertising plugin this was written for, and the kit its Package.swift pins (exact). */
export const PLUGIN_VERSION = '8.5.1'
export const PLUGIN_KIT_PIN = '13.11.0'
/** The kit an iPhone build with adverts gets: the newest on 9 December 2026, the one the plugin's 9.0.0 pins. */
export const KIT_VERSION = '13.13.0'
/** The first kit with coarseLocationCollectionEnabled (Google's release notes: 13.12.0, 2 November 2026). */
export const KIT_SWITCH_SINCE = '13.12.0'
/** The property, as Google's targeting page names it, that AppDelegate.swift sets to false. */
export const SWITCH_PROPERTY = 'coarseLocationCollectionEnabled'

const KIT_PKG = 'swift-package-manager-google-mobile-ads'
const UMP_PKG = 'swift-package-manager-google-user-messaging-platform'
const ENGINE_URL = 'webview-native-ui/engine'
const KIT_LINE = /\.package\(url: "https:\/\/github\.com\/googleads\/swift-package-manager-google-mobile-ads\.git", exact: "([0-9.]+)"\)/g
const AD_PLUGIN_NAME = 'CapacitorCommunityAdmob'

export const SKADNETWORK_FILE = join(ROOT, 'mobile/ios/ads/skadnetwork.json')
export const PRIVACY_KIT_FILE = join(ROOT, 'mobile/ios/ads/privacy-kit.json')
export const APP_DELEGATE = join(ROOT, 'mobile/ios/App/App/AppDelegate.swift')

const loadJson = (f) => JSON.parse(readFileSync(f, 'utf8'))

/** The ids of the iPhone app given in this environment, as ad-ids.mjs checks Android's. */
export function checkIosAdIds(env = process.env) {
  const app = (env.IR_ADMOB_IOS_APP_ID ?? '').trim()
  const unit = (env.IR_ADMOB_IOS_BANNER_ID ?? '').trim()
  if (app === '' && unit === '') return { on: false, problems: [] }
  const problems = []
  if (app === '' || unit === '') return { on: false, problems: ['IR_ADMOB_IOS_APP_ID and IR_ADMOB_IOS_BANNER_ID go together: set both or neither'] }
  const a = APP_RE.exec(app)
  const u = UNIT_RE.exec(unit)
  if (!a) problems.push('IR_ADMOB_IOS_APP_ID is not an AdMob application id (ca-app-pub-<16 digits>~<10 digits>)')
  if (!u) problems.push('IR_ADMOB_IOS_BANNER_ID is not an AdMob ad unit id (ca-app-pub-<16 digits>/<10 digits>)')
  if (a?.[1] === SAMPLE_PUBLISHER || u?.[1] === SAMPLE_PUBLISHER) problems.push("a release must not carry Google's sample ids")
  else if (a && u && a[1] !== u[1]) problems.push('IR_ADMOB_IOS_APP_ID and IR_ADMOB_IOS_BANNER_ID are of different publishers')
  const android = (env.IR_ADMOB_APP_ID ?? '').trim()
  if (android !== '' && android === app) problems.push('IR_ADMOB_IOS_APP_ID is the Android app\'s id: AdMob gives the iPhone app an id of its own')
  return { on: problems.length === 0, problems }
}

export const MODES = ['auto', 'on', 'off']

/**
 * Whether this iPhone build has adverts. `auto` (the pipeline's default): when both ids are given. `on`: it must, and
 * missing ids are a problem. `off`: never, whatever is given. Ids that are given but wrong are a problem unless `off`.
 */
export function decideIosAds(mode, env = process.env) {
  if (!MODES.includes(mode)) return { ads: false, problems: [`ios_ads must be one of ${MODES.join(', ')}, not "${mode}"`] }
  if (mode === 'off') return { ads: false, problems: [] }
  const ids = checkIosAdIds(env)
  if (ids.problems.length > 0) return { ads: false, problems: ids.problems }
  if (mode === 'on' && !ids.on) return { ads: false, problems: ['ios_ads is on, but the context gives no IR_ADMOB_IOS_APP_ID and IR_ADMOB_IOS_BANNER_ID'] }
  return { ads: ids.on, problems: [] }
}

/** Compares dotted versions: negative, zero or positive. */
export function compareVersions(a, b) {
  const x = String(a).split('.').map(Number)
  const y = String(b).split('.').map(Number)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

/**
 * The plugin's Package.swift with Google's kit at KIT_VERSION. Only the one line that pins the kit changes. A plugin
 * other than the one this was written for, or a pin other than 13.11.0, is refused: a new plugin is read first.
 */
export function pinKit(packageSwift, pluginVersion) {
  if (pluginVersion !== PLUGIN_VERSION) throw new Error(`the advertising plugin is ${pluginVersion}, not ${PLUGIN_VERSION}: read its Package.swift and Google's release notes, then change scripts/app/ios-ads.mjs`)
  const pins = [...packageSwift.matchAll(KIT_LINE)]
  if (pins.length !== 1) throw new Error(`the plugin's Package.swift pins Google's kit ${pins.length} times, not once`)
  const at = pins[0][1]
  if (at === KIT_VERSION) return packageSwift
  if (at !== PLUGIN_KIT_PIN) throw new Error(`the plugin pins Google's kit at ${at}, not ${PLUGIN_KIT_PIN}`)
  return packageSwift.replace(pins[0][0], pins[0][0].replace(`exact: "${at}"`, `exact: "${KIT_VERSION}"`))
}

/** The SKAdNetwork list kept in the repository, checked. */
export function skadnetworkIds(file = SKADNETWORK_FILE) {
  const j = loadJson(file)
  const ids = j.identifiers
  if (!Array.isArray(ids) || ids.length === 0) throw new Error(`${file}: no identifiers`)
  if (new Set(ids).size !== ids.length) throw new Error(`${file}: an identifier is there twice`)
  for (const id of ids) if (!/^[a-z0-9]{10}\.skadnetwork$/.test(id)) throw new Error(`${file}: "${id}" is not an SKAdNetwork identifier`)
  if (ids[0] !== 'cstr6suwn9.skadnetwork') throw new Error(`${file}: Google's own identifier is not first`)
  return ids
}

/** Info.plist with Google's application id and SKAdNetwork list added. Refuses one that has either, or a tracking reason. */
export function withAdsInfoPlist(xml, appId, ids = skadnetworkIds()) {
  if (!APP_RE.test(appId)) throw new Error('the AdMob application id is malformed')
  const info = parsePlist(xml)
  for (const k of ['GADApplicationIdentifier', 'SKAdNetworkItems']) if (k in info) throw new Error(`Info.plist already has ${k}`)
  if ('NSUserTrackingUsageDescription' in info) throw new Error('Info.plist asks for tracking: the app never does (decision I-38)')
  return writePlist({ ...info, GADApplicationIdentifier: appId, SKAdNetworkItems: ids.map((id) => ({ SKAdNetworkIdentifier: id })) })
}

/**
 * The privacy manifest with what Google's kit collects added (mobile/ios/ads/privacy-kit.json): a type the app already
 * declares gains the kit's purposes, and is linked if either is; a new type is added. Tracking stays no throughout.
 */
export function withAdsPrivacyManifest(xml, kit = loadJson(PRIVACY_KIT_FILE)) {
  const p = parsePlist(xml)
  if (p.NSPrivacyTracking !== false) throw new Error('the privacy manifest must say the app does not track')
  const list = (p.NSPrivacyCollectedDataTypes ?? []).map((d) => ({ ...d, NSPrivacyCollectedDataTypePurposes: [...d.NSPrivacyCollectedDataTypePurposes] }))
  for (const k of kit.collected) {
    if (k.tracking !== false) throw new Error(`${k.type}: the kit's data is never used for tracking here`)
    const have = list.find((d) => d.NSPrivacyCollectedDataType === k.type)
    if (have) {
      have.NSPrivacyCollectedDataTypeLinked = have.NSPrivacyCollectedDataTypeLinked || k.linked
      for (const pur of k.purposes) if (!have.NSPrivacyCollectedDataTypePurposes.includes(pur)) have.NSPrivacyCollectedDataTypePurposes.push(pur)
    } else {
      list.push({
        NSPrivacyCollectedDataType: k.type,
        NSPrivacyCollectedDataTypeLinked: k.linked,
        NSPrivacyCollectedDataTypeTracking: false,
        NSPrivacyCollectedDataTypePurposes: [...k.purposes],
      })
    }
  }
  return writePlist({ ...p, NSPrivacyCollectedDataTypes: list })
}

/**
 * What cap sync wrote into CapApp-SPM/Package.swift, against the committed file. Without adverts: exactly the committed
 * file. With adverts: the committed file plus the plugin's package and product, and nothing else.
 */
export function packageProblems(committed, generated, ads) {
  const named = generated.split('\n').filter((l) => l.includes(AD_PLUGIN_NAME))
  if (!ads) {
    const problems = []
    if (named.length > 0) problems.push('the Package.swift of a build without adverts names the advertising plugin')
    if (generated !== committed) problems.push('cap sync changed the committed Package.swift: sync and commit it')
    return problems
  }
  const problems = []
  const pkgLine = new RegExp(`^\\s*\\.package\\(name: "${AD_PLUGIN_NAME}", path: "\\.\\./\\.\\./\\.\\./node_modules/@capacitor-community/admob"\\),?$`)
  const productLine = new RegExp(`^\\s*\\.product\\(name: "${AD_PLUGIN_NAME}", package: "${AD_PLUGIN_NAME}"\\),?$`)
  if (named.length !== 2 || !named.some((l) => pkgLine.test(l)) || !named.some((l) => productLine.test(l))) {
    problems.push('the Package.swift of a build with adverts does not add the advertising plugin as one package and one product')
  }
  // a list's last entry has no comma, so commas at line ends are left out of the comparison
  const norm = (t) => t.split('\n').filter((l) => !l.includes(AD_PLUGIN_NAME)).map((l) => l.replace(/,\s*$/, ''))
  if (norm(generated).join('\n') !== norm(committed).join('\n')) problems.push('cap sync changed the committed Package.swift beyond adding the advertising plugin')
  return problems
}

/** The pins of one or more Package.resolved files (formats 1 to 3), as { identity, url, version }. */
export function resolvedPins(texts) {
  const out = []
  for (const t of texts) {
    const j = JSON.parse(t)
    const pins = j.pins ?? j.object?.pins ?? []
    for (const p of pins) {
      const url = p.location ?? p.repositoryURL ?? ''
      // SwiftPM's identity is the last part of the address (format 1 named packages by their own name instead)
      const identity = (p.identity ?? (url !== '' ? url.split('/').pop() : p.package) ?? '').replace(/\.git$/, '').toLowerCase()
      out.push({ identity, url, version: p.state?.version ?? null })
    }
  }
  return out
}

/** True when AppDelegate.swift switches the kit's coarse location off at launch (see the file). */
export function appDelegateSwitchesOff(swift) {
  const code = swift.replace(/\/\/.*$/gm, '')
  const launch = /func application\(_ application: UIApplication, didFinishLaunchingWithOptions[\s\S]*?\{([\s\S]*?)return true/.exec(code)
  return (
    launch !== null &&
    /AdsKitLocation\.switchOff\(\)/.test(launch[1]) &&
    code.includes(`"${SWITCH_PROPERTY}"`) &&
    code.includes(`"set${SWITCH_PROPERTY[0].toUpperCase()}${SWITCH_PROPERTY.slice(1)}:"`) &&
    /setValue\(false, forKey:/.test(code)
  )
}

/**
 * The Swift packages Xcode resolved. With adverts: Google's kit is there, at KIT_SWITCH_SINCE or later, and the app
 * switches its coarse location off at launch; an older kit, or a newer one without the switch, fails the build. Without
 * adverts: no package of the kit, its consent kit or the plugin's engine.
 */
export function resolvedProblems(texts, ads, appDelegate) {
  const pins = resolvedPins(texts)
  const kit = pins.find((p) => p.identity === KIT_PKG)
  const kinds = pins.filter((p) => p.identity === KIT_PKG || p.identity === UMP_PKG || p.url.includes(ENGINE_URL))
  if (!ads) return kinds.map((p) => `a build without adverts resolved ${p.identity} ${p.version ?? ''}`.trim())
  if (texts.length === 0) return ['no Package.resolved was found: which kit the build has cannot be told']
  if (!kit) return ['a build with adverts did not resolve Google\'s kit']
  if (kit.version === null || compareVersions(kit.version, KIT_SWITCH_SINCE) < 0) {
    return [`Google's kit ${kit.version ?? '(no version)'} has no switch for its own coarse location collection; a build with adverts needs ${KIT_SWITCH_SINCE} or later (scripts/app/ios-ads.mjs pin-kit)`]
  }
  if (!appDelegateSwitchesOff(appDelegate)) return [`Google's kit ${kit.version} collects the phone's coarse location unless the app switches it off: AppDelegate.swift must call AdsKitLocation.switchOff() at launch`]
  return []
}

/** Every file and folder inside a built .app, relative to it. */
export function listApp(dir) {
  const out = []
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const f = join(d, name)
      out.push(relative(dir, f))
      if (statSync(f).isDirectory()) walk(f)
    }
  }
  walk(dir)
  return out
}

/** The built app's Info.plist (as plutil gives it in JSON) and its files, for a build with adverts or without. */
export function builtAppProblems({ info, files, ads, appId, ids = skadnetworkIds() }) {
  const problems = []
  if ('NSUserTrackingUsageDescription' in info) problems.push('the built app asks for tracking (NSUserTrackingUsageDescription)')
  if (ads) {
    if (info.GADApplicationIdentifier !== appId) problems.push('the built app\'s Info.plist does not name the AdMob application id this build was given')
    const got = Array.isArray(info.SKAdNetworkItems) ? info.SKAdNetworkItems.map((d) => d?.SKAdNetworkIdentifier) : []
    if (JSON.stringify(got) !== JSON.stringify(ids)) problems.push('the built app\'s SKAdNetworkItems are not Google\'s list in mobile/ios/ads/skadnetwork.json')
  } else {
    for (const k of ['GADApplicationIdentifier', 'SKAdNetworkItems']) if (k in info) problems.push(`a build without adverts has ${k} in its Info.plist`)
    for (const f of files) if (/GoogleMobileAds|UserMessagingPlatform|AdMob/i.test(f)) problems.push(`a build without adverts carries ${f}`)
  }
  return problems
}

function arg(args, name) {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

function main(argv) {
  const [cmd, ...args] = argv
  const ads = args.includes('--ads')
  const say = (problems, ok) => {
    for (const p of problems) console.log(`PROBLEM: ${p}`)
    if (problems.length === 0 && ok) console.log(ok)
    return problems.length === 0 ? 0 : 1
  }
  if (cmd === 'decide') {
    const { ads: on, problems } = decideIosAds(arg(args, '--mode') ?? 'auto')
    if (problems.length > 0) return say(problems)
    // for the job's environment: eval or append to $BASH_ENV
    console.log(`export IR_IOS_ADS=${on ? 1 : 0}`)
    console.error(on ? 'iPhone build: with adverts (both iOS AdMob ids given)' : 'iPhone build: without adverts')
    return 0
  }
  if (cmd === 'sample') {
    console.log(args[0] === 'banner' ? SAMPLE_IOS_BANNER_ID : SAMPLE_IOS_APP_ID)
    return 0
  }
  if (cmd === 'pin-kit') {
    const dir = args[0]
    const file = join(dir, 'Package.swift')
    const version = loadJson(join(dir, 'package.json')).version
    writeFileSync(file, pinKit(readFileSync(file, 'utf8'), version))
    console.log(`the advertising plugin ${version} now asks for Google's kit ${KIT_VERSION}`)
    return 0
  }
  if (cmd === 'info-plist') {
    const appId = (arg(args, '--app-id') ?? '').trim()
    writeFileSync(args[0], withAdsInfoPlist(readFileSync(args[0], 'utf8'), appId))
    console.log(`Info.plist: Google's application id and ${skadnetworkIds().length} SKAdNetwork identifiers added`)
    return 0
  }
  if (cmd === 'privacy') {
    writeFileSync(args[0], withAdsPrivacyManifest(readFileSync(args[0], 'utf8')))
    console.log('PrivacyInfo.xcprivacy: what Google\'s kit collects added')
    return 0
  }
  if (cmd === 'check-package') {
    return say(packageProblems(readFileSync(args[0], 'utf8'), readFileSync(args[1], 'utf8'), ads), `Package.swift: as expected for a build ${ads ? 'with' : 'without'} adverts`)
  }
  if (cmd === 'check-resolved') {
    const files = args.filter((a) => !a.startsWith('--') && existsSync(a))
    const pins = resolvedPins(files.map((f) => readFileSync(f, 'utf8')))
    for (const p of pins) console.log(`resolved: ${p.identity} ${p.version ?? '(branch or revision)'}`)
    return say(resolvedProblems(files.map((f) => readFileSync(f, 'utf8')), ads, readFileSync(APP_DELEGATE, 'utf8')), `Swift packages: as expected for a build ${ads ? 'with' : 'without'} adverts`)
  }
  if (cmd === 'check-app') {
    const [app, infoJson] = args
    const info = loadJson(infoJson)
    const problems = builtAppProblems({ info, files: listApp(app), ads, appId: (arg(args, '--app-id') ?? '').trim() })
    return say(problems, `the built app: as expected for a build ${ads ? 'with' : 'without'} adverts`)
  }
  console.log('usage: ios-ads.mjs decide --mode auto|on|off | sample app|banner | pin-kit <plugin dir> | info-plist <Info.plist> --app-id <id> | privacy <PrivacyInfo.xcprivacy> | check-package <committed> <generated> [--ads] | check-resolved [--ads] <Package.resolved...> | check-app <App.app> <Info.json> [--ads --app-id <id>]')
  return 2
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exit(main(process.argv.slice(2)))
  } catch (e) {
    console.log(`PROBLEM: ${e instanceof Error ? e.message : String(e)}`)
    process.exit(1)
  }
}
