#!/usr/bin/env node
// EM-GPS-01: a position injected into the emulator (scripts/app/emulator.sh geo) reaches the app: the debug command
// `locate` starts watching the position as the locate button does, and each injected fix produces a `fix` beacon.
// A second, far away position produces another. The beacon never carries a coordinate.
//
//   node scripts/app/emulator/em-geo.mjs        prints PASSED or FAILED
import { join } from 'node:path'
import { OUT, adb, beacons, deviceNowMs, emulatorSh, forceStop, launch, scenario, sendLink, settledScreenshot, sh, until, waitBeacon, waitReady, APP_ID } from './lib/emu.mjs'
import { closeFirstStart } from './lib/alerts.mjs'

/** Sends the position again every poll until the app reports a fix after `since` (the emulator delivers a first fix late, TC problem 7). */
async function inject(lat, lon, since) {
  return until(`a fix beacon after the position ${lat}, ${lon}`, async () => {
    const r = emulatorSh('geo', String(lat), String(lon))
    if (r.status !== 0) throw new Error(r.out)
    return beacons().find((b) => b.name === 'fix' && b.at >= since)
  }, { timeoutMs: 60_000, everyMs: 1500 })
}

await scenario('EM-GPS-01', 'an injected position reaches the app as a fix [REQ-06]', async (note) => {
  adb(['shell', 'pm', 'grant', APP_ID, 'android.permission.ACCESS_FINE_LOCATION'])
  forceStop()
  const { since } = launch()
  await waitReady(since)
  await closeFirstStart(since) // the Welcome sheet of a first start, and the offer of nearby alerts after it (I-27)

  const t0 = sendLink('interestingrocks://debug/locate')
  note('debug command locate sent')
  // Cerne Abbas Giant, Dorset.
  const fix1 = await inject(50.8137, -2.47474, t0)
  note(`first position: fix beacon ${JSON.stringify({ acc: fix1.acc, nearest: fix1.nearest, dm: fix1.dm })} after ${fix1.at - t0} ms`)
  if (fix1.acc === undefined && fix1.nearest === undefined) throw new Error(`the fix beacon has neither acc nor nearest: ${JSON.stringify(fix1)}`)
  if (JSON.stringify(fix1).match(/50\.8|2\.47|lat|lon/)) throw new Error(`the fix beacon looks like it carries a coordinate: ${JSON.stringify(fix1)}`)

  // The phone's own view of it (the app read it from Android's location service, so Android must hold it too).
  const dump = sh('dumpsys location | grep -m3 "last location"', { allowFail: true })
  if (!/50\.81/.test(dump)) throw new Error(`Android's location service does not hold the injected position:\n${dump}`)

  const t1 = deviceNowMs()
  // A second, far away fix (Avebury, Wiltshire) must also arrive.
  const fix2 = await inject(51.4286, -1.8542, t1)
  note(`second position: fix beacon after ${fix2.at - t1} ms`)
  if (!/51\.42/.test(sh('dumpsys location | grep -m3 "last location"', { allowFail: true }))) throw new Error('Android does not hold the second position')
  const shot = await settledScreenshot(join(OUT, 'position.png'))
  note(`screenshot: ${shot}`)
})
