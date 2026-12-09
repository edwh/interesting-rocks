#!/usr/bin/env node
// EM-ALERT-08 and 09: several places and a picture that cannot be fetched.
//   08  places close together (four of a trail within 100 m of the same spot) become one alert "4 places near you" with the
//       one action Not now and no picture; a second alert (another place) joins it under the group's summary.
//   09  with the picture host unreachable (nothing listening on the port the phone reaches as 10.0.2.2), and again with it
//       reachable but answering 503, the text alert still arrives, with no picture, and the failure is kept as a code
//       in the diagnostics (never an address).
//
//   node scripts/app/emulator/em-alert-group.mjs        prints PASSED or FAILED for each
import { ROOT, scenario } from './lib/emu.mjs'
import { startPicServer } from './lib/picserver.mjs'
import { FIXTURE_APK, PIC_PORT, PLACES, alertNotifications, approach, diagnose, dumpState, freshApp, goHome, injectWalk, metresNorth, notifications, shadeShot, collapseShade, walk, waitNotification } from './lib/alerts.mjs'

const AX = PLACES.axbridge
const COSTESSEY = { id: 'geo-1995331', name: "Green Man, St Edmund's Church, Costessey", lat: 52.66674, lon: 1.21809 }
// The middle of the four trail places (all within 100 m of it); the walk comes from the south in three jumps.
const TRAIL_MID = { lat: 52.48412, lon: -1.9112925 }
const TRAIL_ROUTE = [[metresNorth(TRAIL_MID.lat, -600), TRAIL_MID.lon], [metresNorth(TRAIL_MID.lat, -250), TRAIL_MID.lon], [TRAIL_MID.lat, TRAIL_MID.lon]]
const southOf = (p, m) => [metresNorth(p.lat, -m), p.lon]

await scenario('EM-ALERT-08', 'places close together become one grouped alert, and a second alert joins it under a summary [REQ-12]', async (note) => {
  const pics = await startPicServer({ root: ROOT, port: PIC_PORT })
  try {
    await freshApp({ parkAt: TRAIL_ROUTE[0] })
    await goHome()
    // Real positions at walking pace to 250 m south, then the last step to the middle of the trail put in with its time
    // (a minute and more for 250 m): a paced walk of real positions would come into one place's radius before the others.
    await walk(TRAIL_ROUTE.slice(1, 2))
    await injectWalk([TRAIL_ROUTE[2], [metresNorth(TRAIL_MID.lat, 5), TRAIL_MID.lon]], { stepMs: 70_000 })
    const cluster = await waitNotification('the grouped alert', (n) => n.tag?.startsWith('alert-') && !n.summary, { timeoutMs: 60_000 })
    if (alertNotifications().length !== 1) throw new Error(`${alertNotifications().length} alerts, not one`)
    if (cluster.title !== '4 places near you') throw new Error(`title "${cluster.title}"`)
    if (cluster.channel !== 'nearby_buzz_v1') throw new Error(`channel ${cluster.channel}`)
    if (cluster.actions.join() !== 'Not now') throw new Error(`actions ${cluster.actions}`)
    if (cluster.picture !== null) throw new Error('a picture on a grouped alert')
    if (cluster.group !== 'io.github.edwh.interestingrocks.NEARBY') throw new Error(`group ${cluster.group}`)
    if (!/ and 3 more$/.test(cluster.text ?? '')) throw new Error(`text "${cluster.text}"`)
    const names = ['CHARTISTS', 'MATTHEW BOULTON', 'ANCHOR', 'HIS NIBS'].filter((n) => cluster.raw.includes(n))
    if (names.length !== 4) throw new Error(`the lines name ${names.join(', ')} of the four places:\n${cluster.raw.slice(0, 1500)}`)
    if (pics.requests.length !== 0) throw new Error('a picture was asked for a grouped alert')
    note(`one grouped alert: "${cluster.title}", text "${cluster.text}", the lines name all four places, the single action ${cluster.actions.join(', ')}, no picture asked for, group ${cluster.group}`)
    const stored = await dumpState()
    if (stored.alerts.length !== 1 || JSON.parse(stored.alerts[0].placeIds).length !== 4 || stored.alerts[0].kind !== 'cluster') throw new Error(`stored alerts ${JSON.stringify(stored.alerts)}`)
    const clusterShot = await shadeShot('shade-grouped-alert.png')
    collapseShade()

    // A second alert, for another place 150 km away (positions put in with a minute between them: a person did not teleport).
    await injectWalk([southOf(AX, 60), southOf(AX, 25)], { stepMs: 70_000 })
    await waitNotification('the second alert', (n) => n.tag?.startsWith('alert-') && !n.summary && n.title === AX.name, { timeoutMs: 30_000 })
    // (Android also makes a summary of its own for a while, in the group "Aggregate_AlertingSection": the app's is the one in its group.)
    const summary = await waitNotification("the app's group summary", (n) => n.summary && n.group === 'io.github.edwh.interestingrocks.NEARBY', { timeoutMs: 30_000 })
    if (summary.title !== '2 alerts near you') throw new Error(`summary title "${summary.title}"`)
    if (summary.actions.length !== 0) throw new Error(`the summary has actions ${summary.actions}`)
    const live = alertNotifications()
    if (live.length !== 2) throw new Error(`${live.length} alerts under the summary`)
    note(`a second alert joined the first under the summary "${summary.title}"; two alerts, one group`)
    const shot = await shadeShot('shade-grouped-with-summary.png')
    note(`screenshots of the shade: ${clusterShot} and ${shot}`)
    collapseShade()
  } finally {
    await pics.close()
  }
}, { apk: FIXTURE_APK, onFail: diagnose })

await scenario('EM-ALERT-09', 'with the picture host unreachable, or answering 503, the text alert still arrives and the failure is a code in the diagnostics [REQ-12]', async (note) => {
  // First the host is not there at all.
  await freshApp()
  await goHome()
  await injectWalk([southOf(AX, 60), southOf(AX, 25)], { stepMs: 70_000 })
  const text = await waitNotification('the text alert', (n) => n.tag?.startsWith('alert-') && !n.summary && n.title === AX.name, { timeoutMs: 30_000 })
  // Signed out (a fresh app), so no Mark visited (I-25).
  if (text.channel !== 'nearby_buzz_v1' || text.actions.join() !== 'Directions,Not now') throw new Error(`the text alert is ${JSON.stringify({ channel: text.channel, actions: text.actions })}`)
  const diag1 = await waitDiag('picture_offline')
  if (notifications().find((n) => n.tag === text.tag)?.picture !== null) throw new Error('a picture appeared although the host is not there')
  note(`host unreachable: the text alert "${text.title}: ${text.text}" arrived with no picture; the diagnostics hold the code ${diag1}`)

  // Then the host is there and answers 503.
  const pics = await startPicServer({ root: ROOT, port: PIC_PORT })
  try {
    pics.setDown(true)
    await injectWalk([southOf(COSTESSEY, 60), southOf(COSTESSEY, 25)], { stepMs: 70_000 })
    const second = await waitNotification('the second text alert', (n) => n.tag?.startsWith('alert-') && !n.summary && n.title === COSTESSEY.name, { timeoutMs: 30_000 })
    const diag2 = await waitDiag('picture_http')
    if (second.picture !== null) throw new Error('a picture appeared from a 503')
    if (pics.requests.length < 1 || pics.requests.some((r) => r.status !== 503)) throw new Error(`the host saw ${JSON.stringify(pics.requests)}`)
    note(`host answering 503: the text alert "${second.title}" arrived with no picture; the diagnostics hold ${diag2}`)
    const entries = JSON.stringify((await dumpState()).diag)
    if (/10\.0\.2\.2|7450|http:/.test(entries)) throw new Error(`the diagnostics hold an address: ${entries}`)
    note('no address in the diagnostics')
  } finally {
    await pics.close()
  }
}, { apk: FIXTURE_APK, onFail: diagnose })

async function waitDiag(code) {
  const { until } = await import('./lib/emu.mjs')
  const s = await until(`the diagnostic ${code}`, async () => {
    const st = await dumpState()
    return st.diag.some((d) => JSON.stringify(d).includes(code)) ? st : null
  }, { timeoutMs: 30_000, everyMs: 700 })
  return JSON.stringify(s.diag.find((d) => JSON.stringify(d).includes(code)))
}

void approach
