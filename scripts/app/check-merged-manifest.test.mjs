// ST-MANIFEST-nn: the merged-manifest check, run on a good manifest and on one broken in each way (alerts.md 11, 14).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkAdsKit, checkManifest, componentsOf, expectedAdsAppId } from './check-merged-manifest.mjs'

const PKG = 'io.github.edwh.interestingrocks'

const permissions = (extra = '') => `
  <uses-permission android:name="android.permission.INTERNET" />
  <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
  <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
  <uses-permission android:name="android.permission.FOREGROUND_SERVICE_LOCATION" />${extra}`

const GOOD_RELEASE = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${PKG}">
  ${permissions()}
  <queries>
    <intent>
      <action android:name="android.intent.action.VIEW" />
      <data android:scheme="geo" />
    </intent>
  </queries>
  <application android:label="x">
    <activity android:name="${PKG}.MainActivity" android:exported="true">
      <intent-filter><action android:name="android.intent.action.MAIN" /></intent-filter>
    </activity>
    <service android:name="${PKG}.alerts.platform.ExploreService" android:exported="false" android:foregroundServiceType="location" android:stopWithTask="false" />
    <receiver android:name="${PKG}.alerts.platform.ActionReceiver" android:exported="false" />
    <receiver android:name="${PKG}.alerts.platform.BootReceiver" android:exported="false">
      <intent-filter><action android:name="android.intent.action.BOOT_COMPLETED" /></intent-filter>
    </receiver>
    <receiver android:name="androidx.profileinstaller.ProfileInstallReceiver" android:enabled="true" android:exported="true" android:permission="android.permission.DUMP">
      <intent-filter><action android:name="androidx.profileinstaller.action.INSTALL_PROFILE" /></intent-filter>
    </receiver>
  </application>
</manifest>`

const DEBUG_RECEIVER = `<receiver android:name="${PKG}.alerts.debug.DebugReceiver" android:exported="true" android:permission="android.permission.DUMP">
      <intent-filter><action android:name="${PKG}.alerts.debug.INJECT_FIX" /></intent-filter>
    </receiver>
  </application>`

const GOOD_DEBUG = GOOD_RELEASE.replace('</application>', DEBUG_RECEIVER)

const problems = (xml, variant) => checkManifest(xml, { variant })

test('ST-MANIFEST-01 the good release and debug manifests have no problems [REQ-12]', () => {
  assert.deepEqual(problems(GOOD_RELEASE, 'release'), [])
  assert.deepEqual(problems(GOOD_DEBUG, 'debug'), [])
})

test('ST-MANIFEST-02 componentsOf reads name, kind, exported, permission and foreground-service type, and an intent-filter without exported counts as exported [REQ-12]', () => {
  const rows = componentsOf(GOOD_DEBUG)
  const by = (n) => rows.find((r) => r.name.endsWith(n))
  assert.equal(by('ExploreService').kind, 'service')
  assert.equal(by('ExploreService').exported, false)
  assert.equal(by('ExploreService').foregroundServiceType, 'location')
  assert.equal(by('DebugReceiver').exported, true)
  assert.equal(by('DebugReceiver').permission, 'android.permission.DUMP')
  const open = componentsOf('<application><receiver android:name="a.B"><intent-filter><action android:name="x"/></intent-filter></receiver></application>')
  assert.equal(open[0].exported, true)
})

test('ST-MANIFEST-03 background location in any form is refused [REQ-12]', () => {
  const bad = GOOD_RELEASE.replace('</manifest>', '<uses-permission android:name="android.permission.ACCESS_BACKGROUND_LOCATION" /></manifest>')
  assert.match(problems(bad, 'release').join('\n'), /ACCESS_BACKGROUND_LOCATION/)
  const sdk23 = GOOD_DEBUG.replace('</manifest>', '<uses-permission-sdk-23 android:name="android.permission.ACCESS_BACKGROUND_LOCATION" /></manifest>')
  assert.match(problems(sdk23, 'debug').join('\n'), /ACCESS_BACKGROUND_LOCATION/)
})

test('ST-MANIFEST-04 a debug receiver in the release manifest is refused, and the debug one must be behind DUMP [REQ-12]', () => {
  assert.match(problems(GOOD_DEBUG, 'release').join('\n'), /DebugReceiver/)
  const open = GOOD_DEBUG.replace(' android:permission="android.permission.DUMP">\n      <intent-filter><action android:name="' + PKG + '.alerts.debug', '>\n      <intent-filter><action android:name="' + PKG + '.alerts.debug')
  assert.match(problems(open, 'debug').join('\n'), /DebugReceiver.*DUMP/)
})

test('ST-MANIFEST-05 a foreground-service type other than location, or none, is refused [REQ-12]', () => {
  const two = GOOD_RELEASE.replace('foregroundServiceType="location"', 'foregroundServiceType="location|microphone"')
  assert.match(problems(two, 'release').join('\n'), /foregroundServiceType/)
  const none = GOOD_RELEASE.replace(' android:foregroundServiceType="location"', '')
  assert.match(problems(none, 'release').join('\n'), /ExploreService.*foregroundServiceType/)
})

test('ST-MANIFEST-06 an exported component the design does not allow is refused [REQ-12]', () => {
  const bad = GOOD_RELEASE.replace('ActionReceiver" android:exported="false"', 'ActionReceiver" android:exported="true"')
  assert.match(problems(bad, 'release').join('\n'), /ActionReceiver.*exported/)
  const forgot = GOOD_RELEASE.replace(/<service[^>]*\/>/, '<service android:name="' + PKG + '.alerts.platform.ExploreService" android:foregroundServiceType="location"><intent-filter><action android:name="y"/></intent-filter></service>')
  assert.match(problems(forgot, 'release').join('\n'), /ExploreService.*exported/)
})

test('ST-MANIFEST-07 the geo queries entry, the location foreground-service permission and the service are required [REQ-12]', () => {
  assert.match(problems(GOOD_RELEASE.replace('android:scheme="geo"', 'android:scheme="http"'), 'release').join('\n'), /geo/)
  assert.match(problems(GOOD_RELEASE.replace('FOREGROUND_SERVICE_LOCATION', 'FOREGROUND_SERVICE_X'), 'release').join('\n'), /FOREGROUND_SERVICE_LOCATION/)
  assert.match(problems(GOOD_RELEASE.replace(/<service[^>]*\/>/, ''), 'release').join('\n'), /ExploreService/)
})

// The advertising kit (decision I-38): what Google's Mobile Ads kit merges into a manifest, as it does in this app's
// debug build. The application id here is Google's published sample id, never a real one.
const SAMPLE_APP = 'ca-app-pub-3940256099942544~3347511713'
const KIT = `<uses-permission android:name="com.google.android.gms.permission.AD_ID" />
  <uses-permission android:name="android.permission.ACCESS_ADSERVICES_ATTRIBUTION" />
  <uses-permission android:name="android.permission.ACCESS_ADSERVICES_AD_ID" />
  <application android:label="x">
    <meta-data android:name="com.google.android.gms.ads.APPLICATION_ID" android:value="${SAMPLE_APP}" />
    <activity android:name="com.google.android.gms.ads.AdActivity" android:exported="false" />
    <provider android:name="com.google.android.gms.ads.MobileAdsInitProvider" android:authorities="${PKG}.mobileadsinitprovider" android:exported="false" android:initOrder="100" />`
const WITH_KIT = GOOD_RELEASE.replace('<application android:label="x">', KIT)
const ads = (xml, expect) => checkAdsKit(xml, { variant: 'release', expect })

test('ST-MANIFEST-08 a release made without the AdMob ids carries nothing of the advertising kit: the manifest without it passes [REQ-18]', () => {
  assert.deepEqual(ads(GOOD_RELEASE, null), [])
  assert.deepEqual(checkManifest(WITH_KIT, { variant: 'release' }), [], 'the kit adds nothing the other rules refuse')
})

test('ST-MANIFEST-09 without the ids, each trace of the kit is refused: the advertising-ID permission, the ad-services permissions, the start-up provider, the application id, the kit\'s activity [REQ-18]', () => {
  const all = ads(WITH_KIT, null).join('\n')
  for (const what of ['AD_ID', 'ACCESS_ADSERVICES_ATTRIBUTION', 'MobileAdsInitProvider', 'APPLICATION_ID', 'AdActivity']) assert.match(all, new RegExp(what))
  const only = (frag) => GOOD_RELEASE.replace('</application>', `${frag}</application>`)
  assert.equal(ads(GOOD_RELEASE.replace('</manifest>', '<uses-permission android:name="com.google.android.gms.permission.AD_ID" /></manifest>'), null).length, 1)
  assert.equal(ads(only(`<provider android:name="com.google.android.gms.ads.MobileAdsInitProvider" android:authorities="a" android:exported="false" />`), null).length, 1)
  assert.equal(ads(only(`<meta-data android:name="com.google.android.gms.ads.APPLICATION_ID" android:value="${SAMPLE_APP}" />`), null).length, 1)
  // a comment that names the kit is not the kit
  assert.deepEqual(ads(GOOD_RELEASE.replace('</manifest>', '<!-- com.google.android.gms.permission.AD_ID --></manifest>'), null), [])
})

test('ST-MANIFEST-10 with the ids, the manifest names exactly the application id the build was given, once [REQ-18]', () => {
  assert.deepEqual(ads(WITH_KIT, SAMPLE_APP), [])
  assert.match(ads(WITH_KIT, 'THE-ID-GIVEN').join('\n'), /APPLICATION_ID.*THE-ID-GIVEN/)
  assert.match(ads(GOOD_RELEASE, SAMPLE_APP).join('\n'), /no AdMob application id/)
  const twice = WITH_KIT.replace('</application>', `<meta-data android:name="com.google.android.gms.ads.APPLICATION_ID" android:value="${SAMPLE_APP}" /></application>`)
  assert.match(ads(twice, SAMPLE_APP).join('\n'), /more than one/)
})

test('ST-MANIFEST-12 the WorkManager parts the kit brings may be exported only behind the system\'s own permission [REQ-12][REQ-18]', () => {
  const job = (perm) => `<service android:name="androidx.work.impl.background.systemjob.SystemJobService" android:exported="true"${perm} />`
  const diag = (perm) => `<receiver android:name="androidx.work.impl.diagnostics.DiagnosticsReceiver" android:exported="true"${perm}><intent-filter><action android:name="androidx.work.diagnostics.REQUEST_DIAGNOSTICS" /></intent-filter></receiver>`
  const add = (frag) => WITH_KIT.replace('</application>', `${frag}</application>`)
  assert.deepEqual(problems(add(job(' android:permission="android.permission.BIND_JOB_SERVICE"') + diag(' android:permission="android.permission.DUMP"')), 'release'), [])
  assert.match(problems(add(job('')), 'release').join('\n'), /SystemJobService is exported/)
  assert.match(problems(add(diag(' android:permission="android.permission.INTERNET"')), 'release').join('\n'), /DiagnosticsReceiver is exported/)
})

test('ST-MANIFEST-11 which kit each variant must have: debug always with Google\'s sample id, release only with IR_ADMOB_APP_ID [REQ-18]', () => {
  assert.equal(expectedAdsAppId('debug', {}), SAMPLE_APP)
  assert.equal(expectedAdsAppId('debug', { IR_ADMOB_APP_ID: 'THE-ID-GIVEN' }), SAMPLE_APP)
  assert.equal(expectedAdsAppId('release', {}), null)
  assert.equal(expectedAdsAppId('release', { IR_ADMOB_APP_ID: '  ' }), null)
  assert.equal(expectedAdsAppId('release', { IR_ADMOB_APP_ID: ' THE-ID-GIVEN ' }), 'THE-ID-GIVEN')
})
