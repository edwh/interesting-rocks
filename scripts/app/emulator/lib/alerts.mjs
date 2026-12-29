// Helpers of the nearby-alert emulator scenarios (alerts.md 12.4): the debug hooks of the plugin, the notification shade as
// Android holds it, walks with injected positions, taps on the system's own dialogs and on the shade. Everything goes
// to the project's own emulator through emu.mjs; every wait is a poll with a deadline.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { answerAdConsent } from './adconsent.mjs'
import { APP_ID, OUT, ROOT, SERIAL, adb, appPid, appState, beacons, closeLayers, deviceNowMs, forceStop, launch, pmClear, screenshot, sendLink, settledScreenshot, sh, sleep, until, waitBeacon, waitReady } from './emu.mjs'

export const DEBUG = 'io.github.edwh.interestingrocks.alerts.debug.'
export const FIXTURE_APK = join(ROOT, 'build', 'emulator', 'apk-fixture.apk')
export const REAL_APK = join(ROOT, 'build', 'emulator', 'apk-real.apk')
/** The picture host's port (the fixture data's photo base is http://10.0.2.2:7450/). */
export const PIC_PORT = 7450
export const PERMISSIONS = ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'POST_NOTIFICATIONS']

// ---- the fixture places the scenarios walk past (core/fixtures/places/v1; checked by the scenario that uses them) ----
export const PLACES = {
  /** A green man carving in Axbridge: alone, with a Geograph photo that the fixture data keeps as data/photos/geograph/8441617.jpg. */
  axbridge: { id: 'geo-5346397', name: "Green Man, St John's Church, Axbridge", lat: 51.28768, lon: -2.81674, layer: 'greenman', radiusM: 100 },
  /** A holy well in Gloucestershire with no other alert place within a kilometre: in the real snapshot and in the fixture data. */
  ourLady: { id: 'wd-q17526033', name: "Our Lady's Well", lat: 51.8542, lon: -2.27078, layer: 'wells', radiusM: 100 },
  /** Four artworks of a trail within 150 m of one another (Charm Bracelet Trail). */
  trail: { ids: ['artwork-wd-q6189579-36', 'artwork-wd-q6189579-39', 'artwork-wd-q6189579-41', 'artwork-wd-q6189579-42'], lat: 52.48326, lon: -1.91106 },
}

export const metresNorth = (lat, m) => lat + m / 111_320
export const metresEast = (lat, lon, m) => lon + m / (111_320 * Math.cos((lat * Math.PI) / 180))

// ---- the plugin's debug receiver ------------------------------------------------------------------------------------

/** Extras are typed for `am broadcast`: { lat: ['d', 51.2] } double, 'f' float, 'l' long, 'z' boolean, 's' string. */
export function debugBroadcast(action, extras = {}) {
  const args = ['shell', 'am', 'broadcast', '-n', `${APP_ID}/${DEBUG}DebugReceiver`, '-a', DEBUG + action]
  for (const [k, [type, v]] of Object.entries(extras)) {
    const flag = { d: '--ed', f: '--ef', l: '--el', z: '--ez', s: '--es' }[type]
    args.push(flag, k, String(v))
  }
  const out = adb(args)
  if (!/Broadcast completed: result=0/.test(out)) throw new Error(`the debug receiver did not take ${action}: ${out.trim()}`)
}

/** `files/debug/state.json` after a fresh DUMP_STATE: { meta, engineState, marks, outbox, alerts, plan, status, diag }. */
export async function dumpState() {
  sh(`run-as ${APP_ID} rm -f files/debug/state.json`, { allowFail: true })
  debugBroadcast('DUMP_STATE')
  const text = await until('the debug state file', () => {
    const t = sh(`run-as ${APP_ID} cat files/debug/state.json`, { allowFail: true })
    return t.trim().endsWith('}') ? t : null
  }, { timeoutMs: 15_000, everyMs: 250 })
  return JSON.parse(text)
}

/** The debug clock offset the scenario has set (the plugin's wall clock is the device's plus this). */
export const clock = { offsetMs: 0 }
export const setClockOffset = (ms) => {
  debugBroadcast('SET_CLOCK', { offset_ms: ['l', ms] })
  clock.offsetMs = ms
}
export const setHighAccuracy = (on) => debugBroadcast('PRIORITY', { high: ['z', on] })
export const resetPlugin = () => debugBroadcast('RESET')

/** One injected fix as the location callback would deliver it (alerts.md 11): `at` is ms after now on both clocks. */
export function injectFix(lat, lon, { acc = 10, speed, atMs = 0, wall, elapsed } = {}) {
  const extras = { lat: ['d', lat], lon: ['d', lon], acc: ['f', acc] }
  if (speed !== undefined) extras.speed = ['f', speed]
  if (wall !== undefined) extras.wall = ['l', wall]
  if (elapsed !== undefined) extras.elapsed = ['l', elapsed]
  void atMs
  debugBroadcast('INJECT_FIX', extras)
}

// ---- app links (the debug commands of the page) ------------------------------------------------------------------

export const debugLink = (command, params = {}) => {
  const q = Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')
  return sendLink(`interestingrocks://debug/${command}${q ? '?' + q : ''}`)
}

export const QUIET_OFF = { quietHours: { enabled: false, startMin: 1320, endMin: 420 } }

// ---- signing in (a signed-out phone has no Mark visited and writes no mark: decision I-25) ---------------------------

/**
 * The server the signed-in scenarios use: one started on this machine in test mode with REVIEW_EMAIL set (server/README.md;
 * the store reviewer is signed in at once, with no mail, server.md S-35), which the emulator reaches at 10.0.2.2. Never the
 * live server.
 */
export const TEST_SERVER = process.env.IR_TEST_SERVER ?? 'http://10.0.2.2:7456/'
export const REVIEW_EMAIL = process.env.IR_REVIEW_EMAIL ?? 'emulator.store.reviewer.account@review.invalid'

/**
 * Points the app at the test server (read at start, so the app is started again) and signs in as the store reviewer
 * through the sign-in screen's own submit (the debug command signin). Returns when the plugin has been told that it may
 * offer Mark visited. Leaves the app on the screen.
 */
export async function signInAsReviewer() {
  debugLink('settings', { server: TEST_SERVER })
  const host = new URL(TEST_SERVER).host
  await until('the server address to be saved', () => sh(`run-as ${APP_ID} cat shared_prefs/CapacitorStorage.xml`, { allowFail: true }).includes(host), { timeoutMs: 15_000, everyMs: 500 })
  forceStop()
  const again = launch()
  await waitReady(again.since)
  await closeLayers()
  debugLink('signin', { email: REVIEW_EMAIL })
  await until(`signing in at ${TEST_SERVER} (is the test server running?)`, async () => (await dumpState()).meta.can_mark_visited === '1', { timeoutMs: 60_000, everyMs: 1000 })
}

export async function setAlertSettings(patch) {
  debugLink('alerts-settings', { json: JSON.stringify(patch) })
  // The page writes the choice, then hands it to the plugin: wait until the plugin's store holds it.
  await until('the settings in the plugin', async () => {
    const s = JSON.parse((await dumpState()).meta.settings_json ?? '{}')
    return Object.entries(patch).every(([k, v]) => JSON.stringify(s[k]) === JSON.stringify(v))
  }, { timeoutMs: 20_000, everyMs: 500 })
}

// ---- the phone ------------------------------------------------------------------------------------------------------

export function grantAll() {
  for (const p of PERMISSIONS) adb(['shell', 'pm', 'grant', APP_ID, `android.permission.${p}`], { allowFail: true })
}

export const goHome = async () => {
  adb(['shell', 'input', 'keyevent', 'KEYCODE_HOME'])
  await until('the app to leave the screen', () => !sh('dumpsys activity activities | grep -E "topResumedActivity"', { allowFail: true }).includes(APP_ID), { timeoutMs: 15_000 })
}

export const appIsResumed = () => sh('dumpsys activity activities | grep -E "topResumedActivity"', { allowFail: true }).includes(APP_ID)

/** The other builds of the app (the release package, installed to try a store build on this emulator). */
export const OTHER_BUILDS = ['io.github.edwh.interestingrocks', 'io.github.edwh.interestingrocks.dev'].filter((p) => p !== APP_ID)

/**
 * Stops any other build of the app that is installed here. A store build left exploring (seen on 9 December: 0.2.1,
 * whose map kept its GPS watch behind the home screen) gives positions to every request and puts its own notices on
 * the shade, so a scenario would prove nothing about this build. It is stopped, never uninstalled.
 */
export function stopOtherBuilds() {
  for (const p of OTHER_BUILDS) sh(`am force-stop ${p}`, { allowFail: true })
}

/**
 * A clean start of the app with the permissions granted (or not), the welcome sheet closed, the settings the scenario
 * wants and, unless `explore` is false, exploring started from the page's own command. Returns when the plugin runs.
 */
export async function freshApp({ grant = true, settings = QUIET_OFF, high = true, explore = true, parkAt = null } = {}) {
  collapseShade() // a previous scenario may have left the shade open, and Back would close that and not the app's layer
  stopOtherBuilds()
  forceStop()
  pmClear()
  if (grant) grantAll()
  const first = launch()
  await waitReady(first.since)
  await closeFirstStart(first.since) // the Welcome sheet of a first start, and the offer of alerts after it
  await answerAdConsent(first.since) // then Google's consent form over the map, as in the UK (lib/adconsent.mjs)
  if (settings) await setAlertSettings(settings)
  if (high) setHighAccuracy(true)
  // The phone is put where the walk starts before exploring begins: a request is answered at once with the phone's last
  // position, which would otherwise be wherever the previous scenario left it (even inside a place's radius).
  // The emulator's location provider only remembers positions while someone is listening, so the page listens (the locate
  // button's own watch) while the phone is put there.
  if (parkAt) {
    const since = debugLink('locate')
    await sleepUntilWatching()
    geoFix(...parkAt)
    await waitBeacon('fix', { since, timeoutMs: 60_000 })
  }
  if (explore) {
    await startExploring()
    if (parkAt) await until('the first position', async () => (await dumpState()).status.lastFixAtMs !== null, { timeoutMs: 60_000, everyMs: 700 })
  }
}

/**
 * A first start shows the Welcome sheet, and as it closes the offer of nearby alerts takes its place (decision I-27; on
 * a start without the sheet the offer comes at once). The layer depth stays 1 across the change, so `closeLayers` alone
 * would wait for ever: Back closes the sheet, the app's beacon `alerts-offer` says how the offer was decided, and the
 * layers left (the offer, whose Back is "Not now") are closed. Returns the decision ('offer', 'skip' or 'settled').
 * `since` is the launch's.
 */
export async function closeFirstStart(since) {
  if ((await appState()).layerDepth > 0) adb(['shell', 'input', 'keyevent', 'KEYCODE_BACK'])
  const decided = await waitBeacon('alerts-offer', { since, timeoutMs: 20_000 })
  await closeLayers()
  return decided.decision
}

/** The gps provider has a listener from the app (Android says so), which is when a sent position is kept. */
const sleepUntilWatching = () =>
  until('the page to listen for positions', () => /gps provider \+registration[^\n]*Request\[[^\n]*HIGH_ACCURACY/.test(sh('dumpsys location | grep "gps provider +registration" | tail -1', { allowFail: true })) && /gps provider request = ProviderRequest\[(?!OFF)/.test(sh('dumpsys location | grep "gps provider request =" | tail -1', { allowFail: true })), { timeoutMs: 30_000, everyMs: 500 })

export async function stateBeacon() {
  const since = debugLink('beacon-state')
  return waitBeacon('state', { since, timeoutMs: 15_000 })
}

/** The page's "Start exploring" (mode, disclosure, start) and the wait until the plugin and Android say it runs. */
export async function startExploring() {
  debugLink('explore-start')
  await until('exploring to run', async () => (await dumpState()).status.state === 'running', { timeoutMs: 30_000, everyMs: 700 })
  await until('the foreground service', () => serviceInfo().foreground, { timeoutMs: 15_000, everyMs: 500 })
}

export const stopExploringFromPage = async () => {
  debugLink('explore-stop')
  await until('exploring to stop', async () => (await dumpState()).status.state === 'off', { timeoutMs: 20_000, everyMs: 700 })
}

/** What `dumpsys activity services` says of the explore service: { present, foreground, types }. */
export function serviceInfo() {
  const text = sh(`dumpsys activity services ${APP_ID}`, { allowFail: true })
  const i = text.indexOf('alerts.platform.ExploreService')
  if (i < 0) return { present: false, foreground: false, types: null }
  const block = text.slice(i, i + 4000).split(/\n  \* ServiceRecord/)[0]
  const m = /isForeground=true foregroundId=(\d+) types=(0x[0-9a-f]+)/.exec(block)
  return { present: true, foreground: m !== null, types: m ? Number(m[2]) : null }
}
export const LOCATION_FGS_TYPE = 0x8

// ---- walks with positions --------------------------------------------------------------------------------------------

/** One position through the emulator's console (longitude first; sent twice, the second with an altitude: TC problem 7). */
export function geoFix(lat, lon) {
  adb(['emu', 'geo', 'fix', String(lon), String(lat)])
  adb(['emu', 'geo', 'fix', String(lon), String(lat), '10'])
  lastSent = { at: Date.now(), p: [lat, lon] }
}
/** The last position sent through the console and when: where a walk goes on from. */
let lastSent = null

/**
 * Each step of the walks so far, for a failure's diagnosis: when it was sent (device ms), how far it went, the plugin's last
 * fix time before and after it (wall ms of delivery), their gap, and the engine's decision. Distances only, no positions.
 */
export const walkTrace = []

/**
 * The speed of the fused provider's last location (what the plugin receives: Google's own estimate, while the emulator's GPS
 * fixes say 0), in m/s, or null; read from `dumpsys location`, never the position.
 */
export function fusedSpeed() {
  const m = /last location=Location\[fused [^\]]*?vel=([0-9.]+)/.exec(sh('dumpsys location', { allowFail: true, timeout: 30_000 }))
  return m ? Math.round(Number(m[1]) * 100) / 100 : null
}

/** The walker's pace in a walk: a brisk walk, well under the engine's speed gate of 6 m/s (Policy.speedGateMps). */
export const WALK_MPS = 3
export const distM = (a, b) => Math.hypot((b[0] - a[0]) * 111_320, (b[1] - a[1]) * 111_320 * Math.cos((a[0] * Math.PI) / 180))

/** The length of a path of points, in metres. */
export const pathLength = (points) => points.slice(1).reduce((s, p, i) => s + distM(points[i], p), 0)

/** The point `metres` along a path (its first point at 0, its last beyond the end). */
export function pathAt(points, metres) {
  let left = Math.max(0, metres)
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const d = distM(a, b)
    if (left <= d) {
      const f = d === 0 ? 0 : left / d
      return f === 0 ? a : [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]
    }
    left -= d
  }
  return points[points.length - 1]
}

/** One position through the console as a walk sends it: once a second, with an altitude. */
const stepFix = (lat, lon) => {
  adb(['emu', 'geo', 'fix', String(lon), String(lat), '10'])
  lastSent = { at: Date.now(), p: [lat, lon] }
}

/**
 * Walks to the points in order as a person does: a position every second, where a steady pace of `paceMps` has carried the
 * walker along the path in real time (a few metres each), from the last position sent. The phone's fused provider works out
 * a speed of its own from the positions, and the engine takes it: a walk of big steps (160 to 190 m at once when the plan
 * moved from its 20 to 45 s requests to the 5 s one) read as 21 to 23 m/s and the engine said "speed" (EM-ALERT-02, 03, 05
 * to 07, 10 December 2026). At the end it goes on sending the last point until the plugin has decided a position taken
 * there (a request delivers nothing that moved less than its minimum distance, so a position within that of the end
 * counts). Returns the number of new fixes the plugin decided (seen by polling, so at least that many).
 */
export async function walk(points, { paceMps = WALK_MPS } = {}) {
  const path = lastSent ? [lastSent.p, ...points] : points
  const len = pathLength(path)
  const end = path[path.length - 1]
  let decided = 0
  let lastFix = (await dumpState()).status.lastFixAtMs ?? 0
  let nearEndAt = null
  let lastPoll = 0
  let minDist = (await dumpState()).plan?.minDistM ?? 30
  // The plugin's fix times are the phone's wall clock: the walk's own times are put on it.
  const deviceOffset = deviceNowMs() - Date.now()
  const t0 = Date.now()
  for (let tick = 0; ; tick++) {
    const walked = Math.min(len, (paceMps * (Date.now() - t0)) / 1000)
    const here = pathAt(path, walked)
    stepFix(here[0], here[1])
    // The first moment a position near the end was sent (a second's margin): within the request's minimum distance and 15 m
    // more, because the fused provider smooths positions a few metres behind, and once its last delivered one is within the
    // minimum distance of the end it delivers no more.
    if (nearEndAt === null && distM(here, end) <= minDist + 15) nearEndAt = Date.now() + deviceOffset - 1000
    if (Date.now() - lastPoll >= 4000 || walked >= len) {
      lastPoll = Date.now()
      const s = await dumpState()
      minDist = s.plan?.minDistM ?? minDist
      if ((s.status.lastFixAtMs ?? 0) > lastFix) {
        decided++
        lastFix = s.status.lastFixAtMs
        walkTrace.push({ sentAt: deviceNowMs(), walkedM: Math.round(walked), leftM: Math.round(len - walked), fixAt: lastFix, fusedSpeed: fusedSpeed(), decision: s.lastDecision })
        if (process.env.IR_WALK_TRACE === '1') console.log(`  walk ${JSON.stringify(walkTrace[walkTrace.length - 1])}`)
      }
      if (walked >= len && nearEndAt !== null && lastFix >= nearEndAt) return decided
    }
    if (Date.now() - t0 > (len / paceMps) * 1000 + 90_000) throw new Error(`the walk of ${Math.round(len)} m ended, and the plugin decided no position near its end within 90 s (last fix ${lastFix}, near the end from ${nearEndAt}, minimum distance ${minDist} m)`)
    const wait = t0 + (tick + 1) * 1000 - Date.now()
    if (wait > 0) await sleep(wait)
  }
}

const uptimeMs = () => Math.round(Number(sh('cat /proc/uptime').split(' ')[0]) * 1000)
const injected = { wall: 0, elapsed: 0 }

/**
 * A walk with positions put in through the debug hook, with the time of each position chosen here: `stepMs` apart on both
 * clocks, continuing after anything already injected. A person who walks 100 m a minute is slow enough for the speed and jump
 * gates; real positions sent through the console one after another are not (they are seconds apart), so a walk that must
 * not be mistaken for a vehicle is injected. Each position is waited for. Returns what the engine decided on the last one.
 */
export async function injectWalk(points, { stepMs = 60_000, acc = 10 } = {}) {
  let wall = Math.max(deviceNowMs() + clock.offsetMs, injected.wall) + stepMs
  let elapsed = Math.max(uptimeMs(), injected.elapsed) + stepMs
  let last = null
  for (const [lat, lon] of points) {
    injectFix(lat, lon, { acc, speed: 1.4, wall, elapsed })
    last = await until(`the position at ${wall} to be decided`, async () => {
      const s = await dumpState()
      return s.status.lastFixAtMs === wall ? s : null
    }, { timeoutMs: 20_000, everyMs: 300 })
    wall += stepMs
    elapsed += stepMs
  }
  injected.wall = wall
  injected.elapsed = elapsed
  return last
}

/** Out to 400 m south of a place and back to 25 m, in steps of about 100 m (for injectWalk). */
export function leaveAndReturn(place) {
  const south = [100, 200, 300, 400, 300, 200, 100, 25]
  return south.map((m) => [metresNorth(place.lat, -m), place.lon])
}

/** The route of a walk towards a place along a meridian from `fromM` metres south, in `steps` steps ending `endM` metres south of it. */
export function approach(place, { fromM = 700, endM = 25, steps = 5 } = {}) {
  const pts = []
  for (let i = 0; i < steps; i++) {
    const m = fromM + ((endM - fromM) * i) / (steps - 1)
    pts.push([metresNorth(place.lat, -m), place.lon])
  }
  return pts
}

// ---- the notification shade -------------------------------------------------------------------------------------------

/**
 * The notifications of the app as `dumpsys notification --noredact` holds them:
 * { id, tag, channel, flags[], group, summary, title, text, bigText, summaryText, picture, template, actions[], ongoing, timeout, vis, lines[] }.
 */
export function parseNotifications(source, pkg = APP_ID) {
  const out = []
  // Only the live list ("Notification List"): later sections (the attention state, the archive, the ranking) name the same
  // records again. A record is also kept once whatever happens to be repeated within the list.
  const start = source.indexOf('Notification List:')
  const rest = start < 0 ? source : source.slice(start)
  const end = rest.search(/\n {2}(?!Notification List)\S/)
  const text = end < 0 ? rest : rest.slice(0, end)
  const seen = new Set()
  const parts = text.split(/\n(?=\s*NotificationRecord\()/)
  for (const part of parts) {
    const head = /NotificationRecord\(\S+ pkg=(\S+) user=\S+ id=(-?\d+) tag=(\S+) importance=(\d+)/.exec(part)
    if (!head || head[1] !== pkg) continue
    const key = `${head[2]}|${head[3]}`
    if (seen.has(key)) continue
    seen.add(key)
    // An alert that names a place carries a second one without names, for a lock screen that hides them (decision I-83): it
    // is dumped inside the first, with its own title and actions, and is read apart.
    const whole = part.split(/\n\s*NotificationRecord\(/)[0] ?? part
    const nested = /\n(\s+)publicNotification=\n[\s\S]*?(?=\n\1\S)/.exec(whole)?.[0] ?? ''
    const block = whole.replace(nested, '')
    const channel = /Notification\(channel=(\S+)/.exec(block)?.[1] ?? null
    const flags = (/\n\s+flags=(\S*)/.exec(block)?.[1] ?? '').split('|').filter(Boolean)
    const groupKey = /\n\s+groupKey=(\S+)/.exec(block)?.[1] ?? ''
    const group = /\|g:([^|\s]+)/.exec(groupKey)?.[1] ?? null
    const extra = (name) => {
      const m = new RegExp(`\\n\\s+${name.replace(/\./g, '\\.')}=(?:String|CharSequence|SpannableString|SpannableStringBuilder) \\(([\\s\\S]*?)\\)(?=\\n\\s+\\S+=|\\n\\s+\\}|$)`).exec(block)
      return m ? m[1] : null
    }
    const actions = [...block.matchAll(/\n\s+\[(\d+)\] "([^"]*)" ->/g)].map((m) => m[2])
    const picture = /android\.picture=Bitmap \((\d+)x(\d+)\)/.exec(block)
    const lines = (/android\.textLines=CharSequence\[\] \(([\s\S]*?)\)\n\s+\S+=/.exec(block)?.[1] ?? '').split(/,\s*(?=\S)/).filter(Boolean)
    out.push({
      id: Number(head[2]),
      tag: head[3] === 'null' ? null : head[3],
      importance: Number(head[4]),
      channel,
      flags,
      group,
      summary: flags.includes('GROUP_SUMMARY'),
      ongoing: flags.includes('ONGOING_EVENT'),
      title: extra('android.title'),
      text: extra('android.text'),
      bigText: extra('android.bigText'),
      summaryText: extra('android.summaryText'),
      picture: picture ? { w: Number(picture[1]), h: Number(picture[2]) } : null,
      template: /android\.template=String \((\S+)\)/.exec(block)?.[1] ?? null,
      actions,
      timeout: /timeout=(\S+)/.exec(block)?.[1] ?? null,
      lines,
      lockTitle: /android\.title=(?:String|CharSequence) \(([^)\n]*)\)/.exec(nested)?.[1] ?? null,
      raw: block,
    })
  }
  return out
}

export const notifications = () => parseNotifications(sh('dumpsys notification --noredact', { timeout: 60_000 }))
/** Alert notifications only (tag alert-*), not the status notice, the confirmations or the group summary. */
export const alertNotifications = () => notifications().filter((n) => n.tag?.startsWith('alert-') && !n.summary)
export const statusNotice = () => notifications().find((n) => n.id === 1)

export async function waitNotification(what, pred, { timeoutMs = 60_000 } = {}) {
  return until(what, () => notifications().find(pred) ?? null, { timeoutMs, everyMs: 700 })
}

/** Opens the shade, waits until it is fully open and has stopped moving, and saves a screenshot of it. */
export async function shadeShot(name) {
  adb(['shell', 'cmd', 'statusbar', 'expand-notifications'])
  await until('the shade to be open', () => uiNodes().some((n) => n.text === 'Clear all' || n.text === 'Manage' || n.id.endsWith('notification_stack_scroller')), { timeoutMs: 20_000, everyMs: 700 })
  return settledScreenshot(join(OUT, name))
}

export const collapseShade = () => adb(['shell', 'cmd', 'statusbar', 'collapse'], { allowFail: true })

// ---- UI Automator on the system's own screens (the WebView's content is not readable, the shade and dialogs are) -----

function uiDump() {
  adb(['shell', 'uiautomator', 'dump', '/sdcard/ir-ui.xml'], { allowFail: true })
  return adb(['shell', 'cat', '/sdcard/ir-ui.xml'], { allowFail: true })
}

/** Nodes of the current screen: { text, id, bounds: [x1,y1,x2,y2], cx, cy }. */
export function uiNodes() {
  const xml = uiDump()
  const nodes = []
  for (const m of xml.matchAll(/<node [^>]*?text="([^"]*)"[^>]*?resource-id="([^"]*)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)) {
    const [x1, y1, x2, y2] = m.slice(3, 7).map(Number)
    nodes.push({ text: m[1], id: m[2], bounds: [x1, y1, x2, y2], cx: Math.round((x1 + x2) / 2), cy: Math.round((y1 + y2) / 2) })
  }
  return nodes
}

/** Taps the node with this resource id or exact text; waits for it to appear. */
export async function tapNode(match, { timeoutMs = 20_000 } = {}) {
  const n = await until(`the screen element ${JSON.stringify(match)}`, () => uiNodes().find((x) => (match.id ? x.id === match.id : x.text === match.text)) ?? null, { timeoutMs, everyMs: 700 })
  adb(['shell', 'input', 'tap', String(n.cx), String(n.cy)])
  return n
}

/** Opens the shade and taps the action button of a notification by its label. */
export async function tapShadeAction(label, { ofTitle } = {}) {
  adb(['shell', 'cmd', 'statusbar', 'expand-notifications'])
  try {
    await tapNode({ text: label }, { timeoutMs: 12_000 })
  } catch (e) {
    // The notification is collapsed and shows no actions: open the row of its title (the chevron on the same line) and look again.
    const title = ofTitle ?? (label === 'Stop' ? 'Exploring' : null)
    const nodes = uiNodes()
    const row = title === null ? null : nodes.find((x) => x.text === title)
    const chevrons = nodes.filter((x) => x.id.endsWith('expand_button'))
    const chevron = row ? chevrons.sort((a, b) => Math.abs(a.cy - row.cy) - Math.abs(b.cy - row.cy))[0] : chevrons[0]
    if (!chevron) throw e
    adb(['shell', 'input', 'tap', String(chevron.cx), String(chevron.cy)])
    await tapNode({ text: label }, { timeoutMs: 15_000 })
  }
}

/** Taps a notification's body (not an action) by its title text. */
export async function tapShadeTitle(title) {
  adb(['shell', 'cmd', 'statusbar', 'expand-notifications'])
  await tapNode({ text: title })
}

// ---- reading beacons and logs --------------------------------------------------------------------------------------------

/** The names of the plugin's methods the page called, in order, from the Capacitor log (`methodName: x`). */
export function pluginCalls(since = 0) {
  const text = adb(['logcat', '-d', '-v', 'epoch', '-s', 'Capacitor/Plugin:V'], { allowFail: true, timeout: 60_000 })
  const calls = []
  for (const line of text.split('\n')) {
    const m = /pluginId: IrAlerts, methodName: (\w+)/.exec(line)
    if (!m) continue
    const at = Number(line.trim().split(/\s+/)[0]) * 1000
    if (at >= since) calls.push(m[1])
  }
  return calls
}

export const alertsCount = async () => (await dumpState()).alerts.length

/** For `scenario(..., { onFail: diagnose })`: the plugin's state, the notifications and the location log, saved beside the screenshots. */
export async function diagnose(id) {
  const parts = []
  try {
    parts.push('== plugin state ==', JSON.stringify(await dumpState(), null, 1))
  } catch (e) {
    parts.push(`(no plugin state: ${e.message})`)
  }
  parts.push('== notifications of the app ==', JSON.stringify(notifications().map(({ raw, ...n }) => n), null, 1))
  parts.push('== location providers (the app\'s lines) ==', sh('dumpsys location | grep -E "gps provider|fused provider" | tail -20', { allowFail: true }))
  parts.push('== the service ==', JSON.stringify(serviceInfo()))
  if (walkTrace.length) parts.push('== the walk\'s steps (sent at, metres, plugin fix before and after, gap ms, decision) ==', ...walkTrace.map((w) => JSON.stringify(w)))
  // What was on the screen when it failed: the window in front, the readable text of the screen, and a screenshot to look at.
  parts.push('== the window in front ==', sh('dumpsys window | grep -E "mCurrentFocus|mFocusedApp"', { allowFail: true }).trim())
  try {
    parts.push('== the screen\'s readable text ==', uiNodes().filter((n) => n.text).map((n) => `${n.text} [${n.id}]`).join('\n'))
  } catch (e) {
    parts.push(`(no window dump: ${e.message})`)
  }
  try {
    parts.push(`== screenshot ==\n${screenshot(join(OUT, `failure-${id}.png`))}`)
  } catch (e) {
    parts.push(`(no screenshot: ${e.message})`)
  }
  const file = saveText(`failure-${id}.txt`, parts.join('\n'))
  console.log(`  diagnosis saved: ${file}`)
}

export function saveText(name, text) {
  mkdirSync(OUT, { recursive: true })
  const file = join(OUT, name)
  writeFileSync(file, text)
  return file
}

// ---- a phone whose GPS finds nothing (indoors, in a drawer) -------------------------------------------------------------

/**
 * Puts Android's test provider in place of the emulator's GPS: with no position set on it, a request of high accuracy
 * gets nothing, as a phone indoors gets no GPS. (The emulator's own GPS repeats the last position sent through the
 * console at every request's interval, so a burst would otherwise always find a precise position.) The shell needs the
 * mock-location permission for it. Always call `restoreGps` in a finally.
 */
export function silenceGps() {
  sh('appops set com.android.shell android:mock_location allow')
  sh('cmd location providers add-test-provider gps --supportsAltitude --supportsSpeed --supportsBearing')
  sh('cmd location providers set-test-provider-enabled gps true')
}

/** One position from the test provider that stands in for GPS (after `silenceGps`), with the accuracy given. */
export function gpsTestFix(lat, lon, acc) {
  sh(`cmd location providers set-test-provider-location gps --location ${lat},${lon} --accuracy ${acc}`)
}

/** Takes the test provider away (the emulator's own GPS comes back) and the shell's mock-location permission with it. */
export function restoreGps() {
  sh('cmd location providers remove-test-provider gps', { allowFail: true })
  sh('appops set com.android.shell android:mock_location default', { allowFail: true })
}

/**
 * The plugin's log of every plan it applies (`IrAlertsPlan` lines), on or off; read with `planLog`. Turning it on also
 * makes the log buffer 16 MB, so that the lines of a scenario of 15 minutes or more are still there at its end.
 */
export function setPlanLog(on) {
  if (on) adb(['logcat', '-G', '16M'], { allowFail: true })
  debugBroadcast('PLAN_LOG', { on: ['z', on] })
}

/** The plans the plugin applied since `since` (device epoch ms): [{ at, level, priority, intervalMs }]. */
export function planLog(since = 0) {
  const text = adb(['logcat', '-d', '-v', 'epoch', '-s', 'IrAlertsPlan:D'], { allowFail: true, timeout: 60_000 })
  const out = []
  for (const line of text.split('\n')) {
    const m = /plan level=(\d+) (\w+) interval=(\d+)/.exec(line)
    if (!m) continue
    const at = Math.round(Number(line.trim().split(/\s+/)[0]) * 1000)
    if (at >= since) out.push({ at, level: Number(m[1]), priority: m[2], intervalMs: Number(m[3]) })
  }
  return out
}

/** Runs of high accuracy in a sequence of plans [{ at, priority }], up to `endAt`: [{ from, to, ms }] (an open run ends at endAt). */
export function highRuns(plans, endAt) {
  const runs = []
  let open = null
  for (const p of plans) {
    if (p.priority === 'high' && open === null) open = p.at
    else if (p.priority !== 'high' && open !== null) {
      runs.push({ from: open, to: p.at, ms: p.at - open })
      open = null
    }
  }
  if (open !== null) runs.push({ from: open, to: endAt, ms: endAt - open, open: true })
  return runs
}

export { appPid, beacons, forceStop, launch, sleep, until, waitBeacon, waitReady, existsSync, dirname, homedir, SERIAL, spawnSync }
