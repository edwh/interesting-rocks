#!/usr/bin/env node
// EM-ALERT-10: the life of the foreground service. Swiping the app away from the recent apps leaves exploring running (and a
// walk past a place still alerts); Stop on the notice stops it; and after a force-stop there is no silent restart: no service,
// no notice and no position request for as long as the phone is watched, and the app's next start does not start it either.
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

await scenario('EM-ALERT-10', 'swiping the app away leaves exploring running, Stop stops it, and after a force-stop nothing restarts it [REQ-12]', async (note) => {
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
      await until('the recents screen to settle', () => sh('dumpsys activity activities | grep topResumedActivity', { allowFail: true }).includes('launcher'), { timeoutMs: 15_000 })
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
    // Watch for a restart for 25 seconds (a sticky service would be back within a few).
    const watchUntil = Date.now() + 25_000
    while (Date.now() < watchUntil) {
      if (serviceInfo().present || statusNotice() || gpsRequestOpen()) throw new Error(`after the force-stop something came back: service ${JSON.stringify(serviceInfo())}, notice ${Boolean(statusNotice())}, position request ${gpsRequestOpen()}`)
      await new Promise((r) => setTimeout(r, 2000))
    }
    note('after a force-stop, 25 seconds of watching: no service, no running notice, no position request')

    // The app's next start does not start it either; the status says it was stopped by the system, and nothing is asked.
    const l2 = launch()
    await waitReady(l2.since)
    const calls = pluginCalls(l2.since)
    if (calls.includes('start') || calls.includes('requestPermissions')) throw new Error(`the start-up called ${calls.filter((c) => c === 'start' || c === 'requestPermissions')}`)
    const st = await dumpState()
    if (st.status.state === 'running' || serviceInfo().foreground) throw new Error(`after the next start the state is ${st.status.state} and the service ${JSON.stringify(serviceInfo())}`)
    note(`the next start of the app: no start call, the plugin says ${st.status.state}${st.status.pausedReason ? ' (' + st.status.pausedReason + ')' : ''}, no service`)
  } finally {
    await pics.close()
    void alertNotifications
    void notifications
    void APP_ID
  }
}, { apk: FIXTURE_APK, onFail: diagnose })
