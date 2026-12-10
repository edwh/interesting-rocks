import assert from 'node:assert/strict'
import { test } from 'node:test'
import { consentFromLog } from './adconsent.mjs'

// Lines as the debug build of 4b6465d wrote them on emulator-5580 (logcat -v epoch, 9 December 2026), shortened.
const FIRST_START = [
  '1765319496.406  11646 11646 V Capacitor/Plugin: To native (Capacitor plugin): callbackId: 31754944, pluginId: AdMob, methodName: requestConsentInfo',
  '1765319497.269  11646 11646 I Capacitor/Console: File:  - Line 333 - Msg: {"status":"REQUIRED","isConsentFormAvailable":true,"canRequestAds":false,"privacyOptionsRequirementStatus":"REQUIRED"}',
  '1765319497.288  11646 11646 V Capacitor/Plugin: To native (Capacitor plugin): callbackId: 31754946, pluginId: AdMob, methodName: showConsentForm',
  '1765319507.827  11646 11646 I Capacitor/Console: File:  - Line 333 - Msg: {"status":"OBTAINED","canRequestAds":true,"privacyOptionsRequirementStatus":"REQUIRED"}',
  '1765319507.834  11646 11646 V Capacitor/Plugin: To native (Capacitor plugin): callbackId: 31754948, pluginId: AdMob, methodName: initialize',
].join('\n')

test('ST-EMAD-01 a first start in the UK is read as: the kit asked, the answer REQUIRED, the form shown, then OBTAINED [REQ-15]', () => {
  const c = consentFromLog(FIRST_START)
  assert.deepEqual(c, { asked: true, status: 'OBTAINED', formShown: true, statuses: ['REQUIRED', 'OBTAINED'] })
})

test('ST-EMAD-02 only lines at or after the start count, so a form of an earlier start is not taken for this one [REQ-15]', () => {
  const later = '1765319600.100  1 1 V Capacitor/Plugin: To native (Capacitor plugin): callbackId: 1, pluginId: AdMob, methodName: requestConsentInfo\n' +
    '1765319600.900  1 1 I Capacitor/Console: File:  - Line 333 - Msg: {"status":"OBTAINED","canRequestAds":true,"privacyOptionsRequirementStatus":"REQUIRED"}'
  const c = consentFromLog(`${FIRST_START}\n${later}`, 1765319600_000)
  assert.deepEqual(c, { asked: true, status: 'OBTAINED', formShown: false, statuses: ['OBTAINED'] })
  assert.deepEqual(consentFromLog(FIRST_START, 1765319600_000), { asked: false, status: null, formShown: false, statuses: [] })
})

test('ST-EMAD-03 other plugins\' calls and other console lines are not consent [REQ-15]', () => {
  const noise = [
    '1765319496.000  1 1 V Capacitor/Plugin: To native (Capacitor plugin): callbackId: 2, pluginId: IrAlerts, methodName: showConsentForm',
    '1765319496.100  1 1 I Capacitor/Console: File:  - Line 9 - Msg: IR_BEACON {"name":"app-ready","t":1234}',
    'not a log line',
  ].join('\n')
  assert.deepEqual(consentFromLog(noise), { asked: false, status: null, formShown: false, statuses: [] })
})
