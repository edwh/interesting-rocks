#!/usr/bin/env node
// make verify-emulator: check the APK, boot the project's own emulator, run every scenario in order, write the
// measurements, and stop the emulator if this run started it. Prints PASSED or FAILED (or SKIPPED, which is not a pass;
// STRICT=1 makes a skip a failure). Exit 0 = passed or skipped, 1 = failed.
//
//   node scripts/app/emulator/run-all.mjs [--keep-running]
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { APK, OUT, boot, isUp, stopEmulator } from './lib/emu.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const keep = process.argv.includes('--keep-running')
const SCENARIOS = [
  ['em-start.mjs', 'EM-START-02'], // first: clears the app's data and starts it with the network off
  ['em-restart.mjs', 'EM-START-03'],
  ['em-geo.mjs', 'EM-GPS-01'],
  ['em-marks.mjs', 'EM-DB-01'],
  ['em-back.mjs', 'EM-BACK-01'],
  ['em-card.mjs', 'EM-CARD-01'],
]

const results = []
let skipped = false
const started = Date.now()

function run(file, args = []) {
  const r = spawnSync('node', [join(here, file), ...args], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', timeout: 20 * 60_000 })
  process.stdout.write(r.stdout ?? '')
  return { status: r.status, out: r.stdout ?? '' }
}

function readResult(name) {
  try {
    return JSON.parse(readFileSync(join(OUT, 'results', `${name}.json`), 'utf8'))
  } catch {
    return null
  }
}

function writeMeasurements() {
  const first = readResult('first-start')
  const later = readResult('later-start')
  const lines = [
    `Interesting Rocks on the project's emulator (places-e2e, Android 16, x86_64, 3 GB, software GPU), ${new Date().toISOString()}`,
    `debug APK ${existsSync(APK) ? `${(readFileSync(APK).length / 1e6).toFixed(1)} MB` : 'missing'}; the real snapshot of 119,573 places`,
    '',
  ]
  if (first) {
    lines.push(
      'First start (nothing installed, network OFF; the bundled snapshot is unzipped and checked by the native installer):',
      `  page clock from the start of the page: data-open ${first.dataOpenT} ms, app-ready ${first.appReadyT} ms, pins-ready ${first.pinsReadyT} ms (clustering of ${first.places} places took ${first.pinsReadyMs} ms)`,
      `  from the launch command (seen through adb polling, so up to 1 s late): data-open ${first.launchToDataOpenMs} ms, app-ready ${first.launchToAppReadyMs} ms, pins-ready ${first.launchToPinsReadyMs} ms`,
      `  am start -W TotalTime (the activity's first frame): ${first.amStartTotalMs} ms`,
      `  memory of the app: PSS ${(first.pssKb / 1024).toFixed(0)} MB, RSS ${(first.rssKb / 1024).toFixed(0)} MB`,
      first.emulatorHostRssKb ? `  the whole emulator process on this machine: ${(first.emulatorHostRssKb / 1048576).toFixed(1)} GB resident` : '',
      '',
    )
  }
  if (later) {
    lines.push(
      'Later start (data already installed, after force-stop; no unzip, no copy):',
      `  page clock: data-open ${later.dataOpenT} ms, app-ready ${later.appReadyT} ms, pins-ready ${later.pinsReadyT} ms`,
      `  from the launch command: data-open ${later.launchToDataOpenMs} ms, app-ready ${later.launchToAppReadyMs} ms, pins-ready ${later.launchToPinsReadyMs} ms`,
      `  am start -W TotalTime: ${later.amStartTotalMs} ms`,
      `  memory of the app: PSS ${(later.pssKb / 1024).toFixed(0)} MB, RSS ${(later.rssKb / 1024).toFixed(0)} MB`,
      '',
    )
  }
  lines.push('Scenarios:', ...results.map((r) => `  ${r.passed ? 'PASSED' : r.skipped ? 'SKIPPED' : 'FAILED'}  ${r.id}`), '')
  writeFileSync(join(OUT, 'measurements.txt'), lines.filter((l) => l !== undefined).join('\n'))
}

mkdirSync(OUT, { recursive: true })
let weStarted = false
let failed = false
try {
  console.log('== the APK ==')
  const apk = run('check-apk.mjs')
  if (apk.status !== 0) throw new Error('check-apk.mjs failed')

  console.log('== the emulator ==')
  weStarted = boot()
  console.log(weStarted ? 'booted places-e2e (emulator-5580)' : 'places-e2e (emulator-5580) was already running')

  for (const [file, id] of SCENARIOS) {
    console.log(`== ${id} (${file}) ==`)
    const r = run(file)
    const passed = r.status === 0 && new RegExp(`^PASSED: ${id}`, 'm').test(r.out)
    const skip = /^SKIPPED/m.test(r.out)
    results.push({ id, passed, skipped: skip })
    if (skip) skipped = true
    else if (!passed) {
      failed = true
      break // a later scenario would build on a state that is already wrong
    }
  }
} catch (e) {
  if (e.skipped) {
    console.log(`SKIPPED (not a pass): ${e.message}`)
    skipped = true
  } else {
    console.log(`FAILED: ${e.message}`)
    failed = true
  }
} finally {
  if (results.length) writeMeasurements()
  if (isUp() && weStarted && !keep) {
    try {
      console.log(stopEmulator())
    } catch (e) {
      console.log(`FAILED: could not stop the emulator: ${e.message}`)
      failed = true
    }
  }
}
const secs = Math.round((Date.now() - started) / 1000)
if (failed) {
  console.log(`FAILED: emulator scenarios (${secs} s)`)
  process.exit(1)
}
if (skipped && results.length === 0) {
  process.exit(process.env.STRICT === '1' ? 1 : 0)
}
console.log(`PASSED: emulator scenarios, ${results.length} of ${SCENARIOS.length} (${secs} s); measurements in ${join(OUT, 'measurements.txt')}`)
