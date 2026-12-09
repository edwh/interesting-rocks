// ST-MANIFEST-nn: the merged-manifest check, run on a good manifest and on one broken in each way (alerts.md 11, 14).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkManifest, componentsOf } from './check-merged-manifest.mjs'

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
