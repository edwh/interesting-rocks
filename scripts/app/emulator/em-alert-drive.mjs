#!/usr/bin/env node
// EM-ALERT-16, the walk drive-then-walk (trips.md 6.3 and 13 step 3; alerts.md 12.4): "Quiet when I am driving" through the
// real Android service, fed by the real position source. The traces driving-lights and driving-park-walk, played on the
// emulator past a lone holy well (Our Lady's Well, fixture data, radius 100 m), along its meridian.
//
// How a position gets in (found on 11 December 2026, see alerts.md 12.4 E-29): a position sent through the emulator's console
// reaches the plugin through Play services' fused provider, which states the speed the console fix states. The console's
// `geo fix` states 0 unless a velocity is given (its fifth argument, in knots), and a fix that states a walking pace never
// counts towards driving, so every fix of this walk states its speed. The debug hook INJECT_FIX states exactly the speed it
// is given, and none when it is given none.
//
//   (a) driving-lights, real clock, real source: 13 m/s from 1500 m south of the well to 50 m south of it; 3 minutes
//       stopped there with a fix stating 0 every 5 s (put in through the debug hook on the real clock, since a still
//       phone's provider sends none); on north to 600 m past it, back south to 50 m north of it; 3 minutes stopped with no
//       fix at all; pulling away at 2 m/s for 30 s through the radius, then 13 m/s on. No alert; quiet throughout.
//   (b) driving-park-walk, real clock, real source: 13 m/s to 50 m south of the well, sat 20 s, then a walk at 1.3 m/s north
//       past it. No alert until about 80 m are walked, then the alert; quietForSpeed true, then false. The alerts screen is
//       read and photographed in light and dark mode while quiet and after.
//   (c) the same drive with "Quiet when I am driving" off (includeVehicles true): the well is told, as the released app
//       told it with "Buzz when I am travelling fast" on; never quiet.
//   (d) driving-lights on an injected clock, through the debug hook, with no stated speed on the drive: latched at the
//       second look (about 40 s in), quiet through 3 minutes of fixes stating 0, no alert.
//   (e) the console without a velocity: the fixes reach the plugin stating 0, and a drive at 13 m/s is never quiet (why
//       the parts above state their speed). Recorded, not judged.
//   (f) driving-park-walk as a person walks: the same drive and stop, then 160 m at a mean of 1.3 m/s with a wobble (the
//       pace stated each second between about 0.4 and 2.2 m/s, the path up to 3 m either side). Judged in the design's terms
//       only: quiet until about 80 m are walked (70 to 110 m, as in (b)), then told once, quiet true then false.
//
// Every expectation is the design's (trips.md 6.2 in words): quiet at a stop of three minutes after a drive, told once about
// 80 m are walked, the line on the screen while quiet. None depends on how a version of the rule counts its steps.
//
// About 30 minutes (on 11 December 2026: 1407 s for (a) to (e), about 5 minutes for (f)): run only with --long or --only EM-ALERT-16. IR_PARTS=a,b runs some parts (for finding out why one failed).
// Screenshots and the walk's log go to build/quiet-driving/emulator/ (not committed). No position is written anywhere:
// only metres from the well.
//
//   node scripts/app/emulator/em-alert-drive.mjs        prints PASSED or FAILED
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT, adb, appPid, deviceNowMs, scenario, screenshot, settledScreenshot, sh, sleep, until } from './lib/emu.mjs'
import { FIXTURE_APK, PLACES, QUIET_OFF, alertNotifications, collapseShade, debugLink, diagnose, dumpState, freshApp, goHome, injectFix, metresEast, metresNorth } from './lib/alerts.mjs'
import { attach, texts, unforward } from './lib/webview.mjs'

const W = PLACES.ourLady
const SHOTS = join(ROOT, 'build', 'quiet-driving', 'emulator')
const KNOTS_PER_MPS = 1.943844
const DRIVE_MPS = 13
const WALK_MPS = 1.3
const START_M = -1500
/**
 * "Told once about 80 m are walked", as metres from the stop at the look that first sees the alert: positions come about
 * every 5 s on foot (6 to 7 m apart) and the look is up to 2 s after the fix, ahead of it by what was walked since; a smooth
 * walk was told at 86 and 87 m.
 */
const ABOUT_80 = [70, 110]
const PARTS = (process.env.IR_PARTS ?? 'a,b,c,d,e,f').split(',')

/** Metres north of the well (south when negative) as a position on its meridian. */
const at = (m) => [metresNorth(W.lat, m), W.lon]

/** The walk's own log: one line per look at the plugin. Metres from the well only. */
const log = []
const t0 = Date.now()
const secs = () => Math.round((Date.now() - t0) / 1000)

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
  // Where the fused provider put its last position, in metres north and east of the well (the walk's own made-up positions).
  const fusedAt = [...text.matchAll(/Location\[fused (-?[0-9.]+),(-?[0-9.]+)/g)].pop()
  const where = fusedAt ? { n: Math.round((Number(fusedAt[1]) - W.lat) * 111_320 * 10) / 10, e: Math.round((Number(fusedAt[2]) - W.lon) * 111_320 * Math.cos((W.lat * Math.PI) / 180) * 10) / 10 } : null
  return { gps: last('gps'), fused: last('fused'), fusedAt: where }
}

/** A look at the plugin: its decision on the last fix, the status's quietForSpeed and the alerts stored. */
let lastFixSeen = null
async function look(part, m, { speeds = false } = {}) {
  const s = await dumpState()
  const fresh = s.status.lastFixAtMs !== lastFixSeen
  lastFixSeen = s.status.lastFixAtMs
  const row = { t: secs(), part, m: Math.round(m), newFix: fresh, decision: s.lastDecision, quiet: s.status.quietForSpeed, alerts: s.alerts.length, plan: s.plan ? `L${s.plan.level}` : null }
  if (speeds && fresh) Object.assign(row, { speeds: providerSpeeds() })
  log.push(row)
  if (process.env.IR_WALK_TRACE === '1') console.log(`  ${JSON.stringify(row)}`)
  return { s, row }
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
 * A walk as a person walks, with a little wobble: north from `fromM` to `toM` at a mean of `meanMps`, the pace changing every
 * second (1.3 + 0.9 sin, so between about 0.4 and 2.2 m/s, now and then above the 2 m/s the second version of the rule took
 * for its limit of a walking step) and the path wandering up to 3 m either side of the meridian. Each console position states
 * the pace of that second. Looks every 2 s.
 */
async function wobbleWalk(part, fromM, toM, meanMps, { speeds = false } = {}) {
  const looks = []
  let m = fromM
  let lastLook = 0
  const start = Date.now()
  for (let i = 0; m < toM; i++) {
    const pace = Math.max(0.2, meanMps + 0.9 * Math.sin(i * 1.7))
    m = Math.min(toM, m + pace)
    consoleFix(m, pace, 3 * Math.sin(i * 0.9))
    if (Date.now() - lastLook >= 2000 || m >= toM) {
      lastLook = Date.now()
      looks.push(await look(part, m, { speeds }))
    }
    const wait = start + (i + 1) * 1000 - Date.now()
    if (wait > 0) await sleep(wait)
  }
  return looks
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

await scenario('EM-ALERT-16', 'drive-then-walk: after a drive the service stays quiet at the lights and in a queue, tells the place once about 80 m are walked, and tells it at once with "Quiet when I am driving" off [REQ-21, REQ-12]', async (note) => {
  // ---- (a) driving-lights through the real source, real clock ----
  await part('a', async () => {
    await freshApp({ parkAt: at(START_M) })
    if ((await includeVehicles()) !== false) throw new Error('"Quiet when I am driving" is not on in a fresh install')
    await goHome()
    const drive = await travel('a drive', START_M, -50, DRIVE_MPS)
    const firstQuiet = drive.find((l) => l.s.status.quietForSpeed)
    if (!firstQuiet) throw new Error('the drive of 1450 m at 13 m/s never made the status quiet for speed')
    const settled = await settleAt('a arrive', -50)
    const stopA = await hold('a stop, fixes stating 0', -50, 180, { inject: true })
    const on = await travel('a on north', -50, 600, DRIVE_MPS)
    const back = await travel('a back south', 600, 50, DRIVE_MPS)
    const settledB = await settleAt('a arrive again', 50)
    const stopB = await hold('a stop, no fix', 50, 180)
    const pull = await travel('a pulling away at 2 m/s', 50, -10, 2.0)
    const onSouth = await travel('a on south', -10, -800, DRIVE_MPS)
    const after = [...drive.slice(drive.indexOf(firstQuiet)), ...stopA.looks, ...on, ...back, ...stopB.looks, ...pull, ...onSouth]
    const loud = after.filter((l) => !l.s.status.quietForSpeed)
    const stopFixes = stopA.looks.filter((l) => l.row.newFix).length
    const stopBFixes = stopB.looks.filter((l) => l.row.newFix).length
    note(`(a) real clock, the console stating 13 m/s: quiet for speed ${firstQuiet.row.t - drive[0].row.t} s into the drive, ${Math.round(firstQuiet.row.m - START_M)} m from its start; a fix at the stop ${settled} s after arriving`)
    note(`(a) stop 50 m south of the well, 3 minutes, ${stopA.injected} fixes stating 0 put in every 5 s on the real clock (new fix seen at ${stopFixes} of ${stopA.looks.length} looks); decisions there: ${[...new Set(stopA.looks.map((l) => l.s.lastDecision))].join(', ')}`)
    note(`(a) on through the radius at 13 m/s, back to 50 m north (a fix ${settledB} s after arriving), 3 minutes with no fix (new fix seen at ${stopBFixes} looks), 60 m at 2 m/s through the radius, on at 13 m/s: decisions ${[...new Set([...on, ...back, ...stopB.looks, ...pull, ...onSouth].map((l) => l.s.lastDecision))].join(', ')}`)
    const stored = (await dumpState()).alerts.length
    if (loud.length) throw new Error(`the status was not quiet for speed at ${loud.length} looks after the drive began: first at ${loud[0].row.t} s, ${loud[0].row.m} m from the well (${loud[0].row.part}), decision ${loud[0].s.lastDecision}`)
    if (stored || alertsForWell().length) throw new Error(`${stored} alerts stored, ${alertsForWell().length} on the shade: the well was told while driving`)
    if (!stopA.looks.some((l) => l.s.lastDecision === 'speed' && l.row.newFix)) throw new Error('no fix stating 0 at the stop was decided "speed"')
    note('(a) PASSED: no alert, quiet for speed from the drive to the end, through both stops and the pulling away')
  }, note)

  // ---- (b) driving-park-walk through the real source, real clock, and the alerts screen ----
  await part('b', async () => {
    await freshApp({ parkAt: at(START_M) })
    await goHome()
    const drive = await travel('b drive', START_M, -50, DRIVE_MPS, { speeds: true })
    if (!drive.some((l) => l.s.status.quietForSpeed)) throw new Error('the drive never made the status quiet for speed')
    const settled = await settleAt('b arrive', -50)
    await hold('b sat in the car', -50, 20)
    const quietScreen = await alertsScreen('b-quiet')
    note(`(b) after the drive (a fix ${settled} s after arriving), the alerts screen says: ${JSON.stringify(quietScreen.line)}; ${quietScreen.shots.join(', ')}`)
    await goHome()
    const beforeWalk = await dumpState()
    if (!beforeWalk.status.quietForSpeed) throw new Error('not quiet for speed when the walk began')
    if (beforeWalk.alerts.length) throw new Error('an alert before the walk')
    const walkLooks = await travel('b walk at 1.3 m/s', -50, 110, WALK_MPS, { speeds: true })
    const told = walkLooks.find((l) => l.s.alerts.length > 0)
    if (!told) throw new Error(`no alert on a walk of 160 m past the well after the drive; the status said quiet ${walkLooks.filter((l) => l.s.status.quietForSpeed).length} of ${walkLooks.length} looks`)
    const walkedAtAlert = told.row.m + 50
    const beforeTold = walkLooks.slice(0, walkLooks.indexOf(told))
    const lastQuiet = [...beforeTold].reverse().find((l) => l.s.status.quietForSpeed)
    const walked = walkLooks.filter((l) => l.row.newFix && l.row.speeds).map((l) => l.row.speeds.fused)
    note(`(b) walk at 1.3 m/s stated (the fused provider stated ${[...new Set(walked)].slice(0, 12).join(', ')} m/s on the positions it delivered): quiet for speed at ${beforeTold.filter((l) => l.s.status.quietForSpeed).length} of ${beforeTold.length} looks before the alert, the last ${lastQuiet ? lastQuiet.row.m + 50 : '-'} m into the walk`)
    note(`(b) the alert came ${walkedAtAlert} m into the walk (seen at the look ${told.row.t} s in; the engine decided "${told.s.lastDecision}"), ${told.row.m} m from the well; quiet for speed then: ${told.s.status.quietForSpeed}`)
    if (beforeTold.some((l) => !l.s.status.quietForSpeed)) throw new Error(`the status was not quiet for speed ${beforeTold.find((l) => !l.s.status.quietForSpeed).row.m + 50} m into the walk, before the alert`)
    if (walkedAtAlert < ABOUT_80[0]) throw new Error(`the alert came only ${walkedAtAlert} m into the walk, before about 80 m were walked`)
    if (walkedAtAlert > ABOUT_80[1]) throw new Error(`the alert came ${walkedAtAlert} m into the walk, long after about 80 m`)
    if (told.s.status.quietForSpeed) throw new Error('the status still said quiet for speed with the alert')
    const n = await until('the alert on the shade', () => alertsForWell()[0], { timeoutMs: 30_000 })
    note(`(b) the notification: "${n.title}: ${n.text}" on ${n.channel}`)
    const loudScreen = await alertsScreen('b-after')
    note(`(b) after the walk the alerts screen's driving line: ${JSON.stringify(loudScreen.line)}; ${loudScreen.shots.join(', ')}`)
    await goHome()
    const words = 'Quiet while you seem to be driving. Alerts start again once you have walked a little way.'
    if (quietScreen.line !== words) throw new Error(`while quiet the alerts screen said ${JSON.stringify(quietScreen.line)}`)
    if (loudScreen.line !== null) throw new Error(`after the walk the alerts screen still says ${JSON.stringify(loudScreen.line)}`)
    note('(b) PASSED: no alert until about 80 m were walked, then the alert; quiet for speed true, then false; the line shown while quiet and gone after')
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
      rows.push({ i, s: i * 5, leg: seq[i].leg, m: Math.round(seq[i].m), decision: s.lastDecision, quiet: s.status.quietForSpeed, alerts: s.alerts.length })
    }
    log.push(...rows.map((r) => ({ part: 'd injected', ...r })))
    const firstQuiet = rows.find((r) => r.quiet)
    const loudAfter = rows.filter((r) => firstQuiet && r.i > firstQuiet.i && !r.quiet)
    note(`(d) injected clock, ${rows.length} fixes 5 s apart through the debug hook, no stated speed on the drive: quiet for speed from the fix at ${firstQuiet?.s ?? '-'} s; decisions at the stop ${[...new Set(rows.filter((r) => r.leg === 'stop').map((r) => r.decision))].join(', ')}; alerts ${rows[rows.length - 1].alerts}`)
    if (!firstQuiet) throw new Error('the injected drive was never quiet for speed')
    if (loudAfter.length) throw new Error(`not quiet at the injected fix ${loudAfter[0].i} (${loudAfter[0].leg}, ${loudAfter[0].m} m)`)
    if (rows[rows.length - 1].alerts || alertsForWell().length) throw new Error('the well was told')
    if (!rows.filter((r) => r.leg === 'stop').every((r) => r.decision === 'speed')) throw new Error('a fix stating 0 at the stop was not decided "speed"')
    note('(d) PASSED: the speedless drive is quiet (the gate on the worked-out speed, then the latch), quiet through 3 minutes of fixes stating 0, no alert')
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

  // ---- (f) driving-park-walk with a wobble in the walk, judged in the design's terms only ----
  await part('f', async () => {
    await freshApp({ parkAt: at(START_M) })
    await goHome()
    const drive = await travel('f drive', START_M, -50, DRIVE_MPS)
    if (!drive.some((l) => l.s.status.quietForSpeed)) throw new Error('the drive never made the status quiet for speed')
    const settled = await settleAt('f arrive', -50)
    await hold('f sat in the car', -50, 20)
    const walkLooks = await wobbleWalk('f walk with wobble', -50, 110, WALK_MPS, { speeds: true })
    const told = walkLooks.find((l) => l.s.alerts.length > 0)
    const fused = walkLooks.filter((l) => l.row.newFix && l.row.speeds).map((l) => l.row.speeds.fused)
    note(`(f) after the drive (a fix ${settled} s after arriving) a walk of 160 m at a mean of 1.3 m/s with a wobble (stated 0.4 to 2.2 m/s, 3 m either side): the plugin was handed ${fused.length} fixes stating ${fused.join(', ')} m/s; quiet for speed at ${walkLooks.filter((l) => l.s.status.quietForSpeed).length} of ${walkLooks.length} looks`)
    if (!told) throw new Error(`no alert on a walk of 160 m past the well with a little wobble after the drive (quiet at the end: ${walkLooks[walkLooks.length - 1].s.status.quietForSpeed})`)
    const walkedAtAlert = told.row.m + 50
    const beforeTold = walkLooks.slice(0, walkLooks.indexOf(told))
    note(`(f) the alert came ${walkedAtAlert} m into the walk (the engine decided "${told.s.lastDecision}"); quiet for speed at ${beforeTold.filter((l) => l.s.status.quietForSpeed).length} of ${beforeTold.length} looks before it, then ${told.s.status.quietForSpeed}`)
    if (beforeTold.some((l) => !l.s.status.quietForSpeed)) throw new Error(`the status was not quiet for speed ${beforeTold.find((l) => !l.s.status.quietForSpeed).row.m + 50} m into the walk, before the alert`)
    if (walkedAtAlert < ABOUT_80[0]) throw new Error(`the alert came only ${walkedAtAlert} m into the walk, before about 80 m were walked`)
    if (walkedAtAlert > ABOUT_80[1]) throw new Error(`the alert came ${walkedAtAlert} m into the walk, long after about 80 m`)
    if (told.s.status.quietForSpeed) throw new Error('the status still said quiet for speed with the alert')
    await until('the alert on the shade', () => alertsForWell()[0], { timeoutMs: 30_000 })
    const stored = (await dumpState()).alerts.length
    if (stored !== 1 || alertsForWell().length !== 1) throw new Error(`told ${stored} times (${alertsForWell().length} on the shade), not once`)
    note('(f) PASSED: with a wobble in the walk, quiet until about 80 m were walked, then told once')
  }, note)

  const file = join(SHOTS, 'drive-then-walk.log')
  mkdirSync(SHOTS, { recursive: true })
  writeFileSync(file, log.map((r) => JSON.stringify(r)).join('\n') + '\n')
  note(`the walk's log (metres from the well, decisions, quiet, alerts): ${file}`)
  collapseShade()
  if (failures.length) throw new Error(failures.join('; '))
}, { apk: FIXTURE_APK, onFail: diagnose })

