#!/usr/bin/env node
// EM-ALERT-01: exploring is set up from the app's own Nearby alerts screen with nothing granted, the way a person does it,
// and then runs. Choosing the mode is the only tap the set-up needs (decision I-28): the explanation first, and after its
// Continue the system's two permission dialogs follow by themselves (notifications allowed; location refused once, the
// card's "Ask again", refused again, which the phone makes final, and the screen then says so and offers the phone's
// settings); the permission given there as a person would give it, and coming back carries on by itself to the start;
// the ongoing notice with its Stop button (the foreground service of type location), the hand-over to the plugin in the
// order of alerts.md 7.4 with the data files where the installer put them, and Stop from the notice. The screens of the
// app are a WebView that UI Automator cannot read, so the app's own beacons say where it is; the system's dialogs and
// the shade are read with UI Automator.
//
// Changed for I-27 and I-28: the taps on the card's "Allow" buttons and on Start are gone, "Ask again" is tapped where
// the one-line card puts its button (the same place as "Open settings"), and the fresh start answers the first-start
// offer with Back. Run and passed on emulator-5580 on 9 December, after the wait for the location dialog was added.
//
//   node scripts/app/emulator/em-alert-setup.mjs        prints PASSED or FAILED
import { join } from 'node:path'
import { APP_ID, OUT, adb, forceStop, launch, scenario, settledScreenshot, sh, until, waitBeacon, waitReady } from './lib/emu.mjs'
import { FIXTURE_APK, LOCATION_FGS_TYPE, collapseShade, debugLink, diagnose, dumpState, freshApp, goHome, notifications, pluginCalls, serviceInfo, setHighAccuracy, stateBeacon, statusNotice, tapNode, tapShadeAction, uiNodes } from './lib/alerts.mjs'

const DONT_ALLOW = 'Don’t allow'
const tapAt =(x, y) => adb(['shell', 'input', 'tap', String(x), String(y)])
// Where the buttons of the Nearby alerts screen are on the project's virtual device (1080 x 2400); each tap is checked by
// the state the app reports afterwards, so a layout change shows up as a failure here and not as a wrong pass.
// "Ask again" sits where "Open settings" does: both cards have a two-line sentence above their one button.
const AT = { radioExploring: [68, 888], continueDisclosure: [540, 2092], askAgain: [540, 508], openSettings: [540, 508] }

async function alertsState() {
  const since = debugLink('alerts-state')
  const b = await waitBeacon('alerts-state', { since, timeoutMs: 15_000 })
  return `${b.mode}/${b.state}`
}
async function waitState(want, what) {
  return until(`${what}: the screen's state to be ${want}`, async () => ((await alertsState()) === want ? want : null), { timeoutMs: 25_000, everyMs: 700 })
}
/** The system's location question is on the screen (its "While using the app" button, which only that dialog has). */
const locationDialog = () =>
  until('the location dialog', () => uiNodes().some((n) => n.id === 'com.android.permissioncontroller:id/permission_allow_foreground_only_button') || null, { timeoutMs: 20_000, everyMs: 700 })
const permission = (name) => /granted=(true|false)/.exec(sh(`dumpsys package ${APP_ID} | grep "android.permission.${name}: granted"`, { allowFail: true }))?.[1]
const fixedByUser = () => /android.permission.ACCESS_FINE_LOCATION: granted=false, flags=\[[^\]]*USER_FIXED/.test(sh(`dumpsys package ${APP_ID} | grep "android.permission.ACCESS_FINE_LOCATION: granted"`, { allowFail: true }))

await scenario('EM-ALERT-01', 'exploring is set up from the app\'s own screen, with the explanation, both permission dialogs and the refusal, and runs with its notice and Stop [REQ-12]', async (note) => {
  await freshApp({ grant: false, settings: null, high: false, explore: false })
  setHighAccuracy(true)

  // The hand-over in the design's order (alerts.md 2.2 and 7.4): configure, setDataFiles, drainOutbox, setMarks, takeTaps, getStatus.
  forceStop()
  const launched = launch()
  await waitReady(launched.since)
  const calls = pluginCalls(launched.since)
  const order = ['configure', 'setDataFiles', 'drainOutbox', 'setMarks', 'takeTaps', 'getStatus']
  const head = calls.filter((c) => order.includes(c)).slice(0, order.length)
  if (head.join() !== order.join()) throw new Error(`the page called the plugin in this order: ${calls.join(', ')}; the design says ${order.join(', ')}`)
  note(`start-up stage B calls the plugin in the design's order: ${order.join(' > ')} (no permission asked: ${calls.includes('requestPermissions') ? 'ASKED' : 'not asked'})`)
  if (calls.includes('requestPermissions') || calls.includes('start')) throw new Error('start-up asked for a permission or started exploring')

  // The data files given to the plugin are the ones the installer laid out.
  const meta = (await dumpState()).meta
  const files = sh(`run-as ${APP_ID} ls no_backup/data/points databases`, { allowFail: true })
  const pointsName = meta.points_path.split('/').pop()
  const dbName = meta.places_path.split('/').pop()
  if (!meta.points_path.includes('/no_backup/data/points/') || !files.includes(pointsName)) throw new Error(`the points file ${meta.points_path} is not where the installer put it:\n${files}`)
  if (!meta.places_path.includes('/databases/') || !files.includes(dbName)) throw new Error(`the places database ${meta.places_path} is not where the installer put it:\n${files}`)
  const active = JSON.parse(sh(`run-as ${APP_ID} cat no_backup/data/active.json`))
  if (!meta.points_path.endsWith(active.current.pointsFile) || meta.data_version !== active.current.dataVersion || meta.content_hash !== active.current.contentHash) {
    throw new Error(`the plugin's data (${meta.data_version}, ${pointsName}) is not what active.json names (${active.current.dataVersion}, ${active.current.pointsFile})`)
  }
  note(`data files handed over: ${pointsName} and ${dbName}, version ${meta.data_version}, as active.json names them`)

  // The screen.
  debugLink('route', { path: '/alerts' })
  await until('the Nearby alerts page', async () => ((await stateBeacon()).route === '/alerts' ? true : null), { timeoutMs: 20_000, everyMs: 500 })
  await waitState('off/off', 'before anything is chosen')
  tapAt(...AT.radioExploring)
  await waitState('exploring/needs_disclosure', 'after choosing exploring')
  await settledScreenshot(join(OUT, 'alerts-explanation.png'))
  note('the explanation (disclosure) is on screen before any permission is asked: build/emulator/alerts-explanation.png')
  if (permission('POST_NOTIFICATIONS') !== 'false' || permission('ACCESS_FINE_LOCATION') !== 'false') throw new Error('a permission is already granted before the person has been asked')

  // Continue is the last tap of the app's own before the system asks: the notification dialog comes by itself.
  tapAt(...AT.continueDisclosure)
  await tapNode({ id: 'com.android.permissioncontroller:id/permission_allow_button' })
  await until('notifications to be granted', () => permission('POST_NOTIFICATIONS') === 'true', { timeoutMs: 15_000 })
  note('after Continue the notification dialog came by itself and was allowed')

  // The location dialog follows by itself. The refused path, once: Don't allow twice (the phone then stops asking).
  // Wait for the location dialog's own button first: the notification dialog, still fading, has a "Don't allow" too, at
  // the place where the location dialog puts "While using the app" (a tap there granted location, seen 9 December).
  await locationDialog()
  await tapNode({ text: DONT_ALLOW }) // the dialog's button, whatever resource id this Android version gives it
  await waitState('exploring/needs_location', 'after the first refusal (the person may be asked again; the card says "Ask again")')
  note('the location dialog came by itself after notifications; refused once, the card offers "Ask again"')
  tapAt(...AT.askAgain)
  await locationDialog()
  await tapNode({ text: DONT_ALLOW })
  await until('the second refusal to be final', () => fixedByUser(), { timeoutMs: 15_000 })
  await waitState('exploring/location_refused', 'after the second refusal')
  await settledScreenshot(join(OUT, 'alerts-refused.png'))
  note('location refused twice: the phone made it final and the screen says location is off with only "Open settings": build/emulator/alerts-refused.png')
  const start = await until('Start must not run', async () => ((await dumpState()).status.state), { timeoutMs: 5_000 })
  if (start !== 'off') throw new Error(`exploring is ${start} although location was refused`)

  // Out to the phone's settings and back, with the permission given there.
  tapAt(...AT.openSettings)
  await until('the phone settings', () => sh('dumpsys activity activities | grep topResumedActivity', { allowFail: true }).includes('com.android.settings'), { timeoutMs: 20_000 })
  for (const p of ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION']) adb(['shell', 'pm', 'grant', APP_ID, `android.permission.${p}`])
  adb(['shell', 'input', 'keyevent', 'KEYCODE_BACK'])
  await until('the app again', () => sh('dumpsys activity activities | grep topResumedActivity', { allowFail: true }).includes(APP_ID), { timeoutMs: 20_000 })

  // Coming back carries on by itself (I-28): no Start tap.
  await until('exploring to run', async () => (await dumpState()).status.state === 'running', { timeoutMs: 30_000, everyMs: 700 })
  await waitState('exploring/running', 'after coming back from the phone settings')
  note('back from the phone settings the screen read the permission again and exploring started by itself')
  const svc = await until('the foreground service', () => (serviceInfo().foreground ? serviceInfo() : null), { timeoutMs: 15_000 })
  if (svc.types !== LOCATION_FGS_TYPE) throw new Error(`the service's foreground type is 0x${svc.types.toString(16)}, not location (0x8)`)
  const notice = await until('the running notice', () => statusNotice() ?? null, { timeoutMs: 15_000 })
  if (notice.channel !== 'explore_status_v1' || notice.title !== 'Exploring' || notice.actions.join() !== 'Stop' || !notice.ongoing) {
    throw new Error(`the running notice is ${JSON.stringify({ channel: notice.channel, title: notice.title, actions: notice.actions, ongoing: notice.ongoing })}`)
  }
  const st = await dumpState()
  // The first plan is level 1 (alerts.md 4.7) until a position moves it: a request is often answered at once with the
  // phone's last position, and even a coarse one moves the plan (4.4 step 2).
  if (st.status.lastFixAtMs === null && st.plan.level !== 1) throw new Error(`the first plan, before any position, is ${JSON.stringify(st.plan)}`)
  note(`exploring runs: foreground service of type location, ongoing notice "${notice.title}: ${notice.text}" on ${notice.channel} with the action Stop; plan level ${st.plan.level} ${st.plan.priority} (${st.status.lastFixAtMs === null ? 'no position yet' : `after a position, the engine said "${st.lastDecision}"`})`)
  await settledScreenshot(join(OUT, 'alerts-running.png'))
  await goHome()

  // Stop from the notice, with the app off the screen.
  await tapShadeAction('Stop')
  await until('exploring to stop', async () => (await dumpState()).status.state === 'off', { timeoutMs: 20_000, everyMs: 700 })
  collapseShade()
  if (serviceInfo().present && serviceInfo().foreground) throw new Error('the service is still in the foreground after Stop')
  if (notifications().some((n) => n.id === 1)) throw new Error('the running notice is still there after Stop')
  const after = await dumpState()
  if (after.meta.explore_enabled !== '0') throw new Error(`explore_enabled is ${after.meta.explore_enabled} after Stop`)
  note('Stop on the notice: the service is gone, the notice is gone, explore_enabled is 0')
}, { apk: FIXTURE_APK, grant: false, onFail: diagnose })
