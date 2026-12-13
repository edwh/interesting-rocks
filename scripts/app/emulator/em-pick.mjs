#!/usr/bin/env node
// EM-PICK-01 (review 7, "Choose on the map"): pick mode asks the person to move the map so the cross is on the spot, and
// the map must then move under a real finger. Two ways in, each with a real swipe on the screen:
//   a  a place's card, Log a visit, "I found it", the corrected position's "Choose on the map": the visit log and the card
//      are hidden (still open) while the cross shows;
//   b  Menu, Add a place, the cross (the first pick, before the form exists), "Use this position"; then on the form
//      "Change" where it is: the form is hidden (still open) while the cross shows again;
//   c  standing at the place, the card, Which way?, its Log a visit, "Choose on the map": Which way? is hidden too.
// Each way in passes when, after the swipe, the map has moved (Leaflet's map pane is drawn somewhere else, and in a) the
// bar's distance from where the map has the place changed), the cross stayed in the middle of the screen, nothing on the
// page is inert, and the point under the swipe was the map. Screenshots before and after each swipe go to
// build/emulator/pick/ (IR_PICK_OUT moves them). It also notes where focus went when the layer came back.
//
// The app is the fixture build (make apk-fixture), signed in as the store reviewer at the test server (lib/testserver.mjs),
// which runs with places on. run-all.mjs starts that server and names its folder in IR_TEST_SERVER_STATE; run alone, this
// script starts its own on port 7456. The page is read through the debug WebView's DevTools socket (lib/webview.mjs); every
// tap and the swipes are real touches.
//
//   node scripts/app/emulator/em-pick.mjs        prints PASSED or FAILED
import { join } from 'node:path'
import { OUT, adb, appPid, awake, closeLayers, forceStop, launch, record, scenario, sendLink, settledScreenshot, sleep, until, waitBeacon, waitReady } from './lib/emu.mjs'
import { FIXTURE_APK, PLACES, REVIEW_EMAIL, debugLink, diagnose, freshApp, geoFix, metresNorth, signInAsReviewer, stateBeacon } from './lib/alerts.mjs'
import { TEST_SERVER_PORT, startTestServer } from './lib/testserver.mjs'
import { attach, tapTestId, texts, unforward } from './lib/webview.mjs'

const PLACE = PLACES.axbridge
const SHOTS = process.env.IR_PICK_OUT ?? join(OUT, 'pick')

let own = null
if (!process.env.IR_TEST_SERVER_STATE) {
  own = await startTestServer({ port: TEST_SERVER_PORT, reviewEmail: REVIEW_EMAIL })
  console.log(`  started the test server with places on at ${own.url} (log ${own.log})`)
}

// ---- reading the page -------------------------------------------------------------------------------------------------

const visible = (page, testid) =>
  page.eval(`(() => { const e = document.querySelector('[data-testid="${testid}"]'); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).display !== 'none' })()`)

/** What the map looks like to a finger and a reader now: where its pane is drawn, the cross, what is inert, what is under `at`. */
const mapState = (page, at) =>
  page.eval(`(() => {
    const pane = document.querySelector('.leaflet-map-pane')
    const c = document.querySelector('[data-testid="pick-cross"]')?.getBoundingClientRect()
    const x = ${at[0]} / devicePixelRatio, y = ${at[1]} / devicePixelRatio
    const hit = document.elementFromPoint(x, y)
    return {
      pane: pane ? pane.style.transform : null,
      cross: c ? [Math.round(c.left + c.width / 2), Math.round(c.top + c.height / 2)] : null,
      inert: [...document.querySelectorAll('[inert]')].map((e) => e.getAttribute('data-testid') ?? e.tagName.toLowerCase()),
      underFinger: hit ? (hit.closest('[data-testid]')?.getAttribute('data-testid') ?? hit.className ?? hit.tagName) : null,
      onMap: !!hit?.closest('[data-testid="map"]'),
      focus: document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName.toLowerCase() ?? null,
    }
  })()`)

const focused = (page) => page.eval(`document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName.toLowerCase() ?? null`)

/** The screen's size in device pixels. */
function screenSize() {
  const m = /(\d+)x(\d+)/.exec(adb(['shell', 'wm', 'size']))
  return m ? [Number(m[1]), Number(m[2])] : [1080, 2400]
}

/**
 * Pick mode is open: screenshot, a real swipe across the upper half of the map (clear of the search bar and of the pick bar),
 * screenshot again. Returns what was seen and whether it passed.
 */
async function swipeInPick(page, name, note) {
  awake()
  const [w, h] = screenSize()
  const from = [Math.round(w * 0.7), Math.round(h * 0.36)]
  const to = [Math.round(w * 0.3), Math.round(h * 0.44)]
  await sleep(800)
  const beforeShot = await settledScreenshot(join(SHOTS, `${name}-before.png`))
  const before = await mapState(page, from)
  const movedBefore = (await texts(page, 'pick-moved'))[0] ?? null
  adb(['shell', 'input', 'touchscreen', 'swipe', String(from[0]), String(from[1]), String(to[0]), String(to[1]), '700'])
  await sleep(1500)
  const afterShot = await settledScreenshot(join(SHOTS, `${name}-after-swipe.png`))
  const after = await mapState(page, from)
  const movedAfter = (await texts(page, 'pick-moved'))[0] ?? null
  const paneMoved = before.pane !== after.pane
  const barMoved = movedBefore === null || movedBefore !== movedAfter
  const crossStill = before.cross !== null && after.cross !== null && before.cross.join() === after.cross.join()
  const ok = paneMoved && barMoved && crossStill && before.inert.length === 0 && before.onMap
  note(
    `${ok ? 'PASS' : 'FAIL'} ${name}: swipe ${from} to ${to}; the map ${paneMoved ? 'MOVED' : 'DID NOT MOVE'} (pane "${before.pane}" then "${after.pane}")` +
      `${movedBefore === null ? '' : `; the bar said "${movedBefore}" then "${movedAfter}"`}; the cross at ${before.cross} then ${after.cross}; ` +
      `inert: [${before.inert.join(', ')}]; under the finger: ${before.underFinger} (${before.onMap ? 'the map' : 'NOT the map'}); focus on ${before.focus}; ` +
      `screenshots ${beforeShot}, ${afterShot}`,
  )
  return { ok, before, after, movedBefore, movedAfter, beforeShot, afterShot }
}

// ---- the scenario -----------------------------------------------------------------------------------------------------

await scenario('EM-PICK-01', 'pick mode opened from Log a visit (from the card and from Which way?) and from Add a place\'s form: a real swipe moves the map under the cross; nothing is inert or covering the map meanwhile [REQ-08][REQ-23]', async (note) => {
  const failed = []
  const seen = {}
  let page = null
  try {
    await freshApp({ explore: false, settings: null, high: false })
    await signInAsReviewer()
    page = await attach(appPid())

    // a) Log a visit from the card: the corrected position, "Choose on the map".
    sendLink(`interestingrocks://place/${PLACE.id}`)
    await until('the place card', async () => ((await stateBeacon()).layerDepth >= 1 ? true : null), { timeoutMs: 30_000, everyMs: 600 })
    await tapTestId(page, 'card-log')
    await until('Log a visit', () => page.eval(`!!document.querySelector('[data-testid="log-form"]')`), { timeoutMs: 20_000, everyMs: 400 })
    await tapTestId(page, 'log-outcome-found')
    await tapTestId(page, 'log-position-fixed')
    await tapTestId(page, 'log-position-pick')
    await until('the cross', () => visible(page, 'pick-cross'), { timeoutMs: 15_000, everyMs: 300 })
    const logHidden = !(await visible(page, 'layer-log'))
    const cardHidden = !(await visible(page, 'layer-card'))
    note(`a) pick mode from Log a visit: the visit log ${logHidden ? 'hidden' : 'STILL SHOWN'}, the card ${cardHidden ? 'hidden' : 'STILL SHOWN'}; the bar says "${(await texts(page, 'pick-text'))[0]}"`)
    const a = await swipeInPick(page, 'a-log-visit', note)
    seen.logVisit = a
    if (!a.ok) failed.push('a) Log a visit')
    const useA = await page.eval(`!document.querySelector('[data-testid="pick-use"]').disabled`)
    await tapTestId(page, useA ? 'pick-use' : 'pick-cancel')
    await until('the visit log back', () => visible(page, 'layer-log'), { timeoutMs: 15_000, everyMs: 300 })
    await sleep(600)
    const setLine = (await texts(page, 'log-position-set'))[0] ?? '(none)'
    note(`a) then "${useA ? 'Use this position' : 'Cancel (Use was refused: the cross had not moved)'}": the visit log back, its position line "${setLine}", focus on ${await focused(page)}`)

    // b) Add a place: the first pick, the form, then "Change" where it is.
    page.close()
    unforward()
    forceStop()
    const again = launch()
    await waitReady(again.since)
    await closeLayers()
    page = await attach(appPid())
    // The phone stands 40 m north of the place, so the new place's cross starts there, inside the map's box (the emulator's
    // own position is in California, where Use this position is refused).
    const since = debugLink('locate')
    await sleep(2000)
    geoFix(metresNorth(PLACE.lat, 40), PLACE.lon)
    await waitBeacon('fix', { since, timeoutMs: 60_000 })
    await tapTestId(page, 'map-menu')
    await tapTestId(page, 'menu-add_place')
    const first = await until('the agreement or pick mode', async () => ((await visible(page, 'place-agree-yes')) ? 'agree' : (await visible(page, 'pick-cross')) ? 'pick' : null), { timeoutMs: 20_000, everyMs: 300 })
    if (first === 'agree') {
      await tapTestId(page, 'place-agree-yes')
      await until('pick mode for a new place', () => visible(page, 'pick-cross'), { timeoutMs: 20_000, everyMs: 300 })
    }
    const b1 = await swipeInPick(page, 'b1-add-place-first', note)
    seen.addFirst = b1
    if (!b1.ok) failed.push('b1) Add a place, the first pick')
    await tapTestId(page, 'pick-use')
    await until('the form', () => visible(page, 'propose-form'), { timeoutMs: 20_000, everyMs: 300 })
    await tapTestId(page, 'propose-where-change')
    await until('the cross again', () => visible(page, 'pick-cross'), { timeoutMs: 15_000, everyMs: 300 })
    note(`b2) pick mode from the form's "Change": the form ${(await visible(page, 'layer-propose')) ? 'STILL SHOWN' : 'hidden'}`)
    const b2 = await swipeInPick(page, 'b2-add-place-change', note)
    seen.addChange = b2
    if (!b2.ok) failed.push('b2) Add a place, "Change" from the form')
    await tapTestId(page, 'pick-use')
    await until('the form back', () => visible(page, 'propose-form'), { timeoutMs: 15_000, everyMs: 300 })
    await sleep(600)
    note(`b2) then "Use this position": the form back, focus on ${await focused(page)}`)

    // c) Standing at the place: the card, Which way?, Log a visit, "Choose on the map".
    page.close()
    unforward()
    forceStop()
    const third = launch()
    await waitReady(third.since)
    await closeLayers()
    page = await attach(appPid())
    const sinceC = debugLink('locate')
    await sleep(2000)
    geoFix(metresNorth(PLACE.lat, 10), PLACE.lon)
    await waitBeacon('fix', { since: sinceC, timeoutMs: 60_000 })
    sendLink(`interestingrocks://place/${PLACE.id}`)
    await until('the place card', async () => ((await stateBeacon()).layerDepth >= 1 ? true : null), { timeoutMs: 30_000, everyMs: 600 })
    await tapTestId(page, 'card-way')
    // Decision I-70: on arrival "Mark as visited" marks and opens the visit flow; its photos step (photos on) is skipped.
    await until('Which way? saying I have arrived, with Mark as visited', () => visible(page, 'way-visit'), { timeoutMs: 30_000, everyMs: 400 })
    await tapTestId(page, 'way-visit')
    await until('the visit flow', async () => ((await visible(page, 'log-form')) || (await visible(page, 'visit-skip-photos')) ? true : null), { timeoutMs: 20_000, everyMs: 400 })
    if (await visible(page, 'visit-skip-photos')) await tapTestId(page, 'visit-skip-photos')
    await until('Add more info', () => visible(page, 'log-form'), { timeoutMs: 20_000, everyMs: 400 })
    await tapTestId(page, 'log-position-fixed')
    await tapTestId(page, 'log-position-pick')
    await until('the cross', () => visible(page, 'pick-cross'), { timeoutMs: 15_000, everyMs: 300 })
    note(`c) pick mode from Which way?'s Log a visit: Which way? ${(await visible(page, 'layer-way')) ? 'STILL SHOWN over the map' : 'hidden'}, the visit log ${(await visible(page, 'layer-log')) ? 'STILL SHOWN' : 'hidden'}`)
    const c = await swipeInPick(page, 'c-which-way-log', note)
    const wayShown = await visible(page, 'layer-way')
    seen.whichWay = { ...c, ok: c.ok && !wayShown }
    if (!c.ok || wayShown) failed.push('c) Which way?, Log a visit')
    await tapTestId(page, 'pick-cancel')
    await until('the visit log back', () => visible(page, 'layer-log'), { timeoutMs: 15_000, everyMs: 300 })
    await sleep(600)
    note(`c) then "Cancel": the visit log back, focus on ${await focused(page)}`)
  } finally {
    page?.close()
    unforward()
    record('em-pick-01', {
      failed,
      seen: Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, { ok: v.ok, before: v.before, after: v.after, bar: [v.movedBefore, v.movedAfter], shots: [v.beforeShot, v.afterShot] }])),
    })
    forceStop()
  }
  if (failed.length) throw new Error(`the map did not move under the cross in: ${failed.join('; ')}`)
}, { apk: FIXTURE_APK, onFail: diagnose })

if (own) await own.close()
