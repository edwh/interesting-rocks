// Google's consent form in the scenarios. The debug build carries Google's advertising kit under Google's published
// sample ids (decision I-38, docs/app/ads-release.md), and in the UK, where this emulator is placed, Google's consent kit
// says a choice is required: the first time the map's advertisement slot is on the screen after a start with no choice
// stored (after the Welcome sheet and the offer of alerts), the app shows Google's form, "Welcome to Publisher Test Ads",
// over the map. It is a native window over the web view, so it takes the taps and the Back presses meant for the app
// (EM-ALERT-01, 06 and 07 and EM-BACK-01 failed so on 10 December 2026, screenshots in build/emulator/failure-*.png).
//
// `answerAdConsent` answers it as a person in the UK does, so that each scenario still runs the app as such a person
// meets it. The answer is "Consent": Google's test banner then sits in the slot on the map, which is the ordinary state
// of the app in the UK; the scenarios' own subjects (alerts, layers, cards) are never under the slot, and nothing taps
// the banner. ("Do not consent" also leaves a banner, Google's limited test advert, when one is filled; "Consent" is the
// one that gives the same screen every time.) The app is not changed and the kit is not switched off for this.
//
// How it knows what the app did: the debug build logs each call to the advertising plugin (`pluginId: AdMob,
// methodName: requestConsentInfo`, then `showConsentForm` when the form is due) and the consent kit's answer as a
// console line (`Msg: {"status":"REQUIRED",...}`). Only once `showConsentForm` has been called is the screen read.
import { adb, deviceNowMs, sleep, until } from './emu.mjs'

/** The form's buttons, as UI Automator reads them on this emulator (Google's own words, not the app's catalogue). */
export const FORM = { consent: 'Consent', refuse: 'Do not consent', manage: 'Manage options' }

/**
 * What the app has done about consent since `since` (device epoch ms), from `adb logcat -v epoch` lines of
 * Capacitor/Plugin and Capacitor/Console: { asked, status (the kit's last answer: 'REQUIRED', 'OBTAINED',
 * 'NOT_REQUIRED', 'UNKNOWN' or null), formShown (showConsentForm called), statuses (every answer in order) }.
 */
export function consentFromLog(text, since = 0) {
  const out = { asked: false, status: null, formShown: false, statuses: [] }
  for (const line of text.split('\n')) {
    const at = Number(line.trim().split(/\s+/)[0]) * 1000
    if (!Number.isFinite(at) || at < since) continue
    if (/pluginId: AdMob, methodName: requestConsentInfo\b/.test(line)) out.asked = true
    else if (/pluginId: AdMob, methodName: showConsentForm\b/.test(line)) out.formShown = true
    const m = /Msg: \{"status":"([A-Z_]+)"[^}]*"canRequestAds":(true|false)/.exec(line)
    if (m) {
      out.status = m[1]
      out.statuses.push(m[1])
    }
  }
  return out
}

const pluginLog = () => adb(['logcat', '-d', '-v', 'epoch', '-s', 'Capacitor/Plugin:V', 'Capacitor/Console:I'], { allowFail: true, timeout: 60_000 })

/** The texts of the screen as UI Automator reads them (the form is a native window, so it is readable). */
function screenTexts() {
  adb(['shell', 'uiautomator', 'dump', '/sdcard/ir-ui.xml'], { allowFail: true })
  const xml = adb(['shell', 'cat', '/sdcard/ir-ui.xml'], { allowFail: true })
  return [...xml.matchAll(/<node [^>]*?text="([^"]*)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)].map((m) => ({
    text: m[1],
    cx: Math.round((Number(m[2]) + Number(m[4])) / 2),
    cy: Math.round((Number(m[3]) + Number(m[5])) / 2),
  }))
}
const formOnScreen = (nodes) => nodes.some((n) => n.text === FORM.refuse) && nodes.find((n) => n.text === FORM.consent)

/**
 * Waits until the app has asked Google's consent kit after the start at `since` (device epoch ms), and answers the form
 * with "Consent" when the app shows it. Returns { shown, status } (status: the kit's answer that decided it). Throws when
 * the app has not asked within `timeoutMs` (call it only where the map's slot is on the screen, with the network on).
 */
export async function answerAdConsent(since, { timeoutMs = 60_000 } = {}) {
  const asked = await until('the app to ask Google\'s consent kit (pluginId AdMob, requestConsentInfo) and get an answer', () => {
    const c = consentFromLog(pluginLog(), since)
    return c.status !== null || c.formShown ? c : null
  }, { timeoutMs, everyMs: 1000 })
  // The call to show the form follows the answer within milliseconds; give it a moment before deciding there is none.
  let c = asked
  if (!c.formShown && c.status === 'REQUIRED') {
    await sleep(2000)
    c = consentFromLog(pluginLog(), since)
  }
  if (!c.formShown) return { shown: false, status: c.status }
  const button = await until('Google\'s consent form on the screen', () => formOnScreen(screenTexts()) || null, { timeoutMs: 30_000, everyMs: 1000 })
  adb(['shell', 'input', 'tap', String(button.cx), String(button.cy)])
  await until('Google\'s consent form to close', () => !formOnScreen(screenTexts()), { timeoutMs: 20_000, everyMs: 1000 })
  const after = await until('the consent kit\'s answer after the form', () => {
    const now = consentFromLog(pluginLog(), since)
    return now.statuses.length > c.statuses.length ? now : null
  }, { timeoutMs: 20_000, everyMs: 1000 })
  return { shown: true, status: after.status, answeredAt: deviceNowMs() }
}
