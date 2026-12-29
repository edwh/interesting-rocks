#!/usr/bin/env node
// EM-ALERT-02 to 04: walks past a place with real positions sent to the emulator (emulator.sh geo, one at a time, each
// waited for until the plugin has decided it) while exploring runs and the app is off the screen. The shade is read with
// `dumpsys notification --noredact`.
//   02  one alert, with the right title, text, channel, the actions of a signed-out phone (Directions, Not now), group and (the picture host being up) a big picture
//       and its credit; the same walk again inside the silence period gives none.
//   03  Not now from the shade: the place is silent for 24 hours and speaks again after them (the debug clock stands in for
//       the waiting: 23 hours and it is silent, 25 hours and it alerts).
//   04  quiet hours suppress the alert, and it comes when they end.
//
//   node scripts/app/emulator/em-alert-walk.mjs        prints PASSED or FAILED for each
import { join } from 'node:path'
import { OUT, adb, deviceNowMs, scenario, screenshot, sh, until } from './lib/emu.mjs'
import { startPicServer } from './lib/picserver.mjs'
import { FIXTURE_APK, PIC_PORT, diagnose, PLACES, QUIET_OFF, alertNotifications, approach, collapseShade, dumpState, freshApp, goHome, injectWalk, leaveAndReturn, notifications, setAlertSettings, setClockOffset, shadeShot, tapShadeAction, walk, waitNotification, geoFix, metresNorth } from './lib/alerts.mjs'
import { ROOT } from './lib/emu.mjs'

const AX = PLACES.axbridge
const ROUTE = approach(AX, { fromM: 600, endM: 25, steps: 4 })
const ALERT_TEXT = /^Green Men, about \d+ yards north$/

async function withPictures(fn) {
  const pics = await startPicServer({ root: ROOT, port: PIC_PORT })
  try {
    return await fn(pics)
  } finally {
    await pics.close()
  }
}

/** Alerts the plugin has stored and notifications on the shade, for the checks of "none". */
async function counts() {
  const s = await dumpState()
  return { stored: s.alerts.length, shown: alertNotifications().length, state: s }
}

await scenario('EM-ALERT-02', 'walking past a place gives one alert with the right title, text, channel, the signed-out actions, group and picture, and the same walk again gives none [REQ-12]', async (note) => {
  await withPictures(async (pics) => {
    await freshApp({ parkAt: ROUTE[0] })
    await goHome()
    await walk(ROUTE.slice(1))
    const alert = await waitNotification('the alert', (n) => n.tag?.startsWith('alert-') && !n.summary, { timeoutMs: 60_000 })
    const mine = alertNotifications()
    if (mine.length !== 1) throw new Error(`${mine.length} alert notifications, not exactly one`)
    if (alert.channel !== 'nearby_buzz_v1') throw new Error(`channel ${alert.channel}`)
    if (alert.title !== AX.name) throw new Error(`title "${alert.title}"`)
    if (!ALERT_TEXT.test(alert.text ?? '')) throw new Error(`text "${alert.text}"`)
    // Signed out (a fresh app), so no Mark visited: decision I-25, the phone reads only while signed out.
    if (alert.actions.join() !== 'Directions,Not now') throw new Error(`actions ${alert.actions}`)
    if (alert.group !== 'io.github.edwh.interestingrocks.NEARBY') throw new Error(`group ${alert.group}`)
    if (alert.lockTitle !== 'A place is near you') throw new Error(`the version for a lock screen that hides names has the title "${alert.lockTitle}"`)
    if (alert.importance < 4) throw new Error(`importance ${alert.importance}: the buzz channel is not heads-up`)
    note(`one alert: channel ${alert.channel}, title "${alert.title}", text "${alert.text}", actions ${alert.actions.join(' | ')}, group ${alert.group}`)

    // The picture arrives a moment after the text; the credit is in the summary and drawn on the picture.
    const withPicture = await waitNotification('the picture on the alert', (n) => n.tag === alert.tag && n.picture !== null, { timeoutMs: 30_000 })
    if (!/Photo: Neil Owen, CC BY-SA 2\.0, via Geograph/.test(withPicture.summaryText ?? '')) throw new Error(`credit "${withPicture.summaryText}"`)
    if (withPicture.template !== 'android.app.Notification$BigPictureStyle') throw new Error(`template ${withPicture.template}`)
    const asked = pics.requests.filter((r) => r.status === 200)
    if (asked.length !== 1 || !asked[0].path.endsWith('/data/photos/geograph/8441617.jpg')) throw new Error(`the picture host saw ${JSON.stringify(pics.requests)}`)
    if (!asked[0].userAgent.startsWith('InterestingRocks/')) throw new Error(`user agent ${asked[0].userAgent}`)
    note(`big picture ${withPicture.picture.w}x${withPicture.picture.h} with "${withPicture.summaryText}", fetched once from the picture host (user agent ${asked[0].userAgent.split(' ')[0]})`)
    const shot = await shadeShot('shade-single-picture.png')
    note(`screenshot of the shade: ${shot}`)
    collapseShade()

    // The same walk again, inside the silence period: out to 400 m (far enough to count as having left) and back into the
    // radius at a walker's pace (injected with a minute between positions; positions a few seconds apart would be stopped by
    // the speed gate and prove nothing about the silence). The engine's own word for the last position says why.
    const before = await counts()
    const end = await injectWalk(leaveAndReturn(AX))
    const after = await counts()
    if (end.lastDecision !== 'idle') throw new Error(`the engine's decision on the return was "${end.lastDecision}"; the told place is inside its radius and should be left alone ("idle")`)
    if (after.stored !== before.stored || after.shown !== before.shown) throw new Error(`the same walk again gave ${after.stored - before.stored} more alerts (shown ${before.shown} -> ${after.shown})`)
    if (pics.requests.filter((r) => r.status === 200).length !== 1) throw new Error('the picture was fetched again for a place that was not told again')
    note('the same walk again, inside the 14-day silence, gave nothing')
  })
}, { apk: FIXTURE_APK, onFail: diagnose })

await scenario('EM-ALERT-03', 'Not now on the alert silences the place for 24 hours: silent at 23 hours, alerting at 25 [REQ-12]', async (note) => {
  await withPictures(async () => {
    await freshApp({ parkAt: ROUTE[0] })
    await goHome()
    await walk(ROUTE.slice(1))
    await waitNotification('the alert', (n) => n.tag?.startsWith('alert-') && !n.summary, { timeoutMs: 60_000 })
    await waitNotification('its picture', (n) => n.tag?.startsWith('alert-') && n.picture !== null, { timeoutMs: 30_000 })
    await tapShadeAction('Not now')
    collapseShade()
    await until('the alert to go from the shade', () => alertNotifications().length === 0, { timeoutMs: 15_000 })
    const s = await dumpState()
    const entry = s.engineState.fired.find((f) => f.placeId === AX.id)
    const now = deviceNowMs()
    if (!entry) throw new Error(`the place is not in the told places: ${JSON.stringify(s.engineState)}`)
    const hours = (entry.rearmMs - now) / 3_600_000
    if (hours < 23.5 || hours > 24.1) throw new Error(`Not now re-arms the place in ${hours.toFixed(2)} hours, not 24`)
    note(`Not now: the notification is gone and the place is told again in ${hours.toFixed(2)} hours`)

    // 23 hours on: the walk leaves and returns, and nothing comes.
    setClockOffset(23 * 3_600_000)
    const before = await counts()
    const mid = await injectWalk(leaveAndReturn(AX))
    const midCounts = await counts()
    if (mid.lastDecision !== 'idle' || midCounts.stored !== before.stored) throw new Error(`23 hours after Not now the engine decided "${mid.lastDecision}" and stored ${midCounts.stored - before.stored} alerts`)
    note('23 hours on (debug clock), the same walk gave nothing: the place was inside its radius and left alone')

    // 25 hours on: it comes (the same walk, the same speed, the same distances).
    setClockOffset(25 * 3_600_000)
    const beforeLate = await counts()
    await injectWalk(leaveAndReturn(AX))
    const late25 = await counts()
    // (the alert comes at the first position inside the radius; the later ones, told already, are left alone)
    if (late25.stored !== beforeLate.stored + 1) throw new Error(`25 hours after Not now ${late25.stored - beforeLate.stored} alerts were stored, not one`)
    const late = await waitNotification('the alert after 25 hours', (n) => n.tag?.startsWith('alert-') && !n.summary, { timeoutMs: 30_000 })
    note(`25 hours on, the walk alerts again: "${late.title}"`)
  })
}, { apk: FIXTURE_APK, onFail: diagnose })

await scenario('EM-ALERT-04', 'quiet hours suppress the alert, and it comes when they end [REQ-12]', async (note) => {
  await withPictures(async () => {
    // The device's local time in minutes since midnight, to make a quiet window that surrounds it.
    const parts = sh('date +%H:%M').trim().split(':').map(Number)
    const local = parts[0] * 60 + parts[1]
    const quiet = { enabled: true, startMin: (local + 1440 - 60) % 1440, endMin: (local + 60) % 1440 }
    await freshApp({ settings: { quietHours: quiet }, parkAt: ROUTE[0] })
    await goHome()
    await walk(ROUTE.slice(1))
    const quietCounts = await counts()
    if (quietCounts.stored !== 0 || quietCounts.shown !== 0) throw new Error(`an alert came inside quiet hours (${JSON.stringify(quiet)})`)
    note(`inside quiet hours ${quiet.startMin}-${quiet.endMin} (local ${local}) the walk past the place gave nothing`)
    // Quiet hours end (switched off here, as the person can): the next position inside the radius alerts.
    await setAlertSettings(QUIET_OFF)
    await goHome()
    // (walked back to 60 m south of the place, 35 m: a position nearer than the 5 m the request asks for would be dropped,
    // and one sent 35 m away at once would read as a vehicle to the fused provider's speed)
    await walk([[metresNorth(AX.lat, -60), AX.lon]])
    const a = await waitNotification('the alert when quiet hours end', (n) => n.tag?.startsWith('alert-') && !n.summary, { timeoutMs: 60_000 })
    note(`quiet hours off, the next position inside the radius alerts: "${a.title}"`)
  })
}, { apk: FIXTURE_APK, onFail: diagnose })

void adb
void join
void OUT
void screenshot
void notifications
