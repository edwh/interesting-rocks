#!/usr/bin/env node
// EM-ALERT-16, the walk drive-then-walk (trips.md 6.3 and 13 step 3; alerts.md 12.4): "Quiet when I am driving" through the
// real Android service, fed by the real position source. The traces driving-lights and driving-park-walk, and a slow town
// after a fast road, played on the emulator past a lone holy well (Our Lady's Well, fixture data, radius 100 m), along its
// meridian.
//
// How a position gets in (found on 11 December 2026, see alerts.md 12.4 E-29): a position sent through the emulator's console
// reaches the plugin through Play services' fused provider, which states the speed the console fix states. The console's
// `geo fix` states 0 unless a velocity is given (its fifth argument, in knots), and a fix that states a walking pace never
// counts towards driving, so every fix of this walk states its speed. The debug hook INJECT_FIX states exactly the speed it
// is given, and none when it is given none. A position that stands still reaches the plugin not at all (the request's
// minimum distance holds it back): a still phone gets no fix.
//
// Every drive is 13 m/s along the meridian from 1200 m south of the well (1500 m in (g)), its positions stating 13 m/s.
//   (a) driving-lights, real clock, real source: the drive to 50 m south of the well; 3 minutes stopped there with a fix
//       stating 0 every 5 s (put in through the debug hook on the real clock, since a still phone's provider sends none);
//       on north to 300 m past it, back south to 50 m north of it; 3 minutes stopped with no fix at all; pulling away at
//       2 m/s for 30 s through the radius, then 13 m/s on. No alert; quiet throughout.
//   (f), (f2) driving-park-walk with a wobble, real clock, real source: the drive to 50 m south of the well, sat 20 s, then
//       160 m north past it at a mean of 1.3 m/s, each second's position up to 3.5 m out from the line and its stated speed
//       wandering between 0.8 and 2.6 m/s ((f2): another wobble, another seed). Quiet until the walker is about 80 m from
//       where the walk could begin (the engine's own `walkFrom`, read from the debug state), then told once, inside the
//       five minutes. In (f) the alerts screen is read and photographed in light and dark mode while quiet and after.
//   (f18) the same walk, brisk: a mean of 1.8 m/s, stated between 1.3 and 2.9 m/s.
//   (g) a slow town after a fast road: 13 m/s to 530 m south of the well, then six minutes of streets at 8 m/s with a stop
//       of 60 s 50 m from the well every two minutes (no fix while stopped). Quiet at every stop and throughout, though
//       the last stops come more than five minutes after the last travel above 25 mph.
//   (c) the same drive with "Quiet when I am driving" off (includeVehicles true): the well is told, as the released app
//       told it with "Buzz when I am travelling fast" on; never quiet.
//   (d) driving-lights on an injected clock, through the debug hook, with no stated speed on the drive: quiet through 3
//       minutes of fixes stating 0, no alert.
//   (i) a gap: the drive to 50 m south of the well, then on an injected clock 150 s with no fix and a first fix with no
//       stated speed 90 m on, inside the well's radius, as a car that moved off while the phone had no position; then on
//       at 13 m/s (stated, 5 s apart, through the debug hook). Still quiet, no alert.
//   Not run unless named in IR_PARTS:
//   (e) the console without a velocity: the fixes reach the plugin stating 0, and a drive at 13 m/s is never quiet (why
//       the parts above state their speed). Recorded, not judged (run on 11 December 2026).
//   (h) the silence alarm: after the drive, the phone 50 m from the well and Android's test provider in place of GPS with
//       no position, nothing touched. The quiet must end with no fix, at the first silence alarm at least five minutes
//       after the last fast travel. Real clock, up to 21 minutes: the alarm runs on the elapsed clock, which the debug
//       clock does not move.
//
// Every expectation is the design's (trips.md 6.2 in words): quiet at a stop of three minutes after a drive and through
// slow streets, told once about 80 m are walked, the line on the screen while quiet. None depends on how a version of the
// rule counts its steps.
//
// About 45 minutes: run only with --long or --only EM-ALERT-16. IR_PARTS=a,f runs some parts (for finding out why one failed).
// Screenshots and the walk's log go to build/quiet-driving/emulator/ (not committed). No position is written anywhere:
// only metres from the well.
//
//   node scripts/app/emulator/em-alert-drive.mjs        prints PASSED or FAILED
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT, adb, appPid, deviceNowMs, scenario, screenshot, settledScreenshot, sh, sleep, until } from './lib/emu.mjs'
import { FIXTURE_APK, PLACES, QUIET_OFF, alertNotifications, collapseShade, debugLink, diagnose, dumpState, freshApp, goHome, injectFix, metresEast, metresNorth, planLog, restoreGps, setPlanLog, silenceGps } from './lib/alerts.mjs'
import { attach, texts, unforward } from './lib/webview.mjs'

const W = PLACES.ourLady
const SHOTS = join(ROOT, 'build', 'quiet-driving', 'emulator')
const KNOTS_PER_MPS = 1.943844
const DRIVE_MPS = 13
const TOWN_MPS = 8
const START_M = -1200
/** The five minutes after the last fast travel (Policy.drivingHoldMs). */
const HOLD_S = 300
/**
 * "Told once about 80 m are walked from where the walk could begin": the distance from the engine's `walkFrom` to the fix
 * that was told. At least 80 m by the rule; positions on foot come about every 5 s, so at most one step (up to about 15 m
 * with the wobble) beyond.
 */
const ABOUT_80 = [80, 100]
const PARTS = (process.env.IR_PARTS ?? 'a,f,f2,f18,g,c,d,i').split(',')

/** Metres north of the well (south when negative) as a position on its meridian. */
const at = (m) => [metresNorth(W.lat, m), W.lon]
/** A position of the debug state ({ lat, lon }) as metres north and east of the well, to a tenth. */
const COS = Math.cos((W.lat * Math.PI) / 180)
const metres = (p) => (p ? { n: Math.round((p.lat - W.lat) * 111_320 * 10) / 10, e: Math.round((p.lon - W.lon) * 111_320 * COS * 10) / 10 } : null)
const apart = (a, b) => Math.round(Math.hypot(a.n - b.n, a.e - b.e) * 10) / 10

/** The walk's own log: one line per look at the plugin. Metres from the well only. */
const log = []
const t0 = Date.now()
const secs = () => Math.round((Date.now() - t0) / 1000)

/** A small seeded random source, so that a wobble is the same on every run. */
function random(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * One position through the console stating its speed (longitude first; altitude 10 m, 8 satellites, velocity in knots),
 * `eastM` metres off the meridian.
 */
function consoleFix(m, mps, eastM = 0) {
  const [lat, lon0] = at(m)
  const lon = eastM === 0 ? lon0 : metresEast(lat, lon0, eastM)
  if (mps === null) adb(['emu', 'geo', 'fix', String(lon), String(lat), '10'])
  else adb(['emu', 'geo', 'fix', String(lon), String(lat), '10', '8', (mps * KNOTS_PER_MPS).toFixed(4)])
}

/** The speed on the last location of the gps and fused providers as `dumpsys location` prints them ('none' when not stated). */
function providerSpeeds() {
  const text = sh('dumpsys location', { allowFail: true, timeout: 30_000 })
  const last = (p) => {
    const all = [...text.matchAll(new RegExp(`Location\\[${p} [^\\]]*\\]`, 'g'))]
    if (!all.length) return null
    const v = /vel=([0-9.]+)/.exec(all[all.length - 1][0])
    return v ? Math.round(Number(v[1]) * 100) / 100 : 'none'
  }
  return { gps: last('gps'), fused: last('fused') }
}

/**
 * The driving latch as the debug state shows it (DebugHooks `latch`): driving, seconds since the last fast travel, and where
 * the walk could begin and the last accepted fix, in metres from the well.
 */
function latchOf(s) {
  const l = s.latch
  if (!l) return null
  return {
    driving: l.driving,
    fastAgoS: l.lastFastMs === null ? null : Math.round((l.elapsedNowMs - l.lastFastMs) / 1000),
    speedSmooth: typeof l.speedSmooth === 'number' ? Math.round(l.speedSmooth * 100) / 100 : null,
    walkFrom: metres(l.walkFrom === null ? null : l.walkFrom),
    last: metres(l.last === null ? null : l.last),
    lastAt: l.last?.elapsedMs ?? null,
  }
}

/** A look at the plugin: its decision on the last fix, the status's quietForSpeed, the alerts stored and the latch. */
let lastFixSeen = null
async function look(part, m, { speeds = false } = {}) {
  const s = await dumpState()
  const fresh = s.status.lastFixAtMs !== lastFixSeen
  lastFixSeen = s.status.lastFixAtMs
  const latch = latchOf(s)
  const row = { t: secs(), part, m: Math.round(m), newFix: fresh, decision: s.lastDecision, quiet: s.status.quietForSpeed, alerts: s.alerts.length, plan: s.plan ? `L${s.plan.level}` : null, latch }
  if (speeds && fresh) Object.assign(row, { speeds: providerSpeeds() })
  log.push(row)
  if (process.env.IR_WALK_TRACE === '1') console.log(`  ${JSON.stringify(row)}`)
  return { s, row, latch }
}

/**
 * Travels along the meridian from `fromM` to `toM` at `mps` in real time, a console fix every second stating that speed, and
 * looks at the plugin every 2 s. Returns the looks.
 */
async function travel(part, fromM, toM, mps, { speeds = false, stated = true, stopWhen } = {}) {
  const dir = Math.sign(toM - fromM)
  const len = Math.abs(toM - fromM)
  const start = Date.now()
  const looks = []
  let lastLook = 0
  for (let tick = 0; ; tick++) {
    const gone = Math.min(len, (mps * (Date.now() - start)) / 1000)
    const m = fromM + dir * gone
    consoleFix(m, stated ? mps : null)
    if (Date.now() - lastLook >= 2000 || gone >= len) {
      lastLook = Date.now()
      const l = await look(part, m, { speeds })
      looks.push(l)
      if (stopWhen?.(l)) return looks
    }
    if (gone >= len) return looks
    const wait = start + (tick + 1) * 1000 - Date.now()
    if (wait > 0) await sleep(wait)
  }
}

/**
 * A walk as a person walks, with a wobble: north from `fromM` to `toM` at a steady mean of `meanMps`; each second's position
 * up to `jitterM` out from the line in any direction, and the speed it states wandering between `lo` and `hi` (a smoothed
 * random walk; Play services smooths it again). Seeded, so the same on every run. Looks every 2 s. Returns the looks and the
 * stated speeds' mean.
 */
async function wobbleWalk(part, fromM, toM, meanMps, { lo, hi, jitterM = 3.5, seed = 16 } = {}) {
  const rnd = random(seed)
  const looks = []
  let line = fromM
  let stated = meanMps
  let sum = 0
  let n = 0
  let lastLook = 0
  const start = Date.now()
  for (let i = 0; line < toM; i++) {
    line = Math.min(toM, line + meanMps)
    const target = lo + (hi - lo) * rnd() ** 1.6
    stated = Math.min(hi, Math.max(lo, 0.5 * stated + 0.5 * target))
    sum += stated
    n++
    const r = jitterM * Math.sqrt(rnd())
    const a = 2 * Math.PI * rnd()
    consoleFix(line + r * Math.cos(a), stated, r * Math.sin(a))
    if (Date.now() - lastLook >= 2000 || line >= toM) {
      lastLook = Date.now()
      looks.push(await look(part, line, { speeds: true }))
    }
    const wait = start + (i + 1) * 1000 - Date.now()
    if (wait > 0) await sleep(wait)
  }
  return { looks, statedMean: Math.round((sum / n) * 100) / 100 }
}

/**
 * Stays at `m` for `holdS` seconds, the console stating speed 0 every second (a still phone's GPS: its provider delivers none,
 * the position having moved less than the request's minimum distance). With `inject`, a fix stating 0 every 5 s through the
 * debug hook on the real clock, as a phone that does deliver positions at the lights would.
 */
async function hold(part, m, holdS, { inject = false } = {}) {
  const start = Date.now()
  const looks = []
  let injected = 0
  for (let tick = 0; Date.now() - start < holdS * 1000; tick++) {
    consoleFix(m, 0)
    if (inject && tick % 5 === 0) {
      const [lat, lon] = at(m)
      injectFix(lat, lon, { acc: 10, speed: 0 })
      injected++
    }
    if (tick % 2 === 0) looks.push(await look(part, m))
    const wait = start + (tick + 1) * 1000 - Date.now()
    if (wait > 0) await sleep(wait)
  }
  looks.push(await look(part, m))
  return { looks, injected }
}

/**
 * After arriving: the provider delivers what it gathered (batched, up to 40 s at the far levels) once it is due. Waits,
 * the console stating speed 0, until the plugin has decided a fix delivered after the arrival.
 */
async function settleAt(part, m) {
  const arrived = deviceNowMs()
  const start = Date.now()
  for (;;) {
    consoleFix(m, 0)
    const { s } = await look(part, m)
    if ((s.status.lastFixAtMs ?? 0) >= arrived) return Math.round((Date.now() - start) / 1000)
    if (Date.now() - start > 90_000) throw new Error(`${part}: the plugin decided no fix in the 90 s after arriving at ${m} m`)
    await sleep(1000)
  }
}

/** The alerts screen: its driving line, and a screenshot in light and in dark mode. */
async function alertsScreen(name) {
  debugLink('route', { path: '/alerts' })
  const page = await attach(Number(appPid()))
  try {
    await until('the alerts screen', async () => (await texts(page, 'alerts-card')).length > 0, { timeoutMs: 30_000, everyMs: 500 })
    await sleep(1500) // the status comes to the page as an event when it is shown
    const line = (await texts(page, 'alerts-driving'))[0] ?? null
    const shots = []
    for (const mode of ['light', 'dark']) {
      sh(`cmd uimode night ${mode === 'dark' ? 'yes' : 'no'}`)
      await until(`the page in ${mode} mode`, () => page.eval(`matchMedia('(prefers-color-scheme: dark)').matches === ${mode === 'dark'}`), { timeoutMs: 15_000, everyMs: 300 })
      const file = join(SHOTS, `${name}-${mode}.png`)
      try {
        shots.push(await settledScreenshot(file, { timeoutMs: 15_000 }))
      } catch {
        await sleep(1500) // the test advert moves; a plain screenshot then
        shots.push(screenshot(file))
      }
    }
    return { line, shots }
  } finally {
    sh('cmd uimode night no', { allowFail: true })
    page.close()
    unforward()
  }
}

const alertsForWell = () => alertNotifications().filter((n) => n.title === W.name)

/** The settings in the plugin: "Quiet when I am driving" is includeVehicles false. */
async function includeVehicles() {
  return JSON.parse((await dumpState()).meta.settings_json ?? '{}').includeVehicles
}

const failures = []
async function part(name, fn, note) {
  if (!PARTS.includes(name)) return
  try {
    await fn()
  } catch (e) {
    failures.push(`(${name}) ${e.message}`)
    note(`(${name}) FAILED: ${e.message}`)
  }
}

/**
 * Part (b) and (b18): the drive, 20 s sat, the walk with a wobble; judged in the design's terms. Returns what the screen
 * showed when `screens` is set.
 */
async function driveThenWalk(name, note, { meanMps, lo, hi, screens, seed }) {
  await freshApp({ parkAt: at(START_M) })
  await goHome()
  await travel(`${name} drive`, START_M, -50, DRIVE_MPS, { speeds: true })
  const settled = await settleAt(`${name} arrive`, -50)
  if ((await look(`${name} arrived`, -50)).latch?.driving !== true) throw new Error('the drive did not begin driving (the latch, by the debug state)')
  await hold(`${name} sat in the car`, -50, 20)
  const quietScreen = screens ? await alertsScreen(`${name}-quiet`) : null
  if (quietScreen) note(`(${name}) after the drive (a fix ${settled} s after arriving), the alerts screen says: ${JSON.stringify(quietScreen.line)}; ${quietScreen.shots.join(', ')}`)
  if (screens) await goHome()
  const beforeWalk = await look(`${name} before the walk`, -50)
  if (!beforeWalk.s.status.quietForSpeed) throw new Error('not quiet for speed when the walk began')
  if (beforeWalk.s.alerts.length) throw new Error('an alert before the walk')
  const { looks, statedMean } = await wobbleWalk(`${name} walk at ${meanMps} m/s with a wobble`, -50, 110, meanMps, { lo, hi, seed })
  const told = looks.find((l) => l.s.alerts.length > 0)
  const handed = looks.filter((l) => l.row.newFix && l.row.speeds).map((l) => l.row.speeds.fused)
  note(`(${name}) after the drive (a fix ${settled} s after arriving) a walk of 160 m at a mean of ${meanMps} m/s, positions up to 3.5 m out, stated ${lo} to ${hi} m/s (mean ${statedMean}): the plugin was handed ${handed.length} fixes stating ${handed.join(', ')} m/s; quiet for speed at ${looks.filter((l) => l.s.status.quietForSpeed).length} of ${looks.length} looks`)
  if (!told) {
    const end = looks[looks.length - 1]
    throw new Error(`no alert on a walk of 160 m past the well after the drive (at the end: quiet ${end.s.status.quietForSpeed}, the walk could begin at ${JSON.stringify(end.latch?.walkFrom)}, the last fast travel ${end.latch?.fastAgoS} s before)`)
  }
  const beforeTold = looks.slice(0, looks.indexOf(told))
  // Where the walk could begin: the engine's walkFrom at the last look before the alert (it is emptied when the quiet ends).
  const lastBefore = [...beforeTold].reverse().find((l) => l.latch?.walkFrom) ?? beforeWalk
  const walkFrom = lastBefore.latch?.walkFrom ?? null
  const toldAt = told.latch?.last ?? null
  const fromStart = walkFrom && toldAt ? apart(walkFrom, toldAt) : null
  const fastAgo = told.latch?.fastAgoS ?? null
  note(`(${name}) the walk could begin at ${walkFrom ? `${walkFrom.n} m north, ${walkFrom.e} m east of the well (${Math.round((walkFrom.n + 50) * 10) / 10} m from where the car stopped)` : 'an unknown place (no latch in the debug state)'}; told at the fix ${toldAt ? `${toldAt.n} m north, ${toldAt.e} m east` : '?'}, ${fromStart} m from there and ${told.row.m + 50} m along the walk's line; ${fastAgo} s after the last fast travel; the engine decided "${told.s.lastDecision}", quiet for speed at ${beforeTold.filter((l) => l.s.status.quietForSpeed).length} of ${beforeTold.length} looks before it, then ${told.s.status.quietForSpeed}`)
  if (beforeTold.some((l) => !l.s.status.quietForSpeed)) throw new Error(`the status was not quiet for speed ${beforeTold.find((l) => !l.s.status.quietForSpeed).row.m + 50} m into the walk, before the alert`)
  if (told.s.status.quietForSpeed) throw new Error('the status still said quiet for speed with the alert')
  if (fromStart === null) throw new Error('the debug state has no latch: where the walk could begin is not known (a build older than EM-ALERT-16 of 11 December?)')
  if (fromStart < ABOUT_80[0] || fromStart > ABOUT_80[1]) throw new Error(`told ${fromStart} m from where the walk could begin, not about 80 m`)
  if (fastAgo !== null && fastAgo >= HOLD_S) throw new Error(`told ${fastAgo} s after the last fast travel: by the five minutes, not by the walk`)
  await until('the alert on the shade', () => alertsForWell()[0], { timeoutMs: 30_000 })
  const stored = (await dumpState()).alerts.length
  if (stored !== 1 || alertsForWell().length !== 1) throw new Error(`told ${stored} times (${alertsForWell().length} on the shade), not once`)
  const n = alertsForWell()[0]
  note(`(${name}) the notification: "${n.title}: ${n.text}" on ${n.channel}`)
  if (!screens) return
  const loudScreen = await alertsScreen(`${name}-after`)
  note(`(${name}) after the walk the alerts screen's driving line: ${JSON.stringify(loudScreen.line)}; ${loudScreen.shots.join(', ')}`)
  await goHome()
  const words = 'Quiet while you seem to be driving. Alerts start again once you have walked a little way.'
  if (quietScreen.line !== words) throw new Error(`while quiet the alerts screen said ${JSON.stringify(quietScreen.line)}`)
  if (loudScreen.line !== null) throw new Error(`after the walk the alerts screen still says ${JSON.stringify(loudScreen.line)}`)
}

await scenario('EM-ALERT-16', 'drive-then-walk: after a drive the service stays quiet at the lights, in a queue and through slow streets, tells the place once about 80 m are walked, ends the quiet on a still phone after five minutes, and tells the place at once with "Quiet when I am driving" off [REQ-21, REQ-12]', async (note) => {
  // ---- (a) driving-lights through the real source, real clock ----
  await part('a', async () => {
    await freshApp({ parkAt: at(START_M) })
    if ((await includeVehicles()) !== false) throw new Error('"Quiet when I am driving" is not on in a fresh install')
    await goHome()
    const drive = await travel('a drive', START_M, -50, DRIVE_MPS)
    const settled = await settleAt('a arrive', -50)
    const arrived = await look('a arrived', -50)
    if (arrived.latch?.driving !== true || !arrived.s.status.quietForSpeed) throw new Error('the drive of 1150 m at 13 m/s did not begin driving (the latch, by the debug state)')
    const firstQuiet = drive.find((l) => l.s.status.quietForSpeed) ?? arrived
    const stopA = await hold('a stop, fixes stating 0', -50, 180, { inject: true })
    const on = await travel('a on north', -50, 300, DRIVE_MPS)
    const back = await travel('a back south', 300, 50, DRIVE_MPS)
    const settledB = await settleAt('a arrive again', 50)
    const stopB = await hold('a stop, no fix', 50, 180)
    const pull = await travel('a pulling away at 2 m/s', 50, -10, 2.0)
    const onSouth = await travel('a on south', -10, -800, DRIVE_MPS)
    const after = [...(drive.includes(firstQuiet) ? drive.slice(drive.indexOf(firstQuiet)) : []), arrived, ...stopA.looks, ...on, ...back, ...stopB.looks, ...pull, ...onSouth]
    const loud = after.filter((l) => !l.s.status.quietForSpeed)
    const stopFixes = stopA.looks.filter((l) => l.row.newFix).length
    const stopBFixes = stopB.looks.filter((l) => l.row.newFix).length
    note(`(a) real clock, the console stating 13 m/s: quiet for speed ${firstQuiet.row.t - drive[0].row.t} s into the drive, ${Math.round(firstQuiet.row.m - START_M)} m from its start; a fix at the stop ${settled} s after arriving`)
    note(`(a) stop 50 m south of the well, 3 minutes, ${stopA.injected} fixes stating 0 put in every 5 s on the real clock (new fix seen at ${stopFixes} of ${stopA.looks.length} looks); decisions there: ${[...new Set(stopA.looks.map((l) => l.s.lastDecision))].join(', ')}; the last fast travel ${stopA.looks[stopA.looks.length - 1].latch?.fastAgoS} s before the stop's end`)
    note(`(a) on through the radius at 13 m/s, back to 50 m north (a fix ${settledB} s after arriving), 3 minutes with no fix (new fix seen at ${stopBFixes} looks), 60 m at 2 m/s through the radius, on at 13 m/s: decisions ${[...new Set([...on, ...back, ...stopB.looks, ...pull, ...onSouth].map((l) => l.s.lastDecision))].join(', ')}`)
    const stored = (await dumpState()).alerts.length
    if (loud.length) throw new Error(`the status was not quiet for speed at ${loud.length} looks after the drive began: first at ${loud[0].row.t} s, ${loud[0].row.m} m from the well (${loud[0].row.part}), decision ${loud[0].s.lastDecision}`)
    if (stored || alertsForWell().length) throw new Error(`${stored} alerts stored, ${alertsForWell().length} on the shade: the well was told while driving`)
    if (!stopA.looks.some((l) => l.s.lastDecision === 'speed' && l.row.newFix)) throw new Error('no fix stating 0 at the stop was decided "speed"')
    note('(a) PASSED: no alert, quiet for speed from the drive to the end, through both stops and the pulling away')
  }, note)

  // ---- (f), (f2) driving-park-walk with a wobble through the real source, real clock, and the alerts screen ----
  await part('f', async () => {
    await driveThenWalk('f', note, { meanMps: 1.3, lo: 0.8, hi: 2.6, screens: true, seed: 16 })
    note('(f) PASSED: quiet until about 80 m from where the walk could begin, then told once, inside the five minutes; quiet for speed true, then false; the line shown while quiet and gone after')
  }, note)
  await part('f2', async () => {
    await driveThenWalk('f2', note, { meanMps: 1.3, lo: 0.8, hi: 2.6, screens: false, seed: 27 })
    note('(f2) PASSED: another wobble, told once about 80 m from where the walk could begin')
  }, note)

  // ---- (f18) the same, brisk ----
  await part('f18', async () => {
    await driveThenWalk('f18', note, { meanMps: 1.8, lo: 1.3, hi: 2.9, screens: false, seed: 38 })
    note('(f18) PASSED: a brisk walk with a wobble, told once about 80 m from where it could begin')
  }, note)

  // ---- (c) "Quiet when I am driving" off: the same drive tells the place ----
  await part('c', async () => {
    await freshApp({ settings: { ...QUIET_OFF, includeVehicles: true }, parkAt: at(START_M) })
    if ((await includeVehicles()) !== true) throw new Error('the switch did not reach the plugin')
    await goHome()
    const looks = await travel('c drive', START_M, -50, DRIVE_MPS)
    looks.push(...(await hold('c stop', -50, 45)).looks)
    let told = looks.find((l) => l.s.alerts.length > 0)
    if (!told) {
      const on = await travel('c on north', -50, 400, DRIVE_MPS, { stopWhen: (l) => l.s.alerts.length > 0 })
      looks.push(...on)
      told = on.find((l) => l.s.alerts.length > 0)
    }
    const quiet = looks.filter((l) => l.s.status.quietForSpeed)
    if (quiet.length) throw new Error(`with the switch off the status said quiet for speed at ${quiet.length} looks`)
    if (!told) throw new Error('with the switch off the drive past the well and the stop beside it told nothing')
    const n = await until('the alert on the shade', () => alertsForWell()[0], { timeoutMs: 30_000 })
    note(`(c) switch off: told at the look ${told.row.t} s in (${told.row.part}, the car sent to ${told.row.m} m from the well; decision "${told.s.lastDecision}"): "${n.title}: ${n.text}"; never quiet for speed`)
    note('(c) PASSED: with "Quiet when I am driving" off the place is told on the drive, as the released app told it')
  }, note)

  // ---- (d) driving-lights on an injected clock, no stated speed on the drive ----
  await part('d', async () => {
    await freshApp({ parkAt: at(START_M) })
    await goHome()
    const wall0 = deviceNowMs() + 5000
    const elapsed0 = Math.round(Number(sh('cat /proc/uptime').split(' ')[0]) * 1000) + 5000
    const seq = []
    for (let m = START_M; m <= -50; m += DRIVE_MPS * 5) seq.push({ m, speed: undefined, leg: 'drive' })
    for (let i = 0; i < 36; i++) seq.push({ m: -50, speed: 0, leg: 'stop' })
    for (let m = -50 + DRIVE_MPS * 5; m <= 600; m += DRIVE_MPS * 5) seq.push({ m, speed: undefined, leg: 'on' })
    const rows = []
    for (let i = 0; i < seq.length; i++) {
      const wall = wall0 + i * 5000
      const [lat, lon] = at(seq[i].m)
      injectFix(lat, lon, { acc: 10, speed: seq[i].speed, wall, elapsed: elapsed0 + i * 5000 })
      const s = await until(`the injected fix ${i} to be decided`, async () => {
        const st = await dumpState()
        return st.status.lastFixAtMs === wall ? st : null
      }, { timeoutMs: 20_000, everyMs: 250 })
      rows.push({ i, s: i * 5, leg: seq[i].leg, m: Math.round(seq[i].m), decision: s.lastDecision, quiet: s.status.quietForSpeed, alerts: s.alerts.length, driving: s.latch?.driving ?? null })
    }
    log.push(...rows.map((r) => ({ part: 'd injected', ...r })))
    const firstQuiet = rows.find((r) => r.quiet)
    const firstDriving = rows.find((r) => r.driving === true)
    const loudAfter = rows.filter((r) => firstQuiet && r.i > firstQuiet.i && !r.quiet)
    note(`(d) injected clock, ${rows.length} fixes 5 s apart through the debug hook, no stated speed on the drive: quiet for speed from the fix at ${firstQuiet?.s ?? '-'} s, driving (the latch) from the fix at ${firstDriving?.s ?? '-'} s; decisions at the stop ${[...new Set(rows.filter((r) => r.leg === 'stop').map((r) => r.decision))].join(', ')}; alerts ${rows[rows.length - 1].alerts}`)
    if (!firstQuiet) throw new Error('the injected drive was never quiet for speed')
    if (loudAfter.length) throw new Error(`not quiet at the injected fix ${loudAfter[0].i} (${loudAfter[0].leg}, ${loudAfter[0].m} m)`)
    if (rows[rows.length - 1].alerts || alertsForWell().length) throw new Error('the well was told')
    if (!rows.filter((r) => r.leg === 'stop').every((r) => r.decision === 'speed')) throw new Error('a fix stating 0 at the stop was not decided "speed"')
    note('(d) PASSED: the speedless drive is quiet (the gate on the worked-out speed, then the latch), quiet through 3 minutes of fixes stating 0, no alert')
  }, note)

  // ---- (i) a gap, then a first fix with no stated speed further on: still quiet ----
  await part('i', async () => {
    await freshApp({ parkAt: at(START_M) })
    await goHome()
    await travel('i drive', START_M, -50, DRIVE_MPS)
    await settleAt('i arrive', -50)
    const arrived = await look('i arrived', -50)
    if (arrived.latch?.driving !== true) throw new Error('the drive did not begin driving (the latch, by the debug state)')
    const e0 = arrived.s.latch.last.elapsedMs
    const w0 = deviceNowMs()
    const rows = []
    // On the injected clock: 150 s with no fix, then the car 90 m on, at 40 m north of the well (inside its 100 m), with no
    // stated speed; then on north at 13 m/s, stated, 5 s apart.
    const seq = [{ m: 40, speed: undefined, dt: 150_000, leg: 'after the gap' }]
    for (let m = 40 + DRIVE_MPS * 5; m <= 600; m += DRIVE_MPS * 5) seq.push({ m, speed: DRIVE_MPS, dt: 5000, leg: 'on' })
    let off = 0
    for (const step of seq) {
      off += step.dt
      const wall = w0 + off
      const [lat, lon] = at(step.m)
      injectFix(lat, lon, { acc: 10, speed: step.speed, wall, elapsed: e0 + off })
      const s = await until(`the injected fix at ${step.m} m to be decided`, async () => {
        const st = await dumpState()
        return st.status.lastFixAtMs === wall ? st : null
      }, { timeoutMs: 20_000, everyMs: 250 })
      const latch = latchOf(s)
      rows.push({ part: 'i injected', leg: step.leg, s: Math.round(off / 1000), m: Math.round(step.m), decision: s.lastDecision, quiet: s.status.quietForSpeed, alerts: s.alerts.length, driving: latch?.driving, speedSmooth: latch?.speedSmooth, walkFrom: latch?.walkFrom })
    }
    log.push(...rows)
    const gap = rows[0]
    note(`(i) after the drive (the latch on), on the injected clock: no fix for 150 s, then a fix with no stated speed 90 m on, 40 m north of the well: decided "${gap.decision}", quiet ${gap.quiet}, driving ${gap.driving}, the smoothed speed ${gap.speedSmooth}, the walk could begin at ${JSON.stringify(gap.walkFrom)}; then ${rows.length - 1} fixes at 13 m/s: decisions ${[...new Set(rows.slice(1).map((r) => r.decision))].join(', ')}`)
    const loud = rows.filter((r) => !r.quiet)
    if (loud.length) throw new Error(`not quiet at the injected fix ${loud[0].leg} at ${loud[0].m} m (decision ${loud[0].decision})`)
    if (rows[rows.length - 1].alerts || alertsForWell().length) throw new Error('the well was told')
    note('(i) PASSED: a first fix with no stated speed after a gap of 150 s, 90 m on and inside the radius, leaves the quiet on; no alert')
  }, note)

  // ---- (e) the console without a velocity: recorded ----
  await part('e', async () => {
    await freshApp({ parkAt: at(START_M) })
    await goHome()
    const looks = await travel('e drive, no velocity', START_M, -700, DRIVE_MPS, { speeds: true, stated: false })
    const fresh = looks.filter((l) => l.row.newFix)
    const quiet = looks.filter((l) => l.s.status.quietForSpeed)
    note(`(e) the console with no velocity, 800 m at 13 m/s: ${fresh.length} fixes decided, the providers stating ${JSON.stringify(fresh.map((l) => l.row.speeds))}; quiet for speed at ${quiet.length} of ${looks.length} looks (recorded, not judged)`)
  }, note)

  // ---- (g) a slow town after a fast road ----
  await part('g', async () => {
    await freshApp({ parkAt: at(-1500) })
    await goHome()
    const fast = await travel('g fast road', -1500, -530, DRIVE_MPS)
    if (!fast.some((l) => l.s.status.quietForSpeed)) throw new Error('the fast road never made the status quiet for speed')
    const fastEnd = Date.now()
    const looks = []
    const stops = []
    // Three rounds of two minutes: 60 s of streets at 8 m/s (in to the stop, or out and back), then 60 s stopped 50 m south of the well.
    for (let round = 0; round < 3; round++) {
      if (round === 0) looks.push(...(await travel('g streets in', -530, -50, TOWN_MPS)))
      else {
        looks.push(...(await travel(`g streets out ${round}`, -50, 190, TOWN_MPS)))
        looks.push(...(await travel(`g streets back ${round}`, 190, -50, TOWN_MPS)))
      }
      const stop = await hold(`g stop ${round + 1}`, -50, 60)
      looks.push(...stop.looks)
      const endLook = stop.looks[stop.looks.length - 1]
      stops.push({ round: round + 1, endsS: Math.round((Date.now() - fastEnd) / 1000), quiet: stop.looks.every((l) => l.s.status.quietForSpeed), fixes: stop.looks.filter((l) => l.row.newFix).length, fastAgoS: endLook.latch?.fastAgoS ?? null })
    }
    const loud = looks.filter((l) => !l.s.status.quietForSpeed)
    const stored = (await dumpState()).alerts.length
    note(`(g) 13 m/s to 530 m south of the well, then streets at 8 m/s with a stop of 60 s 50 m south of it every two minutes: ${stops.map((s) => `stop ${s.round} ending ${s.endsS} s after the fast road, ${s.quiet ? 'quiet' : 'NOT quiet'} throughout, ${s.fixes} fixes, the last travel above 13 mph ${s.fastAgoS} s before`).join('; ')}; decisions ${[...new Set(looks.map((l) => l.s.lastDecision))].join(', ')}`)
    if (loud.length) throw new Error(`the status was not quiet for speed at ${loud.length} looks in the town: first at ${loud[0].row.t} s (${loud[0].row.part}, ${loud[0].row.m} m from the well), decision ${loud[0].s.lastDecision}`)
    if (stored || alertsForWell().length) throw new Error(`${stored} alerts stored, ${alertsForWell().length} on the shade: the well was told in the town`)
    if (stops[stops.length - 1].endsS < HOLD_S) throw new Error(`the last stop ended ${stops[stops.length - 1].endsS} s after the fast road, inside the five minutes: it proves nothing about them`)
    note('(g) PASSED: quiet at every stop and throughout the town, past five minutes after the fast road')
  }, note)

  // ---- (h) the silence alarm ends the quiet on a still phone ----
  await part('h', async () => {
    await freshApp({ parkAt: at(START_M) })
    await goHome()
    await travel('h drive', START_M, -50, DRIVE_MPS)
    await settleAt('h arrive', -50)
    if ((await look('h arrived', -50)).latch?.driving !== true) throw new Error('the drive did not begin driving (the latch, by the debug state)')
    const since = deviceNowMs()
    setPlanLog(true)
    silenceGps()
    try {
      const first = await look('h still', -50)
      const fixAt = first.s.status.lastFixAtMs
      const startFastAgo = first.latch?.fastAgoS ?? 0
      let end = null
      const waitS = HOLD_S - startFastAgo + 16 * 60
      const started = Date.now()
      while (Date.now() - started < waitS * 1000) {
        const l = await look('h still', -50)
        if (!l.s.status.quietForSpeed) {
          end = l
          break
        }
        await sleep(5000)
      }
      const plans = planLog(since)
      const fixes = log.filter((r) => r.part === 'h still' && r.newFix).length - 1
      note(`(h) the phone still 50 m from the well, the test provider in place of GPS with no position; the plan changed ${plans.length} times while it waited (${plans.map((p) => `${Math.round((p.at - since) / 1000)} s L${p.level} ${p.priority}`).join(', ')}); new fixes ${Math.max(0, fixes)}`)
      if (!end) throw new Error(`still quiet for speed ${Math.round((Date.now() - started) / 1000) + startFastAgo} s after the last fast travel, with no fix`)
      const sameFix = end.s.status.lastFixAtMs === fixAt
      note(`(h) the quiet ended ${end.latch?.fastAgoS ?? '?'} s after the last fast travel (the debug state's clock), ${sameFix ? 'with no new fix: at a silence alarm' : 'at a new fix, not at a silence alarm'}; driving ${end.latch?.driving}`)
      if (!sameFix) throw new Error('the quiet ended at a fix, so this run does not show the silence alarm ending it')
      if ((end.latch?.fastAgoS ?? 0) < HOLD_S) throw new Error(`the quiet ended ${end.latch?.fastAgoS} s after the last fast travel, before the five minutes`)
      note('(h) PASSED: on a still phone with no position the quiet ended at a silence alarm after the five minutes')
    } finally {
      restoreGps()
      setPlanLog(false)
    }
  }, note)

  const file = join(SHOTS, 'drive-then-walk.log')
  mkdirSync(SHOTS, { recursive: true })
  writeFileSync(file, log.map((r) => JSON.stringify(r)).join('\n') + '\n')
  note(`the walk's log (metres from the well, decisions, quiet, alerts, the latch): ${file}`)
  collapseShade()
  if (failures.length) throw new Error(failures.join('; '))
}, { apk: FIXTURE_APK, onFail: diagnose })
