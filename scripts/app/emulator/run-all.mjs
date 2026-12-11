#!/usr/bin/env node
// make verify-emulator: check the APK, boot the project's own emulator, start what the scenarios need on this machine
// (the repository's server in test mode on port 7456, photos, places and comments on, for the signed-in EM-ALERT-05,
// EM-PHOTO-01 to 04, EM-PLACE-01 to 03, EM-COMMENT-01 to 03 and EM-PICK-01; the
// scenarios start their own picture host on 7450), run every scenario in order (--no-alerts leaves out every scenario on
// the fixture APK: the alerts, the photos and pick mode), write the measurements, and stop the server and, if this run
// started it, the emulator. Prints PASSED or FAILED (or SKIPPED, which is not a pass; STRICT=1 makes a skip a failure).
// Exit 0 = passed or skipped, 1 = failed. IR_TEST_SERVER set: that server is used and none is started.
//
//   node scripts/app/emulator/run-all.mjs [--keep-running] [--no-alerts] [--long] [--only EM-ALERT-10,EM-ALERT-12]
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { APK, OUT, boot, isUp, stopEmulator } from './lib/emu.mjs'
import { FIXTURE_APK, OTHER_BUILDS, REAL_APK, REVIEW_EMAIL, stopOtherBuilds } from './lib/alerts.mjs'
import { TEST_SERVER_PORT, startTestServer } from './lib/testserver.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const keep = process.argv.includes('--keep-running')
const onlyOldScenarios = process.argv.includes('--no-alerts')
/** --long: the long scenarios too (EM-ALERT-14, 15 and 16, about 75 minutes more); --only names them one by one. */
const withLong = process.argv.includes('--long')
/** --only ID,ID: run just the scripts that hold those scenarios (for a rerun of what failed). */
const onlyArg = process.argv[process.argv.indexOf('--only') + 1]
const only = process.argv.includes('--only') && onlyArg ? new Set(onlyArg.split(',')) : null
const SCENARIOS = [
  ['em-start.mjs', ['EM-START-02']], // first: clears the app's data and starts it with the network off
  ['em-restart.mjs', ['EM-START-03']],
  ['em-geo.mjs', ['EM-GPS-01']],
  ['em-marks.mjs', ['EM-DB-01']],
  ['em-back.mjs', ['EM-BACK-01']],
  ['em-card.mjs', ['EM-CARD-01']],
  ['em-ads.mjs', ['EM-ADS-01']], // Google's test banner on the debug build, after its consent form (I-38)
  // Nearby alerts (alerts.md 12.4): the fixture APK, a picture host on this machine, positions sent to the emulator.
  ['em-alert-setup.mjs', ['EM-ALERT-01']],
  ['em-alert-walk.mjs', ['EM-ALERT-02', 'EM-ALERT-03', 'EM-ALERT-04']],
  ['em-alert-actions.mjs', ['EM-ALERT-05', 'EM-ALERT-06', 'EM-ALERT-07']],
  ['em-alert-group.mjs', ['EM-ALERT-08', 'EM-ALERT-09']],
  ['em-alert-life.mjs', ['EM-ALERT-10']],
  ['em-alert-real.mjs', ['EM-ALERT-11']],
  ['em-alert-silence.mjs', ['EM-ALERT-12']],
  ['em-alert-background.mjs', ['EM-ALERT-13']],
  // Photos from the person (photos.md 15, build step 12): the fixture APK signed in at the test server, the system camera
  // and photo picker; about 2 to 3 minutes each, so they run with the others.
  ['em-photo.mjs', ['EM-PHOTO-01', 'EM-PHOTO-02', 'EM-PHOTO-03', 'EM-PHOTO-04']],
  // Adding a place (new-places.md 8, build step 9): the APK with the full data, signed in at the test server, positions from
  // Android's test provider; about 2 to 4 minutes each.
  ['em-place.mjs', ['EM-PLACE-01', 'EM-PLACE-02', 'EM-PLACE-03']],
  // Choose on the map (review 7): pick mode from Log a visit (the card, Which way?) and from Add a place's form, each with
  // a real swipe; the fixture APK signed in at the test server; about 4 minutes.
  ['em-pick.mjs', ['EM-PICK-01']],
  // Comments (comments.md 8, build step 8): an ordinary account signed in by its mail, the phone's keyboard, the review
  // page; about 3 to 4 minutes each.
  ['em-comment.mjs', ['EM-COMMENT-01', 'EM-COMMENT-02', 'EM-COMMENT-03']],
  // Long scenarios (15 to 25 minutes each): run only when named with --only, or all of them with --long.
  ['em-alert-coarse.mjs', ['EM-ALERT-14'], { long: true }],
  ['em-alert-idle.mjs', ['EM-ALERT-15'], { long: true }],
  // Quiet when I am driving (trips.md 6.3, the walk drive-then-walk): about 45 minutes of drives, stops, slow streets and
  // three walks, so its own limit of 70 minutes.
  ['em-alert-drive.mjs', ['EM-ALERT-16'], { long: true, minutes: 70 }],
]
const ALERT_IDS = SCENARIOS.filter(([f]) => f.startsWith('em-alert-')).flatMap(([, ids]) => ids)
/** The scenarios on the fixture APK (alerts, photos, pick mode): each starts the app afresh, so one failing does not stop the rest. */
const onFixture = (file) => file.startsWith('em-alert-') || file.startsWith('em-photo') || file.startsWith('em-pick')
/** Scenarios that start the app afresh each time (alerts, photos, places): one failing does not stop the rest. */
const startsAfresh = (file) => onFixture(file) || file.startsWith('em-place') || file.startsWith('em-comment')

const results = []
let skipped = false
const started = Date.now()

function run(file, args = []) {
  const o = SCENARIOS.find(([f]) => f === file)?.[2]
  const minutes = o?.minutes ?? (o?.long === true ? 40 : 20)
  const r = spawnSync('node', [join(here, file), ...args], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', timeout: minutes * 60_000 })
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

/** What each alert scenario printed, for build/emulator/alerts.txt (what it proved), and what no scenario here can show. */
const alertLog = []
const UNPROVED = [
  'Battery use over hours of exploring, and what a phone maker\'s battery saver (Xiaomi, Huawei, Samsung and others) does to a foreground service: the emulator has neither.',
  'A real walk: real GPS jitter, tunnels, buses (the speed gate was exercised with injected positions only), Wi-Fi and cell fixes where there is no GPS.',
  'A request of balanced priority gets no position at all on this emulator (the Play services image gives the GPS provider to high-accuracy requests only), so the scenarios turn on the debug hook PRIORITY, except EM-ALERT-12, which proves the silence rule (alerts.md 4.7 rule 6) without it. On a phone, balanced fixes come from Wi-Fi and cell towers and are often coarser than the 60 m the engine accepts (they still move the plan, 4.4 step 2); how often a real phone in open country gets none is not something this emulator can answer.',
  'Boot: BOOT_COMPLETED and MY_PACKAGE_REPLACED (the resume notice after a restart or an update), a sticky restart after the system kills the service, and the Android 14 dismissal of the running notice are not run here.',
  'Revoking permissions or switching the location setting off while exploring runs, notification channels blocked by the person, and Battery Saver are covered by the Robolectric tests only.',
  'Phones without Play services (the framework location source), other Android versions than the emulator\'s (Android 16, API 36), and the lock screen (names hidden, Mark visited behind authentication).',
  'Sound and vibration themselves (the channel settings are asserted; nobody felt or heard them).',
]
function writeAlertsReport() {
  if (!alertLog.length) return
  const lines = [`Nearby alerts on the project's emulator (places-e2e, Android 16, x86_64), ${new Date().toISOString()}`, '', 'What each scenario proved (its own words):', '']
  for (const { ids, file, out } of alertLog) {
    lines.push(`${ids.join(', ')} (${file})`, ...out.split('\n').filter((l) => l.trim() !== '').map((l) => `  ${l.trim()}`), '')
  }
  lines.push('Not proved by any scenario here:', ...UNPROVED.map((u) => `  - ${u}`), '')
  writeFileSync(join(OUT, 'alerts.txt'), lines.join('\n'))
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
let testServer = null
try {
  console.log('== the APK ==')
  const apk = run('check-apk.mjs')
  if (apk.status !== 0) throw new Error('check-apk.mjs failed')

  console.log('== the emulator ==')
  weStarted = boot()
  console.log(weStarted ? 'booted places-e2e (emulator-5580)' : 'places-e2e (emulator-5580) was already running')
  // Another build of the app (a store build tried here) left running would hold GPS and post notices of its own.
  stopOtherBuilds()
  console.log(`stopped any other build of the app (${OTHER_BUILDS.join(', ')}); none is uninstalled`)

  const chosen = SCENARIOS.filter(([file, ids, o]) => !(onlyOldScenarios && onFixture(file)) && (only === null ? !o?.long || withLong : ids.some((id) => only.has(id))))

  // The alert scenarios install the APK with the fixture places, and EM-ALERT-11 the one with the real snapshot: both are made
  // by make apk-emulator. Only the ones the chosen scenarios install are needed (--only EM-ALERT-16 needs the fixture one).
  const needed = [chosen.some(([file]) => onFixture(file)) && FIXTURE_APK, chosen.some(([file]) => file === 'em-alert-real.mjs') && REAL_APK].filter(Boolean)
  const missing = needed.filter((f) => !existsSync(f))
  if (missing.length) throw new Error(`the alert scenarios need ${missing.join(' and ')}: run make apk-emulator first`)
  if (chosen.some(([file]) => file === 'em-alert-actions.mjs' || file === 'em-photo.mjs' || file === 'em-place.mjs' || file === 'em-comment.mjs' || file === 'em-pick.mjs') && !process.env.IR_TEST_SERVER) {
    console.log('== the test server ==')
    testServer = await startTestServer({ port: TEST_SERVER_PORT, reviewEmail: REVIEW_EMAIL })
    // The photo scenarios read its database and its photos' copies, and count the uploads in its log.
    process.env.IR_TEST_SERVER_STATE = testServer.stateDir
    process.env.IR_TEST_SERVER_LOG = testServer.log
    console.log(`the repository's server in test mode, photos, places and comments on, at ${testServer.url} (the emulator reaches it as 10.0.2.2); log ${testServer.log}`)
  }

  outer: for (const [file, ids] of chosen) {
    console.log(`== ${ids.join(', ')} (${file}) ==`)
    const r = run(file)
    if (file.startsWith('em-alert-')) alertLog.push({ ids, file, out: r.out })
    for (const id of ids) {
      const passed = new RegExp(`^PASSED: ${id}\\b`, 'm').test(r.out)
      const skip = !passed && /^SKIPPED/m.test(r.out)
      results.push({ id, passed, skipped: skip })
      if (skip) skipped = true
      else if (!passed) {
        failed = true
        if (!startsAfresh(file)) break outer // a later scenario would build on a state that is already wrong
      }
    }
    if (failed && !startsAfresh(file)) break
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
  if (testServer) {
    await testServer.close()
    console.log('stopped the test server')
  }
  if (results.length) writeMeasurements()
  writeAlertsReport()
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
console.log(`PASSED: emulator scenarios, ${results.length} (${secs} s); measurements in ${join(OUT, 'measurements.txt')}${alertLog.length ? `; the alert scenarios in ${join(OUT, 'alerts.txt')}` : ''}`)
