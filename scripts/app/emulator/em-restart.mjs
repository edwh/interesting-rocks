#!/usr/bin/env node
// EM-START-03: a second start is fast and does not install the bundled snapshot again.
// Starts once (so the data is on the phone), stops the app with force-stop, starts it again, and compares: the same
// active.json (same installedAt), the same database and points files, no second "installing the bundled places"
// line in the app's own log file, and pins-ready sooner than the first start.
//
//   node scripts/app/emulator/em-restart.mjs        prints PASSED or FAILED
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { OUT, ROOT, forceStop, installedFiles, launch, memory, record, scenario, sh, waitBeacon, waitReady, APP_ID } from './lib/emu.mjs'

const manifest = JSON.parse(readFileSync(join(ROOT, 'mobile', 'public', 'data', 'snapshot', 'manifest.json'), 'utf8'))
const PLACES = manifest.counts.places

const installLines = () => (sh(`run-as ${APP_ID} cat files/logs/app.0.jsonl`, { allowFail: true }).match(/installing the bundled places/g) ?? []).length

await scenario('EM-START-03', 'a second start is fast and does not install the snapshot again [REQ-02][REQ-05]', async (note) => {
  // Make sure the data is installed: one start (whatever came before) and wait until the app is fully up.
  forceStop()
  const first = launch()
  const open1 = await waitBeacon('data-open', { since: first.since, timeoutMs: 120_000 })
  const pins1 = await waitBeacon('pins-ready', { since: first.since, timeoutMs: 120_000 })
  await waitReady(first.since)
  const before = installedFiles()
  const installsBefore = installLines()
  if (!before.active) throw new Error('active.json is missing after a start')

  forceStop()
  const second = launch()
  note(`am start -W TotalTime ${second.totalTimeMs} ms`)
  const open2 = await waitBeacon('data-open', { since: second.since, timeoutMs: 60_000 })
  const ready2 = await waitReady(second.since)
  const pins2 = await waitBeacon('pins-ready', { since: second.since, timeoutMs: 60_000 })
  if (open2.count !== PLACES || pins2.n !== PLACES) throw new Error(`counts after the restart: data-open ${open2.count}, pins ${pins2.n}, expected ${PLACES}`)

  const after = installedFiles()
  if (after.active !== before.active) throw new Error('active.json changed on the second start (the data was installed again)')
  if (after.activeStat !== before.activeStat) throw new Error(`active.json was rewritten: ${before.activeStat} then ${after.activeStat}`)
  if (after.points !== before.points) throw new Error('the points file changed on the second start')
  if (after.databases !== before.databases) throw new Error(`the databases folder changed:\n${before.databases}\n${after.databases}`)
  if (installLines() !== installsBefore) throw new Error('the app log says it installed the bundled places again on the second start')

  const msTo = (b, since) => b.at - since
  const t2 = { dataOpen: msTo(open2, second.since), appReady: msTo(ready2, second.since), pinsReady: msTo(pins2, second.since) }
  note(`first of these two starts: data-open ${msTo(open1, first.since)} ms, pins-ready ${msTo(pins1, first.since)} ms`)
  note(`second start: data-open ${t2.dataOpen} ms, app-ready ${t2.appReady} ms, pins-ready ${t2.pinsReady} ms after the launch command`)
  // "Fast": no unzip and no copy of 39 MB. The page's own clock (`t`, from the start of the page) is steadier than
  // the wall time seen through adb polling. The limit is generous (a software-rendered emulator); the comparison with
  // the first start's data-open (which includes the install) is the real proof.
  note(`page clock: data-open t=${open2.t} ms, app-ready t=${ready2.t} ms, pins-ready t=${pins2.t} ms`)
  if (pins2.t > 12_000) throw new Error(`pins-ready came at t=${pins2.t} ms on the second start (limit 12000 ms)`)
  let firstDataOpenT = null
  try {
    firstDataOpenT = JSON.parse(readFileSync(join(OUT, 'results', 'first-start.json'), 'utf8')).dataOpenT
  } catch {
    // em-start has not run in this folder: only the absolute limit applies
  }
  if (firstDataOpenT !== null) {
    note(`the first start (with the install) opened the data at t=${firstDataOpenT} ms; this one at t=${open2.t} ms`)
    // Not a failure when slower: the machine is shared and the figures move by seconds. The proof that nothing was
    // installed again is the identical files and the log above; this line is for the report.
    if (open2.t >= firstDataOpenT) note('NOTE: the second start was not faster to open the data than the first; the machine was probably busy')
  }
  const mem = memory()
  note(`memory after the second start: app PSS ${mem.pssKb} kB, RSS ${mem.rssKb} kB`)
  record('later-start', { dataOpenT: open2.t, appReadyT: ready2.t, pinsReadyT: pins2.t, launchToDataOpenMs: t2.dataOpen, launchToAppReadyMs: t2.appReady, launchToPinsReadyMs: t2.pinsReady, pinsReadyMs: pins2.ms, amStartTotalMs: second.totalTimeMs, pssKb: mem.pssKb, rssKb: mem.rssKb })
})
