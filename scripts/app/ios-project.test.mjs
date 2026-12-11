// The iPhone project (decision I-22, docs/app/ios-release.md): its identity, version, words, encryption declaration
// and privacy manifest are what the repository says they are. Nothing here can build the project (this is not a Mac);
// these checks read the files Xcode will read.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { versionCode } from '../../mobile/build-info.mjs'
import { settingValues, versionProblems, withVersion } from './ios-version.mjs'
import { parsePlist, writePlist } from './plist.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const IOS = path.join(ROOT, 'mobile/ios')
const APP = path.join(IOS, 'App/App')
const read = (p) => fs.readFileSync(p, 'utf8')
const identity = JSON.parse(read(path.join(ROOT, 'mobile/app-identity.json')))
const catalogue = JSON.parse(read(path.join(ROOT, 'core/text/en-GB.json')))
const VERSION = read(path.join(ROOT, 'VERSION')).trim()
const pbx = read(path.join(IOS, 'App/App.xcodeproj/project.pbxproj'))


/** The build settings of the App target's configuration `name` (Debug or Release). */
function appConfig(name) {
  const list = /\/\* Build configuration list for PBXNativeTarget "App" \*\/ = \{[\s\S]*?buildConfigurations = \(([\s\S]*?)\);/.exec(pbx)
  assert.ok(list, 'the App target has a configuration list')
  const id = new RegExp(`(\\w{24}) /\\* ${name} \\*/`).exec(list[1])?.[1]
  assert.ok(id, `the App target has a ${name} configuration`)
  const block = new RegExp(`${id} /\\* ${name} \\*/ = \\{[\\s\\S]*?buildSettings = \\{([\\s\\S]*?)\\n\\t\\t\\t\\};`).exec(pbx)?.[1]
  assert.ok(block)
  const out = {}
  for (const m of block.matchAll(/^\s*([A-Z_]+) = "?([^";]*)"?;$/gm)) out[m[1]] = m[2]
  return out
}

test('IOS-PROJ-01 the bundle id is the Android package, the version and build number come from VERSION as on Android, and the app is for iPhone and iPad [REQ-20]', () => {
  assert.equal(identity.appId, 'io.github.edwh.interestingrocks')
  for (const name of ['Debug', 'Release']) {
    const c = appConfig(name)
    assert.equal(c.PRODUCT_BUNDLE_IDENTIFIER, identity.appId, name)
    assert.equal(c.MARKETING_VERSION, VERSION, `${name}: run node scripts/app/ios-version.mjs`)
    assert.equal(c.CURRENT_PROJECT_VERSION, String(versionCode(VERSION)), `${name}: run node scripts/app/ios-version.mjs`)
    assert.equal(String(c.TARGETED_DEVICE_FAMILY).replace(/"/g, ''), '1,2', `${name}: iPhone and iPad (decision I-37)`)
    assert.equal(c.IPHONEOS_DEPLOYMENT_TARGET, '15.0', `${name}: Capacitor 8's floor`)
  }
  assert.deepEqual(versionProblems(pbx, VERSION), [])
})

test('IOS-PROJ-02 a release is signed by hand with the App Store profile (as the owner\'s other app), and no Apple team id is in the public project [REQ-20]', () => {
  const r = appConfig('Release')
  assert.equal(r.CODE_SIGN_STYLE, 'Manual')
  assert.equal(r.CODE_SIGN_IDENTITY, 'Apple Distribution')
  assert.equal(r.PROVISIONING_PROFILE_SPECIFIER, 'Interesting Rocks App Store')
  assert.equal(appConfig('Debug').CODE_SIGN_STYLE, 'Automatic')
  // the team comes from the CircleCI context at archive time (DEVELOPMENT_TEAM=$APPLE_TEAM_ID)
  assert.doesNotMatch(pbx, /DEVELOPMENT_TEAM/)
  const exportOptions = parsePlist(read(path.join(IOS, 'ExportOptions.plist')))
  assert.ok(!('teamID' in exportOptions), 'ExportOptions.plist has no team id; the job adds it')
  assert.deepEqual(exportOptions.provisioningProfiles, { [identity.appId]: 'Interesting Rocks App Store' })
  assert.equal(exportOptions.method, 'app-store-connect')
  assert.equal(exportOptions.destination, 'upload')
  assert.equal(exportOptions.signingStyle, 'manual')
})

test('IOS-PROJ-09 the emailed sign-in link opens the app: the entitlements name the server\'s host as an associated domain and nothing else, both configurations sign with them, and a link the system hands over reaches Capacitor [REQ-07][REQ-20]', () => {
  // The host is the one the release talks to and whose /.well-known/apple-app-site-association names this app
  // (decision I-39): the website's own, as in app-identity.json.
  const host = new URL(identity.websiteUrl).host
  const entitlements = parsePlist(read(path.join(APP, 'App.entitlements')))
  assert.deepEqual(entitlements, { 'com.apple.developer.associated-domains': [`applinks:${host}`] })
  for (const name of ['Debug', 'Release']) assert.equal(appConfig(name).CODE_SIGN_ENTITLEMENTS, 'App/App.entitlements', name)
  // A link opened while the app runs comes to the scene as a continued web activity; one that starts the app comes in
  // the connection options. Both go to Capacitor, whose App plugin tells the web side (appUrlOpen, getLaunchUrl).
  const scene = read(path.join(APP, 'SceneDelegate.swift'))
  assert.match(scene, /func scene\(_ scene: UIScene, continue userActivity: NSUserActivity\) \{\s*SceneDelegateProxy\.shared\.scene\(scene, continue: userActivity\)/)
  assert.match(scene, /SceneDelegateProxy\.shared\.scene\(scene, willConnectTo: session, options: connectionOptions\)/)
})

test('IOS-PROJ-03 ios-version.mjs writes VERSION into every configuration and its check finds a stale one', () => {
  const stale = withVersion(pbx, '1.2.3')
  assert.deepEqual(settingValues(stale, 'MARKETING_VERSION'), ['1.2.3', '1.2.3'])
  assert.deepEqual(settingValues(stale, 'CURRENT_PROJECT_VERSION'), ['1020300', '1020300'])
  assert.equal(versionProblems(stale, VERSION).length, 4)
  assert.equal(withVersion(stale, VERSION), pbx)
})

test('IOS-PROJ-04 Info.plist: the name, the location reason in the catalogue\'s words, only standard encryption, and nothing asked that the first build does not use [REQ-20][REQ-14]', () => {
  const info = parsePlist(read(path.join(APP, 'Info.plist')))
  assert.equal(info.CFBundleDisplayName, identity.name)
  assert.equal(info.CFBundleIdentifier, '$(PRODUCT_BUNDLE_IDENTIFIER)')
  assert.equal(info.CFBundleShortVersionString, '$(MARKETING_VERSION)')
  assert.equal(info.CFBundleVersion, '$(CURRENT_PROJECT_VERSION)')
  assert.equal(info.NSLocationWhenInUseUsageDescription, catalogue['ios.location_when_in_use'])
  // Apple requires this reason whenever the code can reach the "always" API (ITMS-90683); the app never asks for it
  assert.equal(info.NSLocationAlwaysAndWhenInUseUsageDescription, catalogue['ios.location_when_in_use'])
  assert.equal(info.ITSAppUsesNonExemptEncryption, false)
  assert.equal(info.UILaunchStoryboardName, 'LaunchScreen')
  // decision I-22: no background location, no notifications; the camera and photo reasons are IOS-PHOTO-01's
  for (const k of [
    'NSLocationAlwaysUsageDescription', 'NSUserTrackingUsageDescription',
    'NSMicrophoneUsageDescription', 'NSContactsUsageDescription', 'NSMotionUsageDescription', 'UIBackgroundModes',
    // the release talks to the live server over HTTPS only; a test build adds its own exception in CI
    'NSAppTransportSecurity',
    // Google's advertising kit (decision I-38): only the pipeline adds these, to the copy built with adverts
    'GADApplicationIdentifier', 'SKAdNetworkItems',
  ]) assert.ok(!(k in info), `Info.plist must not have ${k}`)
})

test('IOS-PHOTO-01 Info.plist holds the three purpose strings of photos.md section 13 in its words, and the iPhone build carries the camera plugin they are for [REQ-22]', () => {
  // The words are photos.md section 13's; the text catalogue has no key for them (only Info.plist shows them).
  const info = parsePlist(read(path.join(APP, 'Info.plist')))
  assert.equal(info.NSCameraUsageDescription, 'Interesting Rocks uses the camera only when you tap Take a photo, to add your photo of a place to your visit log.')
  assert.equal(info.NSPhotoLibraryUsageDescription, 'Interesting Rocks opens your photos only when you tap "Choose from your phone", so you can add one to your visit log.')
  assert.equal(info.NSPhotoLibraryAddUsageDescription, 'Interesting Rocks does not save photos to your library.')
  const pkg = read(path.join(IOS, 'App/CapApp-SPM/Package.swift'))
  assert.match(pkg, /\.package\(name: "CapacitorCamera", path: "\.\.\/\.\.\/\.\.\/node_modules\/@capacitor\/camera"\)/)
  assert.match(pkg, /\.product\(name: "CapacitorCamera", package: "CapacitorCamera"\)/)
})

test('IOS-PROJ-05 the privacy manifest is bundled and declares no tracking, the required-reason APIs of the plugins in use, and what the store declarations say is collected [REQ-20][REQ-14]', () => {
  assert.match(pbx, /PrivacyInfo\.xcprivacy in Resources \*\/,\n/, 'in the App target\'s resources')
  const p = parsePlist(read(path.join(APP, 'PrivacyInfo.xcprivacy')))
  assert.equal(p.NSPrivacyTracking, false)
  assert.deepEqual(p.NSPrivacyTrackingDomains, [])
  const apis = Object.fromEntries(p.NSPrivacyAccessedAPITypes.map((a) => [a.NSPrivacyAccessedAPIType, a.NSPrivacyAccessedAPITypeReasons]))
  assert.deepEqual(apis, {
    NSPrivacyAccessedAPICategoryUserDefaults: ['CA92.1'],
    NSPrivacyAccessedAPICategoryFileTimestamp: ['C617.1'],
  })
  const collected = Object.fromEntries(p.NSPrivacyCollectedDataTypes.map((d) => [d.NSPrivacyCollectedDataType.replace('NSPrivacyCollectedDataType', ''), d]))
  // Name and PhotosorVideos since photos from people (decision I-29): the name a person is credited with, and the photos they send
  assert.deepEqual(Object.keys(collected).sort(), ['CoarseLocation', 'DeviceID', 'EmailAddress', 'Name', 'OtherUserContent', 'PhotosorVideos', 'PreciseLocation', 'SearchHistory', 'UserID'])
  for (const [name, d] of Object.entries(collected)) {
    assert.equal(d.NSPrivacyCollectedDataTypeTracking, false, name)
    assert.deepEqual(d.NSPrivacyCollectedDataTypePurposes, ['NSPrivacyCollectedDataTypePurposeAppFunctionality'], name)
  }
  // linked to the person: what our server keeps with an account or a device; not: what third parties see in passing
  assert.deepEqual(Object.keys(collected).filter((k) => collected[k].NSPrivacyCollectedDataTypeLinked).sort(), ['DeviceID', 'EmailAddress', 'Name', 'OtherUserContent', 'PhotosorVideos', 'PreciseLocation', 'UserID'])
  // the plugins whose required-reason APIs are declared above are the ones the iPhone build carries
  const pkg = read(path.join(IOS, 'App/CapApp-SPM/Package.swift'))
  for (const plugin of ['CapacitorPreferences', 'CapacitorFilesystem']) assert.match(pkg, new RegExp(`name: "${plugin}"`))
})

test('IOS-PROJ-06 the iPhone build carries no plugin of ours (they are Android only, I-22) and no push or tracking package', () => {
  const pkg = read(path.join(IOS, 'App/CapApp-SPM/Package.swift'))
  assert.doesNotMatch(pkg, /IrAlerts|IrData|ir-alerts|ir-data/i)
  assert.doesNotMatch(pkg, /push-notifications|PushNotifications|Firebase|Sentry|Analytics/i)
  assert.match(pkg, /capacitor-swift-pm\.git", exact: "8\.6\.0"/, 'the native Capacitor is the version pinned in mobile/package.json')
  const mobilePkg = JSON.parse(read(path.join(ROOT, 'mobile/package.json')))
  assert.equal(mobilePkg.dependencies['@capacitor/ios'], mobilePkg.dependencies['@capacitor/core'])
  assert.equal(mobilePkg.dependencies['@capacitor/ios'], '8.6.0')
})

test('IOS-PROJ-07 the plist reader reads what it is given', () => {
  const v = parsePlist('<?xml version="1.0"?><plist version="1.0"><!-- c --><dict><key>a</key><string>x &amp; y</string><key>b</key><false/><key>c</key><array><integer>3</integer><dict/></array><key>d</key><string/></dict></plist>')
  assert.deepEqual(v, { a: 'x & y', b: false, c: [3, {}], d: '' })
  assert.throws(() => parsePlist('<plist><dict><key>a</key><string>x</dict></plist>'), /plist:/)
})

test('IOS-PROJ-08 the plist writer writes what the reader reads back, for every plist of the project', () => {
  for (const f of [path.join(APP, 'Info.plist'), path.join(APP, 'PrivacyInfo.xcprivacy'), path.join(IOS, 'ExportOptions.plist')]) {
    const v = parsePlist(read(f))
    assert.deepEqual(parsePlist(writePlist(v)), v, f)
  }
  const odd = { 'a<b': 'x & "y" <z>', n: 3, r: 1.5, t: true, e: [], d: {} }
  assert.deepEqual(parsePlist(writePlist(odd)), odd)
  assert.throws(() => writePlist({ x: null }), /cannot write null/)
})
