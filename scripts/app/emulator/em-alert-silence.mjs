#!/usr/bin/env node
// EM-ALERT-12: a phone that gets no position from a balanced request still alerts (alerts.md 4.7 rule 6, D-ALERT-26).
// This emulator has no network position provider, so a request of balanced priority gets nothing at all: the phone of a
// walker in open country with no Wi-Fi or signal, or with the phone's location accuracy switched off. Unlike the other
// alert scenarios this one leaves the debug hook PRIORITY off. The location permission is granted before the start, so
// the map's own watch of the position runs (I-26); it must stop behind the home screen (0.2.2; before, it went on and
// held GPS for the plugin, and this scenario granted the permission late to keep it out). Exploring starts with the walker 900 m
// south of a lone holy well, the app goes off the screen, and real positions are sent through the console as a walker
// at 2 m/s (the plan's worst walking speed) would make them, with nothing touched. No position may reach the plugin
// before it asks for high accuracy; the alert must come inside the well's 100 m, before the well is reached; and on the
// way the plan must have gone back to balanced. What the plan asked for, and when, is printed.
//
//   node scripts/app/emulator/em-alert-silence.mjs        prints PASSED or FAILED
//   IR_APK=other.apk node scripts/app/emulator/em-alert-silence.mjs    the same walk with another build (an older one, to see the fault)
import { answerAdConsent } from './lib/adconsent.mjs'
import { adb, closeLayers, deviceNowMs, forceStop, launch, pmClear, scenario, waitBeacon, waitReady } from './lib/emu.mjs'
import { FIXTURE_APK, PLACES, QUIET_OFF, alertNotifications, closeFirstStart, collapseShade, debugLink, diagnose, dumpState, geoFix, goHome, grantAll, metresNorth, setAlertSettings, setHighAccuracy, shadeShot, startExploring, stopOtherBuilds, until } from './lib/alerts.mjs'

const W = PLACES.ourLady
const START_M = 900
const PACE_MPS = 2.0
/** The walk gives up here, past the well: an alert that has not come by then did not come in time. */
const GIVE_UP_M = -60
/** Seconds after the start within which a position is the answer to the new request, not a balanced fix. */
const ANSWER_AT_ONCE_S = 5

await scenario('EM-ALERT-12', 'with no position from a balanced request, exploring started 900 m from a lone holy well and a walk to it at 2 m/s gives the alert inside its 100 m with nobody touching the app [REQ-12]', async (note) => {
  collapseShade()
  stopOtherBuilds() // another build left exploring holds GPS for everyone, and this walk would prove nothing
  forceStop()
  pmClear()
  // Location allowed before the start, as on most phones: the map starts its own high-accuracy watch (I-26). Behind the
  // home screen it must stop (EM-ALERT-13); if it did not, its positions would reach the plugin while it asks only for
  // balanced ones, and the check below fails.
  grantAll()
  const first = launch()
  await waitReady(first.since)
  // The Welcome sheet and the offer of alerts after it (a build older than the offer has only the sheet).
  await closeFirstStart(first.since).catch(async () => {
    adb(['shell', 'input', 'keyevent', 'KEYCODE_BACK'])
    await closeLayers()
  })
  await answerAdConsent(first.since) // Google's consent form over the map, as in the UK (lib/adconsent.mjs)
  await setAlertSettings(QUIET_OFF)
  setHighAccuracy(false) // the hook is in memory only; said again so that nothing left from another scenario can hide the fault
  // The phone is put at the start with the map listening (the emulator keeps a sent position only while someone listens),
  // or exploring would start from wherever the scenario before left the phone (EM-ALERT-11 leaves it at this very well).
  // The map's watch stops when the app goes behind the home screen (EM-ALERT-13), so it cannot hold GPS for the walk.
  const parkSince = debugLink('locate')
  await until('the phone parked at the start', async () => {
    geoFix(metresNorth(W.lat, -START_M), W.lon)
    return waitBeacon('fix', { since: parkSince, match: { nearest: W.id, dm: (dm) => Math.abs(dm - START_M) <= 30 }, timeoutMs: 2000 }).catch(() => null)
  }, { timeoutMs: 60_000, everyMs: 500 })
  await startExploring()
  await goHome()
  const t0 = deviceNowMs()
  const plans = []
  let told = null
  let lastFix = null
  let fixes = 0
  let fixesBeforeHigh = 0
  let m = START_M
  while (m > GIVE_UP_M && told === null) {
    m = START_M - (PACE_MPS * (deviceNowMs() - t0)) / 1000
    geoFix(metresNorth(W.lat, -m), W.lon)
    const s = await dumpState()
    const p = s.plan
    const key = p ? `${p.priority} level ${p.level}` : 'none'
    const t = Math.round((deviceNowMs() - t0) / 1000)
    if (plans.length === 0 || plans[plans.length - 1].key !== key) plans.push({ t, m: Math.round(m), key })
    if (s.status.lastFixAtMs !== lastFix) {
      lastFix = s.status.lastFixAtMs
      if (lastFix !== null) {
        fixes++
        // A new request is answered at once with the phone's last position, if it is fresh: that one is not a balanced fix.
        if (!plans.some((x) => x.key.startsWith('high')) && t > ANSWER_AT_ONCE_S) fixesBeforeHigh++
      }
    }
    if (s.alerts.length > 0) told = { t, m: Math.round(m), alerts: s.alerts.length }
  }
  note(`the plan as the walk went (seconds from the start, metres from the well, request): ${plans.map((x) => `${x.t} s ${x.m} m ${x.key}`).join('; ')}`)
  note(`positions decided by the plugin on the way: ${fixes}, of which ${fixesBeforeHigh} while it asked only for balanced ones (after the answer to the first request)`)
  if (fixesBeforeHigh > 0) throw new Error(`${fixesBeforeHigh} positions reached the plugin while it asked only for balanced ones: something else held GPS, so this walk proves nothing about silence`)
  if (told === null) throw new Error(`no alert by ${GIVE_UP_M} m (past the well); the plan was ${plans.map((x) => x.key).join(' > ')}`)
  const a = await until('the alert on the shade', () => alertNotifications()[0], { timeoutMs: 30_000 })
  note(`the alert came ${told.t} s into the walk with the walker sent to ${told.m} m from the well: "${a.title}: ${a.text}"`)
  if (told.m > W.radiusM || told.m < 0) throw new Error(`the alert came at ${told.m} m, not inside the well's ${W.radiusM} m before reaching it`)
  if (a.title !== W.name) throw new Error(`the alert is for "${a.title}"`)
  const firstHigh = plans.findIndex((x) => x.key.startsWith('high'))
  if (firstHigh < 0) throw new Error('high accuracy was never asked for')
  if (!plans.slice(firstHigh).some((x) => x.key.startsWith('balanced'))) throw new Error('the plan never went back to balanced once positions showed the well was far')
  note(`high accuracy first asked for ${plans[firstHigh].t} s after the start; balanced again after positions came; ${plans.filter((x) => x.key.startsWith('high')).length} times high in all`)
  const shot = await shadeShot('shade-silence-alert.png')
  note(`screenshot: ${shot}`)
  collapseShade()
}, { apk: process.env.IR_APK ?? FIXTURE_APK, grant: false, onFail: diagnose })
