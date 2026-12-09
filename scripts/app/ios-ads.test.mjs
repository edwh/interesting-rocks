// ST-IOSADS-nn: Google's adverts in the iPhone and iPad app (decision I-38, docs/app/ads-release.md). Nothing here can
// build the app; these check what the CircleCI job's steps do to the files Xcode reads, and what they refuse. Only
// Google's published sample ids and made-up strings appear: no real id is ever committed.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { readBuildInfo } from '../../mobile/build-info.mjs'
import {
  APP_DELEGATE,
  KIT_SWITCH_SINCE,
  KIT_VERSION,
  PLUGIN_KIT_PIN,
  PLUGIN_VERSION,
  SAMPLE_IOS_APP_ID,
  SAMPLE_IOS_BANNER_ID,
  SWITCH_PROPERTY,
  appDelegateSwitchesOff,
  builtAppProblems,
  checkIosAdIds,
  compareVersions,
  decideIosAds,
  packageProblems,
  pinKit,
  resolvedPins,
  resolvedProblems,
  skadnetworkIds,
  withAdsInfoPlist,
  withAdsPrivacyManifest,
} from './ios-ads.mjs'
import { parsePlist } from './plist.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const SCRIPT = fileURLToPath(new URL('./ios-ads.mjs', import.meta.url))
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8')
const INFO = read('mobile/ios/App/App/Info.plist')
const PRIVACY = read('mobile/ios/App/App/PrivacyInfo.xcprivacy')
const PACKAGE = read('mobile/ios/App/CapApp-SPM/Package.swift')
const DELEGATE = fs.readFileSync(APP_DELEGATE, 'utf8')
const PLUGIN_DIR = path.join(ROOT, 'mobile/node_modules/@capacitor-community/admob')

// Well formed, of one made-up publisher (sixteen 7s) and of another (sixteen 8s): shapes only, not ids of anyone's.
const APP = `ca-app-pub-${'7'.repeat(16)}~${'3'.repeat(10)}`
const UNIT = `ca-app-pub-${'7'.repeat(16)}/${'4'.repeat(10)}`
const OTHER_UNIT = `ca-app-pub-${'8'.repeat(16)}/${'4'.repeat(10)}`
const ids = (env) => checkIosAdIds(env).problems.join('\n')

test('ST-IOSADS-01 the iPhone app\'s ids: neither is a build without adverts, both well formed and of one publisher a build with them [REQ-18][REQ-20]', () => {
  assert.deepEqual(checkIosAdIds({}), { on: false, problems: [] })
  assert.deepEqual(checkIosAdIds({ IR_ADMOB_IOS_APP_ID: ' ', IR_ADMOB_IOS_BANNER_ID: '' }), { on: false, problems: [] })
  assert.deepEqual(checkIosAdIds({ IR_ADMOB_IOS_APP_ID: APP, IR_ADMOB_IOS_BANNER_ID: ` ${UNIT} ` }), { on: true, problems: [] })
  // Android's ids are not the iPhone's: given alone they make no iPhone build with adverts
  assert.deepEqual(checkIosAdIds({ IR_ADMOB_APP_ID: APP, IR_ADMOB_BANNER_ID: UNIT }), { on: false, problems: [] })
})

test('ST-IOSADS-02 one without the other, the wrong shape, two publishers, any of Google\'s sample ids and the Android app\'s id are refused [REQ-18][REQ-20]', () => {
  assert.match(ids({ IR_ADMOB_IOS_APP_ID: APP }), /both or neither/)
  assert.match(ids({ IR_ADMOB_IOS_BANNER_ID: UNIT }), /both or neither/)
  assert.match(ids({ IR_ADMOB_IOS_APP_ID: UNIT, IR_ADMOB_IOS_BANNER_ID: APP }), /not an AdMob application id[\s\S]*not an AdMob ad unit id/)
  assert.match(ids({ IR_ADMOB_IOS_APP_ID: APP, IR_ADMOB_IOS_BANNER_ID: OTHER_UNIT }), /different publishers/)
  assert.match(ids({ IR_ADMOB_IOS_APP_ID: SAMPLE_IOS_APP_ID, IR_ADMOB_IOS_BANNER_ID: SAMPLE_IOS_BANNER_ID }), /sample/)
  assert.match(ids({ IR_ADMOB_IOS_APP_ID: APP, IR_ADMOB_IOS_BANNER_ID: 'ca-app-pub-3940256099942544/2934735716' }), /sample/)
  assert.match(ids({ IR_ADMOB_IOS_APP_ID: APP, IR_ADMOB_IOS_BANNER_ID: UNIT, IR_ADMOB_APP_ID: APP }), /Android app's id/)
  assert.equal(checkIosAdIds({ IR_ADMOB_IOS_APP_ID: APP, IR_ADMOB_IOS_BANNER_ID: OTHER_UNIT }).on, false)
})

test('ST-IOSADS-03 the pipeline\'s ios_ads: auto follows the ids, on needs them, off never has adverts, and wrong ids stop the build unless off [REQ-18][REQ-20]', () => {
  const both = { IR_ADMOB_IOS_APP_ID: APP, IR_ADMOB_IOS_BANNER_ID: UNIT }
  assert.deepEqual(decideIosAds('auto', both), { ads: true, problems: [] })
  assert.deepEqual(decideIosAds('auto', {}), { ads: false, problems: [] })
  assert.deepEqual(decideIosAds('on', both), { ads: true, problems: [] })
  assert.match(decideIosAds('on', {}).problems.join('\n'), /no IR_ADMOB_IOS_APP_ID/)
  assert.deepEqual(decideIosAds('off', both), { ads: false, problems: [] })
  assert.deepEqual(decideIosAds('off', { IR_ADMOB_IOS_APP_ID: APP }), { ads: false, problems: [] })
  assert.match(decideIosAds('auto', { IR_ADMOB_IOS_APP_ID: APP }).problems.join('\n'), /both or neither/)
  assert.match(decideIosAds('maybe', both).problems.join('\n'), /ios_ads must be one of auto, on, off/)
})

test('ST-IOSADS-04 the command says which build it is for the job\'s environment, never prints an id, and stops on a problem [REQ-18][REQ-20]', () => {
  const run = (args, env) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } })
  const on = run(['decide', '--mode', 'auto'], { IR_ADMOB_IOS_APP_ID: APP, IR_ADMOB_IOS_BANNER_ID: UNIT })
  assert.equal(on.status, 0)
  assert.equal(on.stdout, 'export IR_IOS_ADS=1\n')
  assert.doesNotMatch(on.stdout + on.stderr, /7777/)
  assert.equal(run(['decide', '--mode', 'auto'], {}).stdout, 'export IR_IOS_ADS=0\n')
  assert.equal(run(['decide', '--mode', 'off'], { IR_ADMOB_IOS_APP_ID: APP, IR_ADMOB_IOS_BANNER_ID: UNIT }).stdout, 'export IR_IOS_ADS=0\n')
  const bad = run(['decide', '--mode', 'on'], {})
  assert.equal(bad.status, 1)
  assert.match(bad.stdout, /^PROBLEM: /)
  assert.doesNotMatch(bad.stdout, /export/)
  assert.equal(run(['sample', 'app'], {}).stdout.trim(), SAMPLE_IOS_APP_ID)
  assert.equal(run(['sample', 'banner'], {}).stdout.trim(), SAMPLE_IOS_BANNER_ID)
})

test('ST-IOSADS-05 Google\'s iOS sample ids are the published ones, the banner the anchored adaptive test unit; the web build asks for the iPhone\'s own unit in a release and the test unit otherwise [REQ-18][REQ-20]', () => {
  assert.equal(SAMPLE_IOS_APP_ID, 'ca-app-pub-3940256099942544~1458002511')
  assert.equal(SAMPLE_IOS_BANNER_ID, 'ca-app-pub-3940256099942544/2435281174')
  assert.equal(readBuildInfo({ IR_BUILD: 'release' }).adBannerUnitIos, '')
  assert.equal(readBuildInfo({ IR_BUILD: 'release', IR_ADMOB_IOS_BANNER_ID: ` ${UNIT} ` }).adBannerUnitIos, UNIT)
  // the simulator's web build in CircleCI: a release given the test unit
  assert.equal(readBuildInfo({ IR_BUILD: 'release', IR_ADMOB_IOS_BANNER_ID: SAMPLE_IOS_BANNER_ID }).adBannerUnitIos, SAMPLE_IOS_BANNER_ID)
  assert.equal(readBuildInfo({ IR_BUILD: 'debug', IR_ADMOB_IOS_BANNER_ID: UNIT }).adBannerUnitIos, SAMPLE_IOS_BANNER_ID)
  assert.equal(readBuildInfo({ IR_BUILD: 'e2e' }).adBannerUnitIos, SAMPLE_IOS_BANNER_ID)
  // the two platforms never share a unit
  assert.equal(readBuildInfo({ IR_BUILD: 'release', IR_ADMOB_IOS_BANNER_ID: UNIT }).adBannerUnit, '')
})

test('ST-IOSADS-06 the plugin\'s pin of Google\'s kit: 13.11.0 in the plugin as installed, lifted to the kit with the location switch and nothing else changed; another plugin or pin is refused [REQ-18][REQ-20]', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'package.json'), 'utf8'))
  assert.equal(pkg.version, PLUGIN_VERSION, 'the plugin installed is the one this was written for')
  const swift = fs.readFileSync(path.join(PLUGIN_DIR, 'Package.swift'), 'utf8')
  assert.match(swift, new RegExp(`swift-package-manager-google-mobile-ads\\.git", exact: "${PLUGIN_KIT_PIN.replace(/\./g, '\\.')}"`))
  const lifted = pinKit(swift, PLUGIN_VERSION)
  assert.ok(compareVersions(KIT_VERSION, KIT_SWITCH_SINCE) >= 0)
  assert.match(lifted, new RegExp(`swift-package-manager-google-mobile-ads\\.git", exact: "${KIT_VERSION.replace(/\./g, '\\.')}"`))
  const diff = swift.split('\n').filter((l, i) => l !== lifted.split('\n')[i])
  assert.equal(diff.length, 1, 'one line changes')
  assert.equal(pinKit(lifted, PLUGIN_VERSION), lifted, 'a second run changes nothing')
  assert.throws(() => pinKit(swift, '9.0.0'), /not 8\.5\.1/)
  assert.throws(() => pinKit(swift.replace('exact: "13.11.0"', 'exact: "13.10.0"'), PLUGIN_VERSION), /not 13\.11\.0/)
  assert.throws(() => pinKit(swift.replace(/\.package\(url: "https:\/\/github\.com\/googleads\/swift-package-manager-google-mobile-ads[^\n]*/, ''), PLUGIN_VERSION), /0 times/)
})

test('ST-IOSADS-07 Google\'s SKAdNetwork list is kept in one file with where and when it was read: 50 identifiers, Google\'s first, none twice [REQ-18][REQ-20]', () => {
  const j = JSON.parse(read('mobile/ios/ads/skadnetwork.json'))
  assert.equal(j.source, 'https://developers.google.com/admob/ios/quick-start')
  assert.match(j.read, /^\d{4}-\d{2}-\d{2}$/)
  const list = skadnetworkIds()
  assert.equal(list.length, 50)
  assert.equal(list[0], 'cstr6suwn9.skadnetwork')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skan-'))
  const bad = path.join(dir, 'bad.json')
  fs.writeFileSync(bad, JSON.stringify({ identifiers: ['cstr6suwn9.skadnetwork', 'cstr6suwn9.skadnetwork'] }))
  assert.throws(() => skadnetworkIds(bad), /twice/)
  fs.writeFileSync(bad, JSON.stringify({ identifiers: ['4fzdc2evr5.skadnetwork', 'cstr6suwn9.skadnetwork'] }))
  assert.throws(() => skadnetworkIds(bad), /not first/)
  fs.rmSync(dir, { recursive: true })
})

test('ST-IOSADS-08 Info.plist of a build with adverts: the committed one plus Google\'s application id and SKAdNetwork list, nothing else, and still no tracking question [REQ-18][REQ-20]', () => {
  const before = parsePlist(INFO)
  const after = parsePlist(withAdsInfoPlist(INFO, SAMPLE_IOS_APP_ID))
  assert.equal(after.GADApplicationIdentifier, SAMPLE_IOS_APP_ID)
  assert.deepEqual(after.SKAdNetworkItems, skadnetworkIds().map((id) => ({ SKAdNetworkIdentifier: id })))
  const { GADApplicationIdentifier, SKAdNetworkItems, ...rest } = after
  assert.deepEqual(rest, before)
  assert.ok(!('NSUserTrackingUsageDescription' in after))
  assert.throws(() => withAdsInfoPlist(withAdsInfoPlist(INFO, APP), APP), /already has GADApplicationIdentifier/)
  assert.throws(() => withAdsInfoPlist(INFO, UNIT), /malformed/)
  const tracking = INFO.replace('</dict>\n</plist>', '<key>NSUserTrackingUsageDescription</key><string>x</string></dict>\n</plist>')
  assert.throws(() => withAdsInfoPlist(tracking, APP), /never does/)
})

test('ST-IOSADS-09 the privacy manifest of a build with adverts declares what Google\'s data-disclosure page says the kit collects, none of it for tracking; a build without adverts keeps the committed one [REQ-18][REQ-20][REQ-14]', () => {
  const kit = JSON.parse(read('mobile/ios/ads/privacy-kit.json'))
  assert.equal(kit.source, 'https://developers.google.com/admob/ios/privacy/data-disclosure')
  assert.deepEqual(kit.collected.map((k) => k.type.replace('NSPrivacyCollectedDataType', '')).sort(), ['AdvertisingData', 'CoarseLocation', 'CrashData', 'DeviceID', 'OtherDiagnosticData', 'PerformanceData', 'ProductInteraction'])
  const before = parsePlist(PRIVACY)
  const after = parsePlist(withAdsPrivacyManifest(PRIVACY))
  assert.equal(after.NSPrivacyTracking, false)
  assert.deepEqual(after.NSPrivacyTrackingDomains, [])
  assert.deepEqual(after.NSPrivacyAccessedAPITypes, before.NSPrivacyAccessedAPITypes)
  const by = Object.fromEntries(after.NSPrivacyCollectedDataTypes.map((d) => [d.NSPrivacyCollectedDataType.replace('NSPrivacyCollectedDataType', ''), d]))
  for (const d of Object.values(by)) assert.equal(d.NSPrivacyCollectedDataTypeTracking, false)
  // each type is declared once: the app's own coarse location (map tiles) and device id gain the kit's purposes
  assert.equal(after.NSPrivacyCollectedDataTypes.length, new Set(Object.keys(by)).size)
  // as docs/app/store/app-store.md section 7 answers App Privacy
  const ADS = ['NSPrivacyCollectedDataTypePurposeThirdPartyAdvertising', 'NSPrivacyCollectedDataTypePurposeDeveloperAdvertising', 'NSPrivacyCollectedDataTypePurposeAnalytics']
  assert.deepEqual(by.CoarseLocation.NSPrivacyCollectedDataTypePurposes, ['NSPrivacyCollectedDataTypePurposeAppFunctionality', ...ADS])
  assert.deepEqual(by.DeviceID.NSPrivacyCollectedDataTypePurposes, ['NSPrivacyCollectedDataTypePurposeAppFunctionality', ...ADS])
  assert.deepEqual(by.CrashData.NSPrivacyCollectedDataTypePurposes, ['NSPrivacyCollectedDataTypePurposeAnalytics'])
  for (const t of ['CoarseLocation', 'DeviceID', 'AdvertisingData', 'ProductInteraction']) assert.equal(by[t].NSPrivacyCollectedDataTypeLinked, true, t)
  for (const t of ['CrashData', 'PerformanceData', 'OtherDiagnosticData']) assert.equal(by[t].NSPrivacyCollectedDataTypeLinked, false, t)
  // what the app itself collects is all still there
  for (const d of before.NSPrivacyCollectedDataTypes) {
    const k = d.NSPrivacyCollectedDataType.replace('NSPrivacyCollectedDataType', '')
    for (const p of d.NSPrivacyCollectedDataTypePurposes) assert.ok(by[k].NSPrivacyCollectedDataTypePurposes.includes(p), k)
  }
  // the precise location stays the app's own (a report's fix): nothing of the kit's is precise
  assert.deepEqual(by.PreciseLocation, before.NSPrivacyCollectedDataTypes.find((d) => d.NSPrivacyCollectedDataType.endsWith('PreciseLocation')))
  assert.throws(() => withAdsPrivacyManifest(PRIVACY, { collected: [{ ...kit.collected[0], tracking: true }] }), /never used for tracking/)
})

/** Package.swift as cap sync writes it with the advertising plugin among the plugins (util/spm.js of the CLI). */
function withPlugin(committed, last = false) {
  const pkgLine = '        .package(name: "CapacitorCommunityAdmob", path: "../../../node_modules/@capacitor-community/admob")'
  const productLine = '                .product(name: "CapacitorCommunityAdmob", package: "CapacitorCommunityAdmob")'
  if (!last) {
    return committed
      .replace('exact: "8.6.0"),\n', `exact: "8.6.0"),\n${pkgLine},\n`)
      .replace('package: "capacitor-swift-pm"),\n                .product(name: "CapacitorCommunitySqlite"', `package: "capacitor-swift-pm"),\n${productLine},\n                .product(name: "CapacitorCommunitySqlite"`)
  }
  return committed
    .replace('capacitor-secure-storage-plugin")\n', `capacitor-secure-storage-plugin"),\n${pkgLine}\n`)
    .replace('package: "CapacitorSecureStoragePlugin")\n', `package: "CapacitorSecureStoragePlugin"),\n${productLine}\n`)
}

test('ST-IOSADS-10 what cap sync generates: without adverts exactly the committed Package.swift; with them only the plugin\'s package and product added, wherever they fall [REQ-18][REQ-20]', () => {
  assert.doesNotMatch(PACKAGE, /CapacitorCommunityAdmob|admob/i, 'the committed Package.swift never names the plugin')
  assert.deepEqual(packageProblems(PACKAGE, PACKAGE, false), [])
  for (const last of [false, true]) {
    const gen = withPlugin(PACKAGE, last)
    assert.notEqual(gen, PACKAGE)
    assert.deepEqual(packageProblems(PACKAGE, gen, true), [], `plugin last: ${last}`)
    assert.match(packageProblems(PACKAGE, gen, false).join('\n'), /names the advertising plugin/)
  }
  assert.match(packageProblems(PACKAGE, PACKAGE, true).join('\n'), /does not add the advertising plugin/)
  const more = withPlugin(PACKAGE).replace('exact: "8.6.0"', 'exact: "8.7.0"')
  assert.match(packageProblems(PACKAGE, more, true).join('\n'), /beyond adding/)
  assert.match(packageProblems(PACKAGE, PACKAGE.replace('8.6.0', '8.7.0'), false).join('\n'), /sync and commit it/)
})

const resolved = (pins) => JSON.stringify({ originHash: 'x', pins, version: 3 })
const pin = (identity, location, version) => ({ identity, kind: 'remoteSourceControl', location, state: { revision: 'abc', version } })
const KIT = (v) => pin('swift-package-manager-google-mobile-ads', 'https://github.com/googleads/swift-package-manager-google-mobile-ads.git', v)
const UMP = pin('swift-package-manager-google-user-messaging-platform', 'https://github.com/googleads/swift-package-manager-google-user-messaging-platform.git', '3.1.0')
const ENGINE = pin('engine', 'https://github.com/webview-native-ui/engine.git', '1.2.0')
const CAP = pin('capacitor-swift-pm', 'https://github.com/ionic-team/capacitor-swift-pm.git', '8.6.0')

test('ST-IOSADS-11 the Swift packages Xcode resolved: a build with adverts needs Google\'s kit at 13.12.0 or later and the app\'s switch; 13.11.0, a missing kit or a missing switch fail it [REQ-18][REQ-20][REQ-14]', () => {
  assert.deepEqual(resolvedProblems([resolved([CAP, KIT(KIT_VERSION), UMP, ENGINE])], true, DELEGATE), [])
  assert.deepEqual(resolvedProblems([resolved([CAP, KIT('13.12.0')])], true, DELEGATE), [])
  assert.match(resolvedProblems([resolved([CAP, KIT(PLUGIN_KIT_PIN)])], true, DELEGATE).join('\n'), /13\.11\.0 has no switch/)
  assert.match(resolvedProblems([resolved([CAP])], true, DELEGATE).join('\n'), /did not resolve Google's kit/)
  assert.match(resolvedProblems([], true, DELEGATE).join('\n'), /no Package\.resolved/)
  const noSwitch = DELEGATE.replace(/^\s*AdsKitLocation\.switchOff\(\)\n/m, '')
  assert.match(resolvedProblems([resolved([CAP, KIT(KIT_VERSION)])], true, noSwitch).join('\n'), /must call AdsKitLocation\.switchOff\(\)/)
  // format 1 of Package.resolved, as older Xcode wrote it
  const v1 = JSON.stringify({ object: { pins: [{ package: 'GoogleMobileAds', repositoryURL: 'https://github.com/googleads/swift-package-manager-google-mobile-ads.git', state: { version: '13.13.0' } }] }, version: 1 })
  assert.deepEqual(resolvedPins([v1]).map((p) => [p.identity, p.version]), [['swift-package-manager-google-mobile-ads', '13.13.0']])
})

test('ST-IOSADS-12 a build without adverts resolves no package of the kit, its consent kit or the plugin\'s engine [REQ-18][REQ-20]', () => {
  assert.deepEqual(resolvedProblems([resolved([CAP])], false, DELEGATE), [])
  assert.deepEqual(resolvedProblems([], false, DELEGATE), [])
  assert.equal(resolvedProblems([resolved([CAP, KIT('13.13.0'), UMP, ENGINE])], false, DELEGATE).length, 3)
})

test('ST-IOSADS-13 AppDelegate switches the kit\'s own coarse location off at launch, by the property Google names, and does nothing without the kit [REQ-18][REQ-20][REQ-14]', () => {
  assert.equal(SWITCH_PROPERTY, 'coarseLocationCollectionEnabled')
  assert.ok(appDelegateSwitchesOff(DELEGATE))
  // in the launch method, before it returns: before the web view exists, so before the kit can be started
  const launch = /didFinishLaunchingWithOptions[\s\S]*?return true/.exec(DELEGATE)[0]
  assert.match(launch, /AdsKitLocation\.switchOff\(\)/)
  assert.match(DELEGATE, /guard let kit: AnyClass = NSClassFromString\("GADMobileAds"\) else \{ return \}/)
  assert.match(DELEGATE, /responds\(to: NSSelectorFromString\("setCoarseLocationCollectionEnabled:"\)\)/)
  assert.match(DELEGATE, /NSLog\("IR ads: the advertising kit's own coarse location collection is %@", on \? "ON" : "off"\)/)
  assert.equal(appDelegateSwitchesOff(DELEGATE.replace('setValue(false, forKey:', 'setValue(true, forKey:')), false)
  assert.equal(appDelegateSwitchesOff(DELEGATE.replace(/^\s*AdsKitLocation\.switchOff\(\)$/m, '        // AdsKitLocation.switchOff()')), false)
  // the app itself never imports the kit or asks Apple's tracking question
  assert.doesNotMatch(DELEGATE, /import GoogleMobileAds|AppTrackingTransparency|requestTrackingAuthorization/)
})

test('ST-IOSADS-14 the built app: with adverts it names the id it was given and Google\'s list; without, no trace of the kit; never a tracking question [REQ-18][REQ-20]', () => {
  const list = skadnetworkIds()
  const info = parsePlist(withAdsInfoPlist(INFO, APP))
  assert.deepEqual(builtAppProblems({ info, files: ['App', 'Frameworks'], ads: true, appId: APP }), [])
  assert.match(builtAppProblems({ info, files: [], ads: true, appId: SAMPLE_IOS_APP_ID }).join('\n'), /does not name the AdMob application id/)
  assert.match(builtAppProblems({ info: { ...info, SKAdNetworkItems: [] }, files: [], ads: true, appId: APP }).join('\n'), /SKAdNetworkItems/)
  assert.match(builtAppProblems({ info: { ...info, NSUserTrackingUsageDescription: 'x' }, files: [], ads: true, appId: APP }).join('\n'), /asks for tracking/)
  const plain = parsePlist(INFO)
  assert.deepEqual(builtAppProblems({ info: plain, files: ['App', 'PrivacyInfo.xcprivacy'], ads: false, appId: '' }), [])
  assert.equal(builtAppProblems({ info, files: [], ads: false, appId: '' }).length, 2)
  assert.match(builtAppProblems({ info: plain, files: ['GoogleMobileAds_GoogleMobileAdsTarget.bundle'], ads: false, appId: '' }).join('\n'), /carries GoogleMobileAds/)
  assert.equal(list.length, 50)
})

test('ST-IOSADS-15 capacitor.config.ts: the advertising plugin is in the iPhone\'s plugin list only when IR_IOS_ADS is 1, and never in Android\'s [REQ-18][REQ-20]', () => {
  const mobile = path.join(ROOT, 'mobile')
  const ts = createRequire(path.join(mobile, 'package.json'))('typescript')
  const js = ts.transpileModule(fs.readFileSync(path.join(mobile, 'capacitor.config.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const load = (env) => {
    const module = { exports: {} }
    vm.runInNewContext(js, { module, exports: module.exports, require: createRequire(path.join(mobile, 'capacitor.config.js')), __dirname: mobile, process: { env } })
    return module.exports.default
  }
  const plain = load({})
  const ads = load({ IR_IOS_ADS: '1' })
  assert.ok(!plain.ios.includePlugins.includes('@capacitor-community/admob'))
  assert.ok(!plain.android.includePlugins.includes('@capacitor-community/admob'))
  assert.ok(ads.ios.includePlugins.includes('@capacitor-community/admob'))
  assert.ok(!ads.android.includePlugins.includes('@capacitor-community/admob'))
  // (copied out of the script's own realm to compare)
  assert.deepEqual([...ads.ios.includePlugins.filter((p) => p !== '@capacitor-community/admob')], [...plain.ios.includePlugins])
  assert.deepEqual([...ads.android.includePlugins], [...plain.android.includePlugins])
  assert.ok(!load({ IR_IOS_ADS: '0' }).ios.includePlugins.includes('@capacitor-community/admob'))
})
