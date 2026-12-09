// Helpers for the emulator scenarios (testing.md 5). Everything goes to the project's own virtual device
// emulator-5580 with `adb -s`; nothing here starts or stops another emulator, kills the adb server or sleeps for a
// fixed time: every wait is a poll with a deadline (D-TEST-07, 2.3).
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')
export const SERIAL = 'emulator-5580'
export const APP_ID = process.env.IR_APP_ID ?? 'io.github.edwh.interestingrocks.dev'
export const ACTIVITY = 'io.github.edwh.interestingrocks.MainActivity'
export const APK = join(ROOT, 'mobile', 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
export const OUT = process.env.IR_EMU_OUT ?? join(ROOT, 'build', 'emulator')
export const EMULATOR_SH = join(ROOT, 'scripts', 'app', 'emulator.sh')
const SDK = process.env.ANDROID_HOME ?? join(homedir(), 'Android', 'Sdk')
const ADB = join(SDK, 'platform-tools', 'adb')

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Runs `adb -s emulator-5580 ...args` and returns stdout. Throws with the output on failure. */
export function adb(args, { timeout = 60_000, allowFail = false } = {}) {
  const r = spawnSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8', timeout, maxBuffer: 256 * 1024 * 1024 })
  if (r.status !== 0 && !allowFail) throw new Error(`adb ${args.join(' ')} failed (${r.status ?? r.signal}): ${(r.stderr || r.stdout || '').trim().slice(0, 400)}`)
  return (r.stdout ?? '').replace(/\r/g, '')
}

export const sh = (cmd, o) => adb(['shell', cmd], o)

/** Polls `fn` until it returns something truthy; returns it, or throws `what` after `timeoutMs`. */
export async function until(what, fn, { timeoutMs = 60_000, everyMs = 400 } = {}) {
  const t0 = Date.now()
  let last
  for (;;) {
    try {
      last = await fn()
      if (last) return last
    } catch {
      // not yet
    }
    if (Date.now() - t0 > timeoutMs) throw new Error(`timed out after ${Math.round((Date.now() - t0) / 1000)} s waiting for ${what}`)
    await sleep(everyMs)
  }
}

export function emulatorSh(...args) {
  const r = spawnSync('bash', [EMULATOR_SH, ...args], { encoding: 'utf8', timeout: 900_000, env: { ...process.env, IR_EMU_OUT: OUT } })
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }
}

export const isUp = () => spawnSync(ADB, ['-s', SERIAL, 'get-state'], { encoding: 'utf8' }).status === 0

/** Boots the emulator if it is not up; returns true when this call started it. Throws FAILED text, or 'SKIPPED' text. */
export function boot() {
  const was = isUp()
  const r = emulatorSh('boot')
  if (/^SKIPPED/m.test(r.out)) throw Object.assign(new Error(r.out.trim()), { skipped: true })
  if (r.status !== 0) throw new Error(r.out.trim())
  awake()
  return !was
}

/**
 * Keeps the screen on while the emulator is "plugged in" and puts away the lock screen. On a slow, busy host the first
 * start took long enough for the screen to time out and lock, and the back press meant for the Welcome sheet went to
 * the lock screen (EM-START-02 failed so on 9 December with the host's load at 30 to 50).
 */
export function awake() {
  adb(['shell', 'svc', 'power', 'stayon', 'true'], { allowFail: true })
  adb(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'], { allowFail: true })
  adb(['shell', 'wm', 'dismiss-keyguard'], { allowFail: true })
}

export function stopEmulator() {
  const r = emulatorSh('stop')
  if (r.status !== 0) throw new Error(r.out.trim())
  return r.out.trim()
}

export function install(apk = APK, { grant = true } = {}) {
  if (!existsSync(apk)) throw new Error(`no APK at ${apk} (run make apk${apk === APK ? '' : ' and make apk-fixture'})`)
  adb(['install', '-r', apk], { timeout: 180_000 })
  if (!grant) return
  for (const p of ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'POST_NOTIFICATIONS']) {
    adb(['shell', 'pm', 'grant', APP_ID, `android.permission.${p}`], { allowFail: true })
  }
}

export const deviceNowMs = () => Number(sh('date +%s%3N').trim())

/** Every IR_BEACON line in the log now: { at: epoch ms on the device, name, ...fields }. */
export function beacons() {
  const text = adb(['logcat', '-d', '-v', 'epoch', '-s', 'Capacitor/Console:I'], { timeout: 60_000, allowFail: true })
  const out = []
  for (const line of text.split('\n')) {
    const i = line.indexOf('IR_BEACON ')
    if (i < 0) continue
    const at = Number(line.trim().split(/\s+/)[0]) * 1000
    try {
      out.push({ at: Math.round(at), ...JSON.parse(line.slice(i + 'IR_BEACON '.length)) })
    } catch {
      // a cut line
    }
  }
  return out
}

/**
 * Waits for a beacon called `name` that appeared at or after `since` (device epoch ms) and whose fields include
 * everything in `match` (functions are called with the field value). Returns the beacon.
 */
export async function waitBeacon(name, { since = 0, match = {}, timeoutMs = 60_000 } = {}) {
  const ok = (b) => b.name === name && b.at >= since && Object.entries(match).every(([k, v]) => (typeof v === 'function' ? v(b[k]) : b[k] === v))
  return until(`the ${name} beacon${Object.keys(match).length ? ' ' + JSON.stringify(match) : ''}`, () => beacons().find(ok), { timeoutMs })
}

export const appPid = () => sh(`pidof ${APP_ID}`, { allowFail: true }).trim()
export const resumed = () => /ResumedActivity|topResumedActivity/.test(sh('dumpsys activity activities | grep -E "ResumedActivity|topResumedActivity"', { allowFail: true })) &&
  sh('dumpsys activity activities | grep -E "ResumedActivity|topResumedActivity"', { allowFail: true }).includes(APP_ID)

export function forceStop() {
  sh(`am force-stop ${APP_ID}`)
}
export function pmClear() {
  sh(`pm clear ${APP_ID}`)
}

/** Starts the app from its launcher entry; returns { since, totalTimeMs } where totalTime is what `am start -W` reports. */
export function launch() {
  const since = deviceNowMs()
  const out = sh(`am start -W -n ${APP_ID}/${ACTIVITY}`, { timeout: 90_000 })
  const total = /TotalTime:\s*(\d+)/.exec(out)
  return { since, totalTimeMs: total ? Number(total[1]) : null }
}

/** Sends an interestingrocks:// link to the running app (debug commands and place links). */
export function sendLink(url) {
  const since = deviceNowMs()
  sh(`am start -a android.intent.action.VIEW -d '${url}' ${APP_ID}`, { timeout: 30_000 })
  return since
}

/** Waits for the app to be ready to take links: app-ready and the end of stage B. */
export async function waitReady(since, timeoutMs = 90_000) {
  const ready = await waitBeacon('app-ready', { since, timeoutMs })
  await waitBeacon('stage-b-done', { since, timeoutMs })
  return ready
}

/** The app's own debug state beacon: { stage, route, layerDepth }. */
export async function appState() {
  const since = sendLink('interestingrocks://debug/beacon-state')
  return waitBeacon('state', { since, timeoutMs: 15_000 })
}

/** Presses the back button until no layer is open (a first start opens the Welcome sheet). Returns how many it closed. */
export async function closeLayers() {
  let closed = 0
  for (let d = (await appState()).layerDepth; d > 0; d--) {
    adb(['shell', 'input', 'keyevent', 'KEYCODE_BACK'])
    await until('a layer to close', async () => (await appState()).layerDepth < d, { timeoutMs: 20_000, everyMs: 300 })
    closed++
  }
  return closed
}

export function screenshot(file) {
  mkdirSync(dirname(file), { recursive: true })
  const r = spawnSync(ADB, ['-s', SERIAL, 'exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024, timeout: 30_000 })
  if (r.status !== 0 || r.stdout.length < 1000) throw new Error('screencap failed')
  writeFileSync(file, r.stdout)
  return file
}

/** Takes screenshots until two in a row are identical (the map has stopped moving), and keeps the last. */
export async function settledScreenshot(file, { timeoutMs = 30_000 } = {}) {
  const grab = () => spawnSync(ADB, ['-s', SERIAL, 'exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024, timeout: 30_000 }).stdout
  let prev = null
  const bytes = await until('the screen to stop changing', () => {
    const cur = grab()
    const same = prev !== null && cur.length > 1000 && cur.equals(prev)
    prev = cur
    return same ? cur : null
  }, { timeoutMs, everyMs: 700 })
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, bytes)
  return file
}

/** Keeps a measured figure for the report (build/emulator/results/<name>.json). */
export function record(name, data) {
  const dir = join(OUT, 'results')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${name}.json`), JSON.stringify({ at: new Date().toISOString(), ...data }, null, 2) + '\n')
}

/** The host's resident memory of the emulator process (about 5 GB for the 3 GB guest), in kB, or null. */
export function emulatorHostRssKb() {
  const r = spawnSync('bash', ['-c', "ps -eo rss,args | grep 'qemu-system-x86_64.*places-e2e' | grep -v grep | awk '{s+=$1} END {print s}'"], { encoding: 'utf8' })
  const n = Number(r.stdout.trim())
  return Number.isFinite(n) && n > 0 ? n : null
}

/** The memory of the app now: { pssKb, rssKb } from dumpsys meminfo (TOTAL PSS and TOTAL RSS lines). */
export function memory() {
  const text = sh(`dumpsys meminfo ${APP_ID}`, { allowFail: true })
  const row = /^\s*TOTAL PSS:\s*(\d+)\s+TOTAL RSS:\s*(\d+)/m.exec(text) ?? /^\s*TOTAL\s+(\d+)\s+\S+\s+\S+\s+\S+\s+(\d+)/m.exec(text)
  const pss = /TOTAL PSS:\s*(\d+)/.exec(text)?.[1] ?? row?.[1]
  const rss = /TOTAL RSS:\s*(\d+)/.exec(text)?.[1] ?? null
  return { pssKb: pss ? Number(pss) : null, rssKb: rss ? Number(rss) : null }
}

/** The files the installer made, as `ls` shows them (to see that a second start did not install again). */
export function installedFiles() {
  const base = `/data/data/${APP_ID}`
  const run = (c) => sh(`run-as ${APP_ID} ${c}`, { allowFail: true }).trim()
  return {
    active: run(`cat no_backup/data/active.json`),
    activeStat: run(`stat -c '%Y %s' no_backup/data/active.json`),
    points: run(`ls -l no_backup/data/points`),
    // The places and user databases the installer made. The alerts plugin keeps its own store (ir-alerts.db and its WAL files)
    // in the same folder, and that changes at every start; it is not what a second start must leave alone.
    databases: run(`ls -l databases | grep -v -e ir-alerts -e '^total'`),
    staging: run(`ls no_backup/data/staging`),
    base,
  }
}

// ---- the network switch ---------------------------------------------------------------------------------------

const netIsOff = () => /Active default network:\s*none/.test(sh('dumpsys connectivity | grep -i "active default network"', { allowFail: true }))

/** Wi-Fi and mobile data off, then wait until Android has no default network. Always call netOn in a finally. */
export async function netOff() {
  sh('svc wifi disable')
  sh('svc data disable')
  await until('Android to report no default network', () => netIsOff(), { timeoutMs: 40_000, everyMs: 500 })
}

export async function netOn() {
  sh('svc wifi enable', { allowFail: true })
  sh('svc data enable', { allowFail: true })
  await until('a default network again', () => !netIsOff(), { timeoutMs: 60_000, everyMs: 500 }).catch(() => undefined)
}

// ---- scenario running -------------------------------------------------------------------------------------------

/**
 * Runs one scenario: prints `PASSED: <id> <title>` or `FAILED: <id> <title>: <why>` and sets the exit code.
 * `body` receives a `note(text)` function for the figures that go into the measurements file.
 */
export async function scenario(id, title, body, { network = false, apk = APK, grant = true, onFail } = {}) {
  // IR_ONLY=EM-ALERT-03 (a comma list) runs just those scenarios of a file that holds several, for finding out why one failed.
  if (process.env.IR_ONLY && !process.env.IR_ONLY.split(',').includes(id)) return { skipped: true, notes: [] }
  const notes = []
  const note = (t) => {
    notes.push(t)
    console.log(`  ${t}`)
  }
  let ok = false
  let why = ''
  const restore = async () => {
    if (network) await netOn().catch(() => undefined)
  }
  const onSignal = () => {
    if (network) {
      try {
        sh('svc wifi enable', { allowFail: true })
        sh('svc data enable', { allowFail: true })
      } catch {
        // best effort
      }
    }
    process.exit(130)
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)
  try {
    const started = boot()
    if (started) note('the emulator was not running: this scenario started it')
    install(apk, { grant })
    await body(note)
    ok = true
  } catch (e) {
    if (e.skipped) {
      console.log(`SKIPPED (not a pass): ${e.message}`)
      process.exitCode = process.env.STRICT === '1' ? 1 : 0
      return { skipped: true, notes }
    }
    why = e.message
    // What the phone looked like when it failed, for whoever reads the failure (a scenario passes `onFail`).
    try {
      await onFail?.(id)
    } catch {
      // the diagnosis must not hide the failure
    }
  } finally {
    await restore()
  }
  console.log(ok ? `PASSED: ${id} ${title}` : `FAILED: ${id} ${title}: ${why}`)
  if (!ok) process.exitCode = 1
  return { ok, notes, why }
}
