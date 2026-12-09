#!/usr/bin/env node
// EM-ALERT-05 and 06: what the buttons and the body of an alert do.
//   05  Mark visited on the notification, with the app's screen closed, becomes a visited mark in the app after its next
//       start, exactly once (also after another start), and the place is not told again.
//   06  A tap on the alert opens that place's card on a cold start (the app's process gone) and on a warm one (the app
//       behind other apps), once each, and a second delivery of the same tap opens nothing.
//
//   05 needs a test server on this machine (server/README.md: ROCKS_ENV=test, LISTEN=127.0.0.1:7456 and REVIEW_EMAIL set to
//   lib/alerts.mjs's REVIEW_EMAIL, or IR_TEST_SERVER and IR_REVIEW_EMAIL to say otherwise): it signs in as the store reviewer.
//
//   node scripts/app/emulator/em-alert-actions.mjs        prints PASSED or FAILED for each
import { join } from 'node:path'
import { APP_ID, OUT, adb, forceStop, launch, scenario, settledScreenshot, sh, until, waitReady } from './lib/emu.mjs'
import { startPicServer } from './lib/picserver.mjs'
import { FIXTURE_APK, PIC_PORT, PLACES, TEST_SERVER, alertNotifications, approach, collapseShade, debugLink, diagnose, dumpState, freshApp, goHome, notifications, setHighAccuracy, signInAsReviewer, startExploring, stateBeacon, tapShadeAction, tapShadeTitle, walk, waitNotification, waitBeacon } from './lib/alerts.mjs'
import { ROOT } from './lib/emu.mjs'

const AX = PLACES.axbridge
const ROUTE = approach(AX, { fromM: 600, endM: 25, steps: 4 })
// The user database keeps a rollback journal: a read while the app writes (its sync, the outbox) is refused as busy, which
// read as an empty answer here and failed EM-ALERT-05 with "the visited row is """; the shell now waits up to 10 s for it.
const userDb = (sql) => sh(`run-as ${APP_ID} sqlite3 -cmd '.timeout 10000' databases/meSQLite.db "${sql}"`, { allowFail: true }).trim()

async function withPictures(fn) {
  const pics = await startPicServer({ root: ROOT, port: PIC_PORT })
  try {
    return await fn(pics)
  } finally {
    await pics.close()
  }
}

async function alertOnShade() {
  await walk(ROUTE.slice(1))
  return waitNotification('the alert', (n) => n.tag?.startsWith('alert-') && !n.summary, { timeoutMs: 60_000 })
}

const marksNow = async (since) => (await waitBeacon('marks', { since, timeoutMs: 30_000 }))

await scenario('EM-ALERT-05', 'Mark visited on the notification, with the app closed, is one visited mark in the app after the next start, exactly once [REQ-12][REQ-09]', async (note) => {
  await withPictures(async () => {
    // Signed in (decision I-25: a signed-out phone's alert has no Mark visited), then exploring, as freshApp would start it.
    await freshApp({ parkAt: ROUTE[0], explore: false })
    await signInAsReviewer()
    note(`signed in as the store reviewer at ${TEST_SERVER}; the plugin may offer Mark visited`)
    setHighAccuracy(true) // the hook is in memory only, and signing in started the app again
    await startExploring()
    await until('the first position', async () => (await dumpState()).status.lastFixAtMs !== null, { timeoutMs: 60_000, everyMs: 700 })
    await goHome()
    const alert = await alertOnShade()
    if (alert.actions.join() !== 'Mark visited,Directions,Not now') throw new Error(`signed in, the alert's actions are ${alert.actions}`)
    // The app's process is gone (killed, as the system does): the button starts a process for the receiver alone, with no
    // page to hear about the visit, so the visit waits in the plugin's outbox.
    const pid = sh(`pidof ${APP_ID}`).trim()
    sh(`run-as ${APP_ID} kill -9 ${pid}`)
    await until('the process to be gone', () => sh(`pidof ${APP_ID}`, { allowFail: true }).trim() !== pid, { timeoutMs: 20_000 })
    // The kill posts "Exploring paused" above the alert, so the alert's own row is the one to open if it is collapsed.
    await tapShadeAction('Mark visited', { ofTitle: alert.title })
    collapseShade()
    // The notification is replaced by the confirmation (alerts.md 7.2 step 4).
    const done = await waitNotification('the confirmation', (n) => n.tag === alert.tag && n.title === 'Marked visited', { timeoutMs: 20_000 })
    if (done.text !== AX.name) throw new Error(`confirmation text "${done.text}"`)
    if (done.actions.length !== 0) throw new Error(`the confirmation has actions: ${done.actions}`)
    note(`the notification became "${done.title}: ${done.text}" on ${done.channel}, with no actions`)
    const st = await dumpState()
    if (st.outbox.length !== 1 || st.outbox[0].placeId !== AX.id || st.outbox[0].acked !== '0') throw new Error(`the outbox is ${JSON.stringify(st.outbox)}`)
    if (st.marks.visited !== 1) throw new Error(`the plugin's visited mark count is ${st.marks.visited}`)
    // Decision I-36: the row records the account signed in when the button was tapped, the one whose marks the phone holds.
    const holder = userDb(`SELECT value FROM sync_state WHERE key = 'marks.account'`)
    if (holder === '' || st.outbox[0].account !== holder) throw new Error(`the outbox row's account is ${st.outbox[0].account}, the phone holds the marks of "${holder}"`)
    note('the plugin wrote one outbox row (not yet acknowledged), for the account signed in, and set the visited bit in one transaction')

    // The app is opened from nothing.
    forceStop()
    const first = launch()
    await waitReady(first.since)
    await until('the visited mark', () => userDb(`SELECT count(*) FROM visited WHERE place_id = '${AX.id}' AND removed = 0`) === '1', { timeoutMs: 30_000 })
    const row = userDb(`SELECT place_id, source, snap_name FROM visited WHERE place_id = '${AX.id}'`)
    if (!row.includes('|notification|')) throw new Error(`the visited row is "${row}" (its source should be notification)`)
    const owner = userDb(`SELECT account FROM visited WHERE place_id = '${AX.id}'`)
    if (owner !== holder) throw new Error(`the visit belongs to "${owner}", not to the account that marked it`)
    const marks = await marksNow(debugLink('marks'))
    if (marks.visited !== 1) throw new Error(`the app counts ${marks.visited} visited places after the first start`)
    const drained = await dumpState()
    if (drained.outbox.length !== 0) throw new Error(`the outbox still holds ${JSON.stringify(drained.outbox)} after the app applied it`)
    note(`after the next start the app holds one visited mark (${row}), and the plugin's outbox is empty`)

    // And exactly once: another start applies nothing more.
    forceStop()
    const second = launch()
    await waitReady(second.since)
    const again = await marksNow(debugLink('marks'))
    const rows = userDb(`SELECT count(*) FROM visited WHERE place_id = '${AX.id}'`)
    if (again.visited !== 1 || rows !== '1') throw new Error(`after a second start: ${again.visited} counted, ${rows} rows`)
    note('after a second start there is still exactly one visited mark')
  })
}, { apk: FIXTURE_APK, onFail: diagnose })

await scenario('EM-ALERT-06', 'a tap on the alert opens that place\'s card on a warm start (the app behind other apps), once [REQ-12]', async (note) => {
  await withPictures(async () => {
    await freshApp({ parkAt: ROUTE[0] })
    await goHome()
    const alert = await alertOnShade()
    const before = await dumpState()
    const alertId = before.alerts[0].alertId

    // Warm: the app is alive behind other apps.
    await tapShadeTitle(AX.name)
    await until('the app to come to the front', () => sh('dumpsys activity activities | grep topResumedActivity', { allowFail: true }).includes(APP_ID), { timeoutMs: 20_000 })
    await until("the place's card", async () => ((await stateBeacon()).layerDepth >= 1 ? true : null), { timeoutMs: 30_000, everyMs: 700 })
    await settledScreenshot(join(OUT, 'alert-tap-warm.png'))
    const warm = await dumpState()
    if (warm.alerts[0].consumed !== '1') throw new Error(`the alert row says consumed=${warm.alerts[0].consumed} after a warm tap`)
    note('warm tap: the app came to the front with a layer open (the card, build/emulator/alert-tap-warm.png) and the tap is consumed')

    // A second delivery of the same tap (Recents, rotation) opens nothing.
    adb(['shell', 'input', 'keyevent', 'KEYCODE_BACK'])
    await until('the card to close', async () => ((await stateBeacon()).layerDepth === 0 ? true : null), { timeoutMs: 15_000, everyMs: 500 })
    adb(['shell', 'am', 'start', '-n', `${APP_ID}/io.github.edwh.interestingrocks.MainActivity`, '-d', `ir-alert://tap/${alertId}`])
    await until('the app to be shown again', () => sh('dumpsys activity activities | grep topResumedActivity', { allowFail: true }).includes(APP_ID), { timeoutMs: 15_000 })
    const replay = await stateBeacon()
    if (replay.layerDepth !== 0) throw new Error(`the same tap, delivered again, opened ${replay.layerDepth} layers`)
    note('the same tap delivered again opened nothing')

    void alert
  })
}, { apk: FIXTURE_APK, onFail: diagnose })

await scenario('EM-ALERT-07', 'a tap on the alert opens that place\'s card on a cold start, once [REQ-12]', async (note) => {
  await withPictures(async () => {
    await freshApp({ parkAt: ROUTE[0] })
    await goHome()
    await alertOnShade()
    const alertId = (await dumpState()).alerts[0].alertId
    // The app's process ends while the alert is on the shade (the system does this under memory pressure; the notification stays).
    const pid = sh(`pidof ${APP_ID}`).trim()
    sh(`run-as ${APP_ID} kill -9 ${pid}`)
    await until('the process to be gone', () => sh(`pidof ${APP_ID}`, { allowFail: true }).trim() !== pid, { timeoutMs: 20_000 })
    if (!alertNotifications().some((n) => n.title === AX.name)) throw new Error('the alert went with the process')
    const since = Date.now()
    await tapShadeTitle(AX.name)
    await until('the app to come to the front', () => sh('dumpsys activity activities | grep topResumedActivity', { allowFail: true }).includes(APP_ID), { timeoutMs: 40_000 })
    await waitBeacon('stage-b-done', { since, timeoutMs: 90_000 })
    await until("the place's card", async () => ((await stateBeacon()).layerDepth >= 1 ? true : null), { timeoutMs: 30_000, everyMs: 700 })
    await settledScreenshot(join(OUT, 'alert-tap-cold.png'))
    const consumed = (await dumpState()).alerts.find((a) => a.alertId === alertId)
    if (consumed?.consumed !== '1') throw new Error(`the alert row says consumed=${consumed?.consumed} after a cold tap`)
    note('cold tap: the app started from nothing, handed over, took the pending tap, opened a layer (the card, build/emulator/alert-tap-cold.png) and consumed it')
    adb(['shell', 'input', 'keyevent', 'KEYCODE_BACK'])
    await until('the card to close', async () => ((await stateBeacon()).layerDepth === 0 ? true : null), { timeoutMs: 15_000, everyMs: 500 })
    // Back to the map, the tap is not replayed by a later start of the same process.
    await goHome()
    adb(['shell', 'am', 'start', '-n', `${APP_ID}/io.github.edwh.interestingrocks.MainActivity`])
    await until('the app to be shown again', () => sh('dumpsys activity activities | grep topResumedActivity', { allowFail: true }).includes(APP_ID), { timeoutMs: 15_000 })
    if ((await stateBeacon()).layerDepth !== 0) throw new Error('the cold tap was opened again on a later start')
    note('a later start of the app opens nothing more')
  })
}, { apk: FIXTURE_APK, onFail: diagnose })

void notifications
void collapseShade
void forceStop
void launch
