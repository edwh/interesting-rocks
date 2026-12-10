#!/usr/bin/env node
// EM-ALERT-14: a phone lying indoors a few hundred metres from a place, getting only coarse positions, does not keep GPS
// on (alerts.md 4.7 rule 7, D-ALERT-27; review 3, FA-01 and FA-02; the trace `coarse-drawer`). Before 0.3.0 every
// position over the 60 m gate that put a place under 300 m away held the plan at level 0, high accuracy, for as long
// as exploring ran.
//
// The phone: exploring on, the app behind the home screen, Android's test provider in place of the emulator's GPS so
// that high accuracy finds nothing (lib/alerts.mjs silenceGps: indoors there is no GPS), the debug hook PRIORITY off.
// One precise position 289 m south of a lone holy well (as a phone carried in gets on the way; a real one, through the
// emulator's GPS), then for 15 minutes only positions of 80 m accuracy from where the phone lies (a few metres of jitter), one each time the plugin's own
// request is due (its interval: 5 s while it asks for high accuracy, 2 minutes at S), as Wi-Fi positioning gives them.
// They are put in through the debug hook INJECT_FIX, which hands them to the engine as the location callback does; the
// emulator has no network position source to give them through Play services (EM-ALERT-12, run-all.mjs).
//
// What must happen, from the plugin's own log of the plans it applied (PLAN_LOG): high accuracy at most about 2 minutes
// at a time (120 s, the burst, plus the platform's 10 s between plan changes and the reading's margin), then the
// slow level S (balanced, 2 minutes), and a try at the long interval (rule 6b: S's wait doubled and held to 10
// minutes) rather than every minute; never an alert. A fault is reported with the plans as they came.
//
// It takes about 17 minutes, so run-all.mjs runs it only when asked: --only EM-ALERT-14 (or --long).
//
//   node scripts/app/emulator/em-alert-coarse.mjs        prints PASSED or FAILED
import { deviceNowMs, scenario, sleep } from './lib/emu.mjs'
import {
  FIXTURE_APK, PLACES, alertNotifications, diagnose, dumpState, freshApp, goHome, gpsTestFix, highRuns, injectFix, metresEast, metresNorth, planLog,
  restoreGps, saveText, setPlanLog, silenceGps, startExploring, until,
} from './lib/alerts.mjs'

const W = PLACES.ourLady
/** Where the phone lies: 289 m south of the well (the trace's figure); level 0 is wanted under 300 m. */
const LIE_M = 289
const COARSE_ACC = 80
const RUN_MS = Number(process.env.IR_COARSE_MS ?? 15 * 60_000)
/** The longest run of high accuracy allowed: the burst's 120 s, the platform's 10 s between plan changes, 20 s margin. */
const MAX_HIGH_MS = 150_000
/** The next try after a burst that found nothing: S's 360 s wait doubled, held to 600 s; earlier than 8 minutes is too often. */
const MIN_GAP_MS = 8 * 60_000

await scenario('EM-ALERT-14', 'one precise position 289 m from a holy well, then only 80 m positions from where the phone lies for 15 minutes: high accuracy only in bursts of at most about 2 minutes, the slow level between them with a try at the long interval, and no alert [REQ-12]', async (note) => {
  const lie = [metresNorth(W.lat, -LIE_M), W.lon]
  try {
    // The one precise position is a real one, through the emulator's GPS with the map listening (as a phone gets on the
    // way in); so the phone's own record of where it is (Play services' last position, which it hands to every new
    // request) is where the phone lies, not wherever the scenario before left it. A first run without this saw Play
    // services hand a position 70 km away, 25 m from another place, to the request of S, which then wanted level 0.
    await freshApp({ high: false, explore: false, parkAt: lie })
    silenceGps()
    note('GPS: Android\'s test provider now stands in for the emulator\'s, with no position set, so high accuracy finds nothing')
    setPlanLog(true)
    await startExploring()
    await goHome()
    const first = await until('the precise position to be decided', async () => {
      const s = await dumpState()
      return s.status.lastFixAtMs !== null ? s : null
    }, { timeoutMs: 30_000, everyMs: 500 })
    note(`one precise position ${LIE_M} m south of ${W.name} (the answer to exploring's first request): the engine said "${first.lastDecision}", plan level ${first.plan.level} ${first.plan.priority}`)
    // Indoors the phone's location then comes from Wi-Fi: one 80 m position through the provider, which also becomes the
    // phone's own last position, as it would; the rest are handed to the engine as the location callback does.
    gpsTestFix(lie[0], lie[1], COARSE_ACC)

    // Then only coarse positions, each when the plugin's request is due.
    const t0 = deviceNowMs()
    let lastAt = 0
    let sent = 0
    let n = 0
    while (deviceNowMs() - t0 < RUN_MS) {
      const s = await dumpState()
      if (s.alerts.length > 0) throw new Error(`an alert came ${Math.round((deviceNowMs() - t0) / 1000)} s into the coarse positions: ${JSON.stringify(s.alerts[0])}`)
      const every = Math.max(5_000, s.plan?.intervalMs ?? 20_000)
      if (deviceNowMs() - lastAt >= every) {
        // A few metres of jitter, far less than the two accuracies together (160 m): never a movement for rule 7a.
        n++
        const j = ((n * 37) % 21) - 10
        injectFix(metresNorth(lie[0], j), metresEast(lie[0], lie[1], -j), { acc: COARSE_ACC })
        lastAt = deviceNowMs()
        sent++
      }
      await sleep(2_000)
    }
    const end = deviceNowMs()
    const plans = planLog(t0 - 30_000)
    const runs = highRuns(plans.filter((p) => p.at >= t0 - 30_000), end)
    const rel = (t) => `${Math.round((t - t0) / 1000)} s`
    const told = plans.map((p) => `${rel(p.at)} L${p.level} ${p.priority} ${p.intervalMs / 1000}s`).join('; ')
    saveText('coarse-plans.txt', `${told}\n`)
    note(`${sent} positions of ${COARSE_ACC} m sent over ${Math.round((end - t0) / 60_000)} minutes, at the request's interval`)
    note(`plans applied (seconds from the first coarse position, level, priority, interval): ${told}`)
    note(`runs of high accuracy: ${runs.map((r) => `${rel(r.from)} to ${rel(r.to)} (${Math.round(r.ms / 1000)} s${r.open ? ', still on at the end' : ''})`).join('; ') || 'none'}`)

    if (alertNotifications().length > 0) throw new Error(`an alert is on the shade: ${alertNotifications()[0].title}`)
    if ((await dumpState()).alerts.length > 0) throw new Error('the plugin stored an alert')
    const long = runs.find((r) => r.ms > MAX_HIGH_MS)
    if (long) throw new Error(`high accuracy ran ${Math.round(long.ms / 1000)} s at a time (${rel(long.from)} to ${rel(long.to)}${long.open ? ', still on' : ''}), over ${MAX_HIGH_MS / 1000} s: the plans were ${told}`)
    const highMs = runs.reduce((a, r) => a + r.ms, 0)
    if (highMs > 0.35 * (end - t0)) throw new Error(`high accuracy ran ${Math.round(highMs / 1000)} s of ${Math.round((end - t0) / 1000)} s`)
    const sAfter = plans.some((p) => p.level === 4 && runs.length > 0 && p.at >= runs[0].to)
    if (!sAfter) throw new Error(`the plan never rested at S after the burst: ${told}`)
    for (let i = 1; i < runs.length; i++) {
      const gap = runs[i].from - runs[i - 1].to
      if (gap < MIN_GAP_MS) throw new Error(`a try came ${Math.round(gap / 1000)} s after the burst before it, sooner than ${MIN_GAP_MS / 60_000} minutes: ${told}`)
    }
    note(`verdict: high accuracy ${Math.round(highMs / 1000)} s of ${Math.round((end - t0) / 1000)} s, in ${runs.length} burst(s) of at most ${Math.round(Math.max(...runs.map((r) => r.ms), 0) / 1000)} s; S between them; no alert`)
  } finally {
    setPlanLog(false)
    restoreGps()
  }
}, { apk: FIXTURE_APK, onFail: diagnose })
