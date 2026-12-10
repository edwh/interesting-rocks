#!/usr/bin/env node
// EM-START-01 and EM-START-02 (testing.md 5.3): the first start with the network OFF installs the bundled snapshot
// through the native installer, opens it with the SQLite plugin read-only, opens the user database, and reaches
// app-ready and pins-ready with every place; the map with its pins is saved as a screenshot to look at.
//
//   node scripts/app/emulator/em-start.mjs        prints PASSED or FAILED
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  APP_ID, OUT, ROOT, adb, appPid, emulatorHostRssKb, forceStop, installedFiles, launch, memory, netOff, pmClear, record, resumed,
  scenario, settledScreenshot, sendLink, until, waitBeacon,
} from './lib/emu.mjs'
import { closeFirstStart, diagnose } from './lib/alerts.mjs'

const manifest = JSON.parse(readFileSync(join(ROOT, 'mobile', 'public', 'data', 'snapshot', 'manifest.json'), 'utf8'))
const PLACES = manifest.counts.places

await scenario('EM-START-02', 'first start with the network off installs the bundled snapshot and shows every place [REQ-02][REQ-03][REQ-05][REQ-06]', async (note) => {
  forceStop()
  // The crash log is the emulator's since it booted: it held a crash of UI Automator itself (the tool the alert
  // scenarios read the shade with) from an earlier run, twice on 9 and 10 December, and that failed this start. Only
  // what crashes during this first start counts.
  adb(['logcat', '-b', 'crash', '-c'], { allowFail: true })
  pmClear()
  await netOff()
  note('network: Wi-Fi and mobile data off, Android reports no default network')

  const { since, totalTimeMs } = launch()
  note(`am start -W TotalTime ${totalTimeMs} ms`)
  const open = await waitBeacon('data-open', { since, timeoutMs: 120_000 })
  if (open.count !== PLACES) throw new Error(`data-open count ${open.count}, the manifest says ${PLACES}`)
  if (open.version !== manifest.dataVersion) throw new Error(`data-open version ${open.version}, the manifest says ${manifest.dataVersion}`)
  await waitBeacon('userdb-open', { since, timeoutMs: 30_000 })
  const ready = await waitBeacon('app-ready', { since, timeoutMs: 60_000 })
  const pins = await waitBeacon('pins-ready', { since, timeoutMs: 120_000 })
  if (pins.n !== PLACES) throw new Error(`pins-ready n ${pins.n}, expected ${PLACES}`)
  await waitBeacon('stage-b-done', { since, timeoutMs: 30_000 })
  const msTo = (b) => b.at - since
  note(`first start, offline: data-open ${msTo(open)} ms, app-ready ${msTo(ready)} ms, pins-ready ${msTo(pins)} ms (n=${pins.n}) after the launch command`)

  // What the installer left on the phone: the pointer, the points file, the two databases.
  const f = installedFiles()
  const active = JSON.parse(f.active)
  if (active.current.dataVersion !== manifest.dataVersion) throw new Error(`active.json names ${active.current.dataVersion}`)
  if (active.current.source !== 'asset') throw new Error(`active.json source is ${active.current.source}, expected asset`)
  if (active.current.places !== PLACES) throw new Error(`active.json places ${active.current.places}`)
  if (!f.points.includes('.pts')) throw new Error('no points file was installed')
  if (!f.databases.includes('meSQLite.db') || !f.databases.includes(`${active.current.dbName}SQLite.db`)) throw new Error(`databases folder: ${f.databases}`)
  note(`installed: ${active.current.dbName}SQLite.db and meSQLite.db, points ${active.current.pointsFile}, source ${active.current.source}`)

  // The map: close the Welcome sheet with the back button, and the offer of nearby alerts that takes its place (decision
  // I-27; Back is its "Not now"), let the map settle, keep what is on the screen.
  const offered = await closeFirstStart(since)
  note(`the Welcome sheet closed with Back; the offer of nearby alerts after it: ${offered}`)
  if (offered !== 'offer') throw new Error(`a first start did not offer nearby alerts after the Welcome sheet (${offered})`)
  await until('the map with nothing over it', async () => {
    const s = sendLink('interestingrocks://debug/beacon-state')
    const b = await waitBeacon('state', { since: s, timeoutMs: 8000 })
    return b.layerDepth === 0
  }, { timeoutMs: 30_000, everyMs: 300 })
  const shot = await settledScreenshot(join(OUT, 'map-with-pins.png'))
  note(`screenshot: ${shot}`)

  if (!appPid()) throw new Error('the app process died')
  if (!resumed()) throw new Error('the app is not on the screen')
  const errors = adb(['logcat', '-d', '-b', 'crash'], { allowFail: true }).trim()
  if (errors) throw new Error(`the crash log is not empty: ${errors.slice(0, 300)}`)

  const mem = memory()
  const host = emulatorHostRssKb()
  note(`memory after the first start: app PSS ${mem.pssKb} kB, RSS ${mem.rssKb} kB; emulator process on the host ${host} kB`)
  note(`page clock: data-open t=${open.t} ms, app-ready t=${ready.t} ms, pins-ready t=${pins.t} ms`)
  record('first-start', {
    network: 'off', dataOpenT: open.t, appReadyT: ready.t, pinsReadyT: pins.t, launchToDataOpenMs: msTo(open), launchToAppReadyMs: msTo(ready), launchToPinsReadyMs: msTo(pins),
    pinsReadyMs: pins.ms, amStartTotalMs: totalTimeMs, places: pins.n, pssKb: mem.pssKb, rssKb: mem.rssKb, emulatorHostRssKb: host,
    appId: APP_ID,
  })
}, { network: true, onFail: diagnose }) // the screen and its words at a failure (it failed once on 10 December waiting for the offer)
