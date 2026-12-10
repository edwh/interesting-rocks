#!/usr/bin/env node
// EM-ALERT-10: the life of the foreground service. Swiping the app away from the recent apps leaves exploring running (and a
// walk past a place still alerts); Stop on the notice stops it; after a force-stop there is no silent restart: no service,
// no notice and no position request for as long as the phone is watched; opening the app then resumes exploring with no
// question, because a force-stop is not a Stop (decision I-34); and after Stop, a force-stop and opening, it stays off.
//
//   node scripts/app/emulator/em-alert-life.mjs        prints PASSED or FAILED
import { join } from 'node:path'
import { APP_ID, OUT, adb, forceStop, launch, scenario, settledScreenshot, sh, until, waitReady } from './lib/emu.mjs'
import { startPicServer } from './lib/picserver.mjs'
import { FIXTURE_APK, PIC_PORT, PLACES, alertNotifications, approach, collapseShade, diagnose, dumpState, freshApp, goHome, notifications, pluginCalls, serviceInfo, statusNotice, tapShadeAction, walk, waitNotification } from './lib/alerts.mjs'
import { ROOT } from './lib/emu.mjs'

const AX = PLACES.axbridge
const ROUTE = approach(AX, { fromM: 600, endM: 25, steps: 4 })
const inRecents = () => /Recent #\d+: Task\{[^}]*A=\d+:io\.github\.edwh\.interestingrocks\.dev/.test(sh('dumpsys activity recents', { allowFail: true }))
const gpsRequestOpen = () => /gps provider request = ProviderRequest\[(?!OFF)/.test(sh('dumpsys location | grep "gps provider request =" | tail -1', { allowFail: true }))

await scenario('EM-ALERT-10', 'swiping the app away leaves exploring running, Stop stops it, after a force-stop nothing restarts it until the app is opened, which resumes it (I-34), and after Stop it stays off [REQ-12]', async (note) => {
  const pics = await startPicServer({ root: ROOT, port: PIC_PORT })
  try {
    await freshApp({ parkAt: ROUTE[0] })
    if (!serviceInfo().foreground) throw new Error('the service is not in the foreground')

    // Swipe the app away from the recent apps.
    // A swipe on the recents screen is sometimes taken for a tap while the screen is still moving: look at the result and try again.
    let gone = false
    for (let attempt = 1; attempt <= 4 && !gone; attempt++) {
      adb(['shell', 'input', 'keyevent', 'KEYCODE_APP_SWITCH'])
      await until('the recent apps', () => inRecents(), { timeoutMs: 15_000 })
      // The key is sometimes not taken and the app stays in front (10 December 2026, twice, failure-EM-ALERT-10.png: the
      // map, no recents screen): that attempt is lost, and the next presses the key again.
      const shown = await until('the recents screen to settle', () => sh('dumpsys activity activities | grep topResumedActivity', { allowFail: true }).includes('launcher'), { timeoutMs: 10_000 }).then(() => true, () => false)
      if (!shown) continue
      await settledScreenshot(join(OUT, 'recents.png'))
      adb(['shell', 'input', 'swipe', '540', '1300', '540', '150', '120'])
      gone = await until('the app to leave the recent apps', () => !inRecents(), { timeoutMs: 8_000 }).then(() => true, () => false)
    }
    if (!gone) throw new Error('the app would not leave the recent apps after four swipes (see build/emulator/recents.png)')
    await goHome()
    const svc = serviceInfo()
    if (!svc.present || !svc.foreground) throw new Error(`after the swipe the service is ${JSON.stringify(svc)}`)
    if ((await dumpState()).status.state !== 'running') throw new Error('the plugin no longer says running after the swipe')
    if (!statusNotice()) throw new Error('the running notice went with the app')
    note('the app was swiped away from the recent apps: the foreground service, its notice and the plugin state (running) are all still there')

    // And it still works: a walk past the place alerts.
    await walk(ROUTE.slice(1))
    const alert = await waitNotification('the alert after the swipe', (n) => n.tag?.startsWith('alert-') && !n.summary, { timeoutMs: 60_000 })
    note(`a walk past the place after the swipe still alerts: "${alert.title}"`)
    collapseShade()

    // Stop on the notice.
    await tapShadeAction('Stop')
    await until('the service to stop', () => !serviceInfo().foreground, { timeoutMs: 20_000 })
    await until('the running notice to go', () => !statusNotice(), { timeoutMs: 20_000 })
    collapseShade()
    if ((await dumpState()).status.state !== 'off') throw new Error('the plugin does not say off after Stop')
    await until('the position request to close', () => !gpsRequestOpen(), { timeoutMs: 20_000 })
    note('Stop on the notice: the service is gone, the notice is gone and the position request is closed')

    // Start again, then a force-stop: nothing may bring exploring back by itself.
    const l1 = launch()
    await waitReady(l1.since)
    const { debugLink } = await import('./lib/alerts.mjs')
    debugLink('explore-start')
    await until('exploring to run again', async () => (await dumpState()).status.state === 'running', { timeoutMs: 30_000, everyMs: 700 })
    forceStop()
    await until('the service to be gone after the force-stop', () => !serviceInfo().present, { timeoutMs: 20_000 })
    // Play services closes the GPS request a moment after the process ends (seen once on 9 December): wait for that,
    // then watch that nothing opens it again.
    await until('the position request to close after the force-stop', () => !gpsRequestOpen(), { timeoutMs: 20_000 })
    // Watch for a restart for 25 seconds (a sticky service would be back within a few).
    const watchUntil = Date.now() + 25_000
    while (Date.now() < watchUntil) {
      const seen = { service: serviceInfo(), notice: Boolean(statusNotice()), gps: gpsRequestOpen() ? sh('dumpsys location | grep -E "gps provider (request =|\\+registration)" | tail -3', { allowFail: true }).trim() : false }
      if (seen.service.present || seen.notice || seen.gps) throw new Error(`after the force-stop something came back: ${JSON.stringify(seen)}`)
      await new Promise((r) => setTimeout(r, 2000))
    }
    note('after a force-stop, 25 seconds of watching: no service, no running notice, no position request')

    // Decision I-34: a force-stop is not a Stop. Opening the app resumes exploring, with no question.
    const l2 = launch()
    await waitReady(l2.since)
    await until('exploring to resume on opening', async () => (await dumpState()).status.state === 'running' && serviceInfo().foreground, { timeoutMs: 30_000, everyMs: 700 })
    const calls = pluginCalls(l2.since)
    if (!calls.includes('start')) throw new Error(`the start-up did not call start: ${calls}`)
    if (calls.includes('requestPermissions')) throw new Error('the start-up asked for a permission')
    note('opening the app after the force-stop: exploring runs again (start called, no question asked, the service in the foreground)')

    // Stop pressed, then the app killed and opened: it stays off.
    await tapShadeAction('Stop')
    await until('the service to stop', () => !serviceInfo().foreground, { timeoutMs: 20_000 })
    collapseShade()
    if ((await dumpState()).status.state !== 'off') throw new Error('the plugin does not say off after Stop')
    forceStop()
    await until('the app to be gone', () => !serviceInfo().present, { timeoutMs: 20_000 })
    const l3 = launch()
    await waitReady(l3.since)
    // Give a resume that should not happen the time it would take.
    await new Promise((r) => setTimeout(r, 8000))
    const calls3 = pluginCalls(l3.since)
    if (calls3.includes('start') || calls3.includes('requestPermissions')) throw new Error(`after Stop and a force-stop the start-up called ${calls3.filter((c) => c === 'start' || c === 'requestPermissions')}`)
    const st = await dumpState()
    if (st.status.state !== 'off' || serviceInfo().foreground) throw new Error(`after Stop, a force-stop and opening the state is ${st.status.state} and the service ${JSON.stringify(serviceInfo())}`)
    note('Stop, then a force-stop, then opening the app: no start call, the plugin says off, no service')
  } finally {
    await pics.close()
    void alertNotifications
    void notifications
    void APP_ID
  }
}, { apk: FIXTURE_APK, onFail: diagnose })
