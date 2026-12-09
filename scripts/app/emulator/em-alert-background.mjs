#!/usr/bin/env node
// EM-ALERT-13: with exploring on and the app behind the home screen, the alerts plugin's request is the only position
// request of the app (alerts.md 4, the battery plan). The map's own high-accuracy watch, which starts at start-up when
// location is already allowed (I-26), and every other position use of the web side run only while the app is on
// screen: the watch goes when the app goes to the background and comes back, following, when the app does.
//
// How the two are told apart in `dumpsys location`: the web side asks Android's own location service as the app (a
// listener whose identity is the app's package), while the plugin asks Play services' fused provider, which appears as
// a request of com.google.android.gms made for the app (its WorkSource names the app). The debug hook PRIORITY makes the
// plugin ask for high accuracy, so its request reaches the GPS provider and can be seen; balanced requests stay inside
// Play services.
//
//   node scripts/app/emulator/em-alert-background.mjs        prints PASSED or FAILED
import { join } from 'node:path'
import { APP_ID, OUT, deviceNowMs, launch, scenario, settledScreenshot, sh, sleep, until, waitBeacon } from './lib/emu.mjs'
import { FIXTURE_APK, PLACES, debugLink, diagnose, dumpState, freshApp, geoFix, goHome, metresNorth } from './lib/alerts.mjs'

const AX = PLACES.axbridge
/** Far enough from the carving that no alert comes, near enough that the map shows the place. */
const PARK = [metresNorth(AX.lat, -600), AX.lon]
const PKG = APP_ID.replace(/\./g, '\\.')

/** The app's own listeners in Android's location service: the web side's position use (never the plugin's). */
function webRequests() {
  const text = sh('dumpsys location', { allowFail: true })
  return text.split('\n').filter((l) => new RegExp(`^\\s+\\d+/${PKG}/[0-9A-Fa-f]+ .*Request\\[`).test(l)).map((l) => l.trim())
}
/** Play services asking for positions for the app: the plugin's request (seen while it asks for high accuracy). */
function pluginRequests() {
  const text = sh('dumpsys location', { allowFail: true })
  return text.split('\n').filter((l) => /^\s+\d+\/com\.google\.android\.gms\[[a-z_]+\]\/[0-9A-Fa-f]+ .*Request\[/.test(l) && l.includes(`WorkSource{`) && l.includes(APP_ID)).map((l) => l.trim())
}

await scenario('EM-ALERT-13', 'with exploring on and the app behind the home screen only the plugin asks for positions; back on screen the map follows again within seconds [REQ-06][REQ-12]', async (note) => {
  // Location allowed before the start: the map starts its own watch at start-up (I-26).
  await freshApp({ grant: true, high: true, explore: false })
  geoFix(...PARK)
  // Locate: the map follows the position (the same watch as the start-up one).
  const locSince = debugLink('locate')
  await until('a position on the map', async () => {
    geoFix(...PARK)
    return waitBeacon('fix', { since: locSince, timeoutMs: 2500 }).catch(() => null)
  }, { timeoutMs: 60_000, everyMs: 500 })
  const onScreen = await until('the map\'s own request', () => (webRequests().length > 0 ? webRequests() : null), { timeoutMs: 20_000, everyMs: 500 })
  note(`on screen, before exploring: the app's own request (the map): ${onScreen.join(' | ')}`)

  debugLink('explore-start')
  await until('exploring to run', async () => (await dumpState()).status.state === 'running', { timeoutMs: 30_000, everyMs: 700 })
  const plan = (await dumpState()).plan
  await until('the plugin\'s request', () => pluginRequests().length > 0, { timeoutMs: 30_000, everyMs: 700 })
  note(`exploring on screen: the plugin plans ${plan?.priority} level ${plan?.level}; the map's request is still there (${webRequests().length})`)
  if (webRequests().length === 0) throw new Error('the map\'s request went while the app was on screen')

  // Behind the home screen.
  await goHome()
  const tHome = Date.now()
  await until('the web side\'s requests to go', () => webRequests().length === 0, { timeoutMs: 15_000, everyMs: 500 })
  note(`behind the home screen: the app's own requests gone after ${((Date.now() - tHome) / 1000).toFixed(1)} s`)
  // And it stays so while exploring goes on, with positions coming in.
  const watchUntil = Date.now() + 30_000
  let polls = 0
  while (Date.now() < watchUntil) {
    geoFix(...PARK)
    const web = webRequests()
    if (web.length > 0) throw new Error(`behind the home screen the app itself asks for positions: ${web.join(' | ')}`)
    polls++
    await sleep(2000)
  }
  const st = await dumpState()
  if (st.status.state !== 'running') throw new Error(`exploring is ${st.status.state} behind the home screen`)
  const plugin = pluginRequests()
  if (plugin.length === 0) throw new Error('the plugin\'s request is not there behind the home screen')
  note(`30 s behind the home screen (${polls} looks): no request of the app's own; the plugin's: ${plugin.join(' | ')}; exploring ${st.status.state}`)

  // Back on screen: the map's watch is back and the map follows a new position within seconds.
  const back = launch()
  const there = [metresNorth(AX.lat, -800), AX.lon]
  const tBack = deviceNowMs()
  // The new position (800 m from the carving), not the last one Android hands over at once (600 m).
  const fix = await until('the new position on the map after coming back', async () => {
    geoFix(...there)
    return waitBeacon('fix', { since: back.since, match: { nearest: AX.id, dm: (dm) => dm >= 750 && dm <= 850 }, timeoutMs: 1500 }).catch(() => null)
  }, { timeoutMs: 30_000, everyMs: 300 })
  note(`back on screen: the map's request is there again (${webRequests().length}) and a position reached the map ${((fix.at - tBack) / 1000).toFixed(1)} s after the app came back (fix beacon ${JSON.stringify({ nearest: fix.nearest, dm: fix.dm })})`)
  if (fix.at - tBack > 10_000) throw new Error(`the map took ${fix.at - tBack} ms to follow again`)
  if (webRequests().length === 0) throw new Error('the map\'s request did not come back')
  const shot = await settledScreenshot(join(OUT, 'background-back.png'))
  note(`screenshot: ${shot}`)
  debugLink('explore-stop')
}, { apk: FIXTURE_APK, onFail: diagnose })
