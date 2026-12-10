#!/usr/bin/env node
// EM-ALERT-15: the silence timer still runs with the phone idle (alerts.md 4.7 rule 6 and section 8.3 on the alarm;
// review 3, FA-03; decision I-35). The plugin's wait for a position that does not come is an inexact alarm,
// AlarmManager.setAndAllowWhileIdle(ELAPSED_REALTIME_WAKEUP), with no exact-alarm permission: in the idle state Android
// may deliver it late (it documents spacings "such as 15 minutes"), never not at all. Before FA-03 the wait was a Handler,
// which does not run while the phone sleeps.
//
// The phone: its last position far from any place (the North Sea), then exploring on, the app behind the home screen,
// Android's test provider in place of the emulator's GPS with no position set (lib/alerts.mjs silenceGps), so no new
// position comes, the debug hook PRIORITY off. Then the screen off, the battery unplugged and the idle state forced
// (`dumpsys deviceidle force-idle`) before the first wait is due (60 s after the start: rule 6a's hold, or 6b's wait at
// level 1). Nothing touches the app after that. What must happen, from the plugin's own log of the plans it applied
// (PLAN_LOG): the plan steps on at the times the silence rule has due (a change more than 3 s after the one before can
// only be the alarm's, since no position comes but the one Play services may hand a new request at once), at least
// twice, each late at worst by Android's idle spacing, and high accuracy never held beyond a burst and that lateness.
// `dumpsys alarm` for the app is kept in build/emulator/idle-alarms.txt. The device is always put back (`deviceidle
// unforce`, `battery reset`, the screen on, the test provider removed).
//
// It takes up to about 25 minutes, so run-all.mjs runs it only when asked: --only EM-ALERT-15 (or --long).
//
//   node scripts/app/emulator/em-alert-idle.mjs        prints PASSED or FAILED
import { APP_ID, awake, deviceNowMs, scenario, sh, sleep } from './lib/emu.mjs'
import { FIXTURE_APK, diagnose, dumpState, freshApp, goHome, highRuns, planLog, restoreGps, saveText, setPlanLog, silenceGps, startExploring, stopExploringFromPage } from './lib/alerts.mjs'

/** A spot with no place within 3 km (level 3, the slowest request but S). */
const FAR = [56.0, 3.0]
/** How late an alarm may come in the idle state and still pass: Android's "such as 15 minutes", and a minute more. */
const LATE_MS = 16 * 60_000
/** The longest the scenario watches the idle phone. */
const WATCH_MS = Number(process.env.IR_IDLE_MS ?? 24 * 60_000)

const deepState = () => sh('dumpsys deviceidle get deep', { allowFail: true }).trim()
/** The app's lines of `dumpsys alarm` (its pending alarms and its statistics), for the record. */
function appAlarms() {
  const text = sh('dumpsys alarm', { allowFail: true, timeout: 60_000 })
  const lines = text.split('\n')
  const out = []
  lines.forEach((l, i) => {
    if (l.includes(APP_ID)) out.push(...lines.slice(i, i + 4).map((x) => x.trimEnd()), '')
  })
  return out.join('\n')
}

function putBack() {
  sh('dumpsys deviceidle unforce', { allowFail: true })
  sh('dumpsys battery reset', { allowFail: true })
  awake()
}

await scenario('EM-ALERT-15', 'with exploring on, the screen off, the idle state forced and no position at all, the silence alarm still goes off: the burst comes and ends, late at worst by Android\'s idle spacing [REQ-12]', async (note) => {
  try {
    // The phone's own last position (which Play services hands to each new request) is put far from any place, in the
    // North Sea, so that a position handed over that way cannot want high accuracy or alert; then GPS finds nothing.
    await freshApp({ high: false, explore: false, parkAt: FAR })
    silenceGps()
    setPlanLog(true)
    await startExploring()
    const t0 = deviceNowMs()
    const start = await dumpState()
    note(`exploring started: plan level ${start.plan.level} ${start.plan.priority}, ${start.status.lastFixAtMs === null ? 'no position' : 'the phone\'s last position (far from any place) as the answer to the first request'}; the first wait (rule 6a or 6b) is due 60 s from now`)
    await goHome()

    // Idle: screen off, unplugged, the deep idle state forced, all well before the first wait is due.
    sh('dumpsys battery unplug')
    sh('input keyevent KEYCODE_SLEEP')
    sh('dumpsys deviceidle force-idle')
    const idleAt = deviceNowMs()
    note(`idle forced ${Math.round((idleAt - t0) / 1000)} s after the start: deviceidle deep state ${deepState()}`)
    if (deepState() !== 'IDLE') throw new Error(`the phone did not go idle: ${deepState()}`)
    const alarmsAtIdle = appAlarms()

    // Watch: nothing is sent to the app; only the log, the alarm manager and the idle state are read.
    // A plan change more than 3 s after the one before is the alarm's doing: no position comes, except one Play services
    // may hand to a new request at once (its last one), which is within milliseconds of the change that made the request.
    const alarmSteps = (plans) => plans.filter((p, i) => p.at > idleAt && p.at - (i > 0 ? plans[i - 1].at : t0) > 3_000)
    let notIdle = null
    while (deviceNowMs() - t0 < WATCH_MS) {
      await sleep(15_000)
      if (deepState() !== 'IDLE' && notIdle === null) notIdle = { at: deviceNowMs(), state: deepState() }
      // Three steps: the first wait, the burst it leads to, and the burst's end.
      const s = alarmSteps(planLog(t0))
      if (s.length >= 3 && s.some((p, i) => i > 0 && p.priority !== 'high' && s[i - 1].priority === 'high')) break
    }
    const end = deviceNowMs()
    const alarmsAfter = appAlarms()
    const plans = planLog(t0)
    const rel = (t) => `${Math.round((t - t0) / 1000)} s`
    const told = plans.map((p) => `${rel(p.at)} L${p.level} ${p.priority}`).join('; ')
    saveText('idle-alarms.txt', `== the app in dumpsys alarm when idle was forced ==\n${alarmsAtIdle}\n== after ==\n${alarmsAfter}\n== plans ==\n${told}\n`)
    note(`plans applied (seconds from the start of exploring): ${told}`)
    // setAndAllowWhileIdle shows as flags 0x20 (allow while idle, the kind for apps of Android 12 and later) or 0x4.
    const flags = /ACTION_SILENCE[\s\S]{0,200}?type=(\S+)[^\n]*window=(\S+)[^\n]*flags=(0x[0-9a-f]+)/.exec(alarmsAtIdle)
    note(`the app's alarm when idle was forced: ${flags ? `ACTION_SILENCE, ${flags[1]}, window ${flags[2]}, flags ${flags[3]}${(Number(flags[3]) & 0x24) !== 0 ? ' (allow while idle)' : ' (NOT allow while idle)'}` : 'none found (see build/emulator/idle-alarms.txt)'}`)
    if (!flags || (Number(flags[3]) & 0x24) === 0) throw new Error('the app had no allow-while-idle silence alarm when idle was forced')
    if (notIdle) note(`the phone left the idle state ${rel(notIdle.at)} (${notIdle.state}): what came after that proves less`)

    const steps = alarmSteps(plans)
    note(`steps the alarm made while the phone was idle: ${steps.map((p) => `${rel(p.at)} L${p.level} ${p.priority}`).join('; ') || 'none'}`)
    if (steps.length === 0) throw new Error(`nothing in ${Math.round((end - t0) / 60_000)} minutes of silence with the phone idle: the wait due 60 s after the start never went off (${told || 'no plan applied'})`)
    const firstLate = steps[0].at - (t0 + 60_000)
    note(`the first wait (due 60 s after the start) went off at ${rel(steps[0].at)}: ${Math.round(firstLate / 1000)} s late`)
    if (firstLate > LATE_MS) throw new Error(`the first wait went off ${Math.round(firstLate / 60_000)} minutes late, over ${LATE_MS / 60_000}`)
    if (steps.length < 2) throw new Error(`after the step at ${rel(steps[0].at)} the alarm made no other step by ${rel(end)} with the phone idle (${told})`)
    // The longest wait is 10 minutes (rule 6b's cap), a burst 2 minutes: the next step is due within 10 minutes of the first.
    const secondLate = steps[1].at - steps[0].at - 10 * 60_000
    note(`the next step at ${rel(steps[1].at)}, ${Math.round((steps[1].at - steps[0].at) / 1000)} s after the first (a wait is at most 10 minutes)`)
    if (secondLate > LATE_MS) throw new Error(`the second step came ${Math.round(secondLate / 60_000)} minutes after the longest wait, over ${LATE_MS / 60_000}`)
    const runs = highRuns(plans, end)
    const longest = Math.max(0, ...runs.map((r) => r.ms))
    note(`high accuracy while idle: ${runs.map((r) => `${rel(r.from)} to ${rel(r.to)}${r.open ? ' (still on at the end)' : ''}`).join('; ') || 'none'}; the longest ${Math.round(longest / 1000)} s (a burst is 120 s, late by the idle spacing at worst)`)
    if (longest > 120_000 + LATE_MS) throw new Error(`high accuracy ran ${Math.round(longest / 60_000)} minutes at a time with the phone idle`)
    const ended = runs.find((r) => !r.open && steps.some((p) => p.at === r.to))
    if (!ended) throw new Error(`no burst was ended by the alarm while the phone was idle (${told})`)
    note(`a burst begun at ${rel(ended.from)} was ended by the alarm at ${rel(ended.to)}: ${Math.round(ended.ms / 1000)} s, ${Math.round((ended.ms - 120_000) / 1000)} s over the burst's 120 s`)
    if (notIdle && notIdle.at < steps[1].at) note('NOTE: the phone was not idle the whole time, so this does not prove delivery in deep idle alone')
    note(`verdict: the alarm went off with the phone idle, late by ${Math.round(firstLate / 1000)} s at the first wait${notIdle ? ' (with the caveat above)' : ''}`)
  } finally {
    putBack()
    setPlanLog(false)
    restoreGps()
    await stopExploringFromPage().catch(() => undefined)
  }
}, { apk: FIXTURE_APK, onFail: diagnose })
