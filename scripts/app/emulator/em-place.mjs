#!/usr/bin/env node
// EM-PLACE-01 to 03 (new-places.md section 8, build step 9): adding a place, on a real Android system with the FULL place
// database (the debug APK of make apk: about 120,000 places), signed in at the test server with places on.
//   01  Add a place from the Menu: the agreement; pick mode for a new place; "Use my position" with an injected position:
//       one worse than 50 m is refused with the words why, one of 8 m is offered with its accuracy and places it; the places
//       already within 150 m listed from the real data; a layer, a name, a note; Send: the square pin on the map at that
//       spot, the row under "Added by you", the proposal on the test server. The nearby check and the square pin are timed.
//   02  Network off: a second place, put by moving the map under the cross ("Use this position"), is saved and drawn and
//       shown waiting to send; the app killed and started again: still there, still waiting; network on: sent once.
//   03  The app killed in pick mode, and again in the form after the position was chosen: nothing half-made is left (the
//       design keeps no drafts, section 3.1); a proposal saved before survives.
//
// Positions come from Android's test provider in the place of GPS (lib/alerts.mjs silenceGps), which is how an accuracy
// can be chosen; the emulator's console positions are always 5 m. The page is read through the debug WebView's DevTools
// socket and tapped with real touches (lib/webview.mjs), as the photo scenarios do. The test server: as em-photo.mjs.
//
//   node scripts/app/emulator/em-place.mjs        prints PASSED or FAILED for each (IR_ONLY=EM-PLACE-02 for one)
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { APP_ID, OUT, adb, appPid, appState, beacons, deviceNowMs, forceStop, launch, netOff, netOn, record, scenario, sendLink, sh, settledScreenshot, until, waitBeacon, waitReady } from './lib/emu.mjs'
import { REVIEW_EMAIL, debugLink, diagnose, freshApp, gpsTestFix, metresNorth, restoreGps, signInAsReviewer, silenceGps } from './lib/alerts.mjs'
import { uploadsInLog, words } from './lib/photos.mjs'
import { TEST_SERVER_PORT, serverFiles, startTestServer } from './lib/testserver.mjs'
import { attach, count, tapTestId, texts, unforward } from './lib/webview.mjs'

// Axbridge's square: the green man of St John's church, with the war memorial, the church, The Old Angel and the museum
// within 150 m in the real data (checked against the snapshot on 10 December 2026).
const GREEN_MAN = { id: 'geo-5346397', lat: 51.28768, lon: -2.81674 }
const NEAR_IDS = ['geo-5346397', 'wd-q26677315', 'nhle-1173117', 'nhle-1344883', 'nhle-1059142', 'wd-q15238528']
/** 25 m north of the green man: where the walker stands. */
const HERE = [metresNorth(GREEN_MAN.lat, 25), GREEN_MAN.lon]

// ---- the test server -------------------------------------------------------------------------------------------------
let own = null
if (!process.env.IR_TEST_SERVER_STATE) {
  own = await startTestServer({ port: TEST_SERVER_PORT, reviewEmail: REVIEW_EMAIL })
  console.log(`  started the test server with places on at ${own.url} (log ${own.log})`)
}
const STATE = process.env.IR_TEST_SERVER_STATE ?? own.stateDir
const LOG = process.env.IR_TEST_SERVER_LOG ?? own?.log ?? join(OUT, 'test-server.log')
const { db: DB } = serverFiles(STATE)

/** The test server's proposals: [{ id, state, layer, name, lat5, lon5, method, acc, hasFix, noteLen, nearby }]. */
function serverPlaces() {
  const r = spawnSync('sqlite3', ['-json', '-cmd', '.timeout 10000', DB, "SELECT id, state, layer, name, lat5, lon5, method, acc_m AS acc, fix_lat5 IS NOT NULL AS hasFix, length(note) AS noteLen, nearby FROM proposals ORDER BY seq"], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`reading the test server's proposals failed: ${r.stderr.trim()}`)
  return r.stdout.trim() === '' ? [] : JSON.parse(r.stdout)
}
const placeUploads = () => uploadsInLog(LOG, '/v1/places')

/** The phone's own rows (user database migration 6): [{ client_id, state, name, layer, lat5, lon5 }]. */
function phonePlaces() {
  const out = sh(`run-as ${APP_ID} sqlite3 -cmd '.timeout 10000' -separator '|' databases/meSQLite.db "SELECT client_id, state, name, ifnull(layer,''), lat5, lon5 FROM my_places ORDER BY created_at"`, { allowFail: true }).trim()
  return out === '' ? [] : out.split('\n').map((l) => {
    const [clientId, state, name, layer, lat5, lon5] = l.split('|')
    return { clientId, state, name, layer, lat5: Number(lat5), lon5: Number(lon5) }
  })
}

// ---- steps -----------------------------------------------------------------------------------------------------------

const exists = (page, testid) => page.eval(`!!document.querySelector('[data-testid="${testid}"]')`)
const waitFor = (page, testid, what, timeoutMs = 20_000) => until(what ?? testid, () => exists(page, testid), { timeoutMs, everyMs: 250 })

/** Types into the input with this test id with the phone's keyboard, and checks what it holds. */
async function typeInto(page, testid, text) {
  await tapTestId(page, testid)
  await page.eval(`(() => { const e = document.querySelector('[data-testid="${testid}"]'); e.focus(); e.select?.() })()`)
  adb(['shell', 'input', 'text', text.replace(/ /g, '%s')])
  await until(`"${text}" in ${testid}`, async () => (await page.eval(`document.querySelector('[data-testid="${testid}"]').value`)) === text, { timeoutMs: 15_000, everyMs: 300 })
}

/** A start of the app with the full data, signed in, the page attached. Returns { page, start } (start: pins-ready). */
async function signedInPage() {
  await freshApp({ explore: false, settings: null, high: false })
  await signInAsReviewer()
  return attach(appPid())
}

/** The phone's position from the test provider, and the page's own watch (the locate button's) to hear it. */
async function placePhone(acc) {
  const since = deviceNowMs()
  gpsTestFix(HERE[0], HERE[1], acc)
  await waitBeacon('fix', { since, timeoutMs: 30_000 })
}

/** Menu, Add a place; the agreement the first time; returns when pick mode for a new place is open. */
async function openAddPlace(page, note) {
  await tapTestId(page, 'map-menu')
  await tapTestId(page, 'menu-add_place')
  const first = await until('the agreement or pick mode', async () => ((await exists(page, 'place-agree-yes')) ? 'agree' : (await page.eval(`!!document.querySelector('[data-testid="layer-pick"][data-mode="new"]')`)) ? 'pick' : null), { timeoutMs: 20_000, everyMs: 300 })
  if (first === 'agree') {
    await tapTestId(page, 'place-agree-yes')
    note?.('the agreement came first ("I agree"); no name is asked')
  }
  await until('pick mode for a new place', () => page.eval(`!!document.querySelector('[data-testid="layer-pick"][data-mode="new"]')`), { timeoutMs: 20_000, everyMs: 300 })
}

/** The form: a layer, a name and a note, the keyboard put away. */
async function fillForm(page, { layer, name, noteText }) {
  // The layer's radio, checked: a tap made while the form still moved (the nearby list arriving above it) can land beside it
  // (EM-PLACE-01 in the whole suite on 10 December: no layer chosen at Send, failure-EM-PLACE-01.png), so it is looked at
  // and tapped again.
  for (let i = 0; i < 3; i++) {
    await tapTestId(page, `propose-layer-${layer}`)
    const on = await until(`the layer ${layer} chosen`, () => page.eval(`document.querySelector('[data-testid="propose-layer-${layer}"]').checked || null`), { timeoutMs: 3000, everyMs: 200 }).catch(() => false)
    if (on) break
    if (i === 2) throw new Error(`three taps on the layer ${layer} did not choose it`)
  }
  await typeInto(page, 'propose-name', name)
  await typeInto(page, 'propose-note', noteText)
  await tapTestId(page, 'propose-where-line') // away from the fields: the keyboard goes
}

/** "Send", then the map with the square pin: returns { clientId, ms (Send to the pin drawn), toast }. */
async function send(page) {
  const before = new Set(phonePlaces().map((r) => r.clientId))
  const t0 = Date.now()
  await tapTestId(page, 'propose-send')
  const pin = await until('the square pin on the map', () => page.eval(`[...document.querySelectorAll('[data-testid^="own-pin-"]')].map((e) => e.dataset.testid.slice(8))`).then((ids) => ids.find((id) => !before.has(id)) ?? null), { timeoutMs: 30_000, everyMs: 100 })
  const ms = Date.now() - t0
  const toast = await page.eval(`document.body.innerText`).then((t) => [words('propose.saved'), words('propose.saved_offline')].find((w) => t.includes(w)) ?? null)
  return { clientId: pin, ms, toast }
}

/** Where the square pin is on the screen against the middle of the map (the form closes onto the map centred on it). */
const pinOffset = (page, clientId) =>
  page.eval(`(() => { const p = document.querySelector('[data-testid="own-pin-${clientId}"]').getBoundingClientRect(); const m = document.querySelector('[data-testid="map"]').getBoundingClientRect(); return { dx: Math.round(p.left + p.width / 2 - (m.left + m.width / 2)), dy: Math.round(p.top + p.height / 2 - (m.top + m.height / 2)), w: Math.round(p.width), h: Math.round(p.height), radius: getComputedStyle(document.querySelector('[data-testid="own-pin-${clientId}"]').firstElementChild ?? document.querySelector('[data-testid="own-pin-${clientId}"]')).borderRadius } })()`)

/** Menu, Your places, "Added by you": the rows' words. */
async function addedRows(page) {
  await tapTestId(page, 'map-menu')
  await tapTestId(page, 'menu-places')
  await tapTestId(page, 'places-tab-added')
  await waitFor(page, 'places-added', 'the tab "Added by you"')
  const rows = await texts(page, 'places-rows')
  return rows.join(' ')
}

/** Back, a press at a time, until the map is on the screen with nothing over it. */
async function backToMap() {
  for (let i = 0; i < 5; i++) {
    const s = await appState()
    if (s.route === '/' && s.layerDepth === 0) return
    adb(['shell', 'input', 'keyevent', 'KEYCODE_BACK'])
    await until('a step back', async () => {
      const t = await appState()
      return t.route !== s.route || t.layerDepth !== s.layerDepth
    }, { timeoutMs: 10_000, everyMs: 300 }).catch(() => undefined)
  }
}

async function withPage(fn) {
  let page = null
  silenceGps()
  try {
    page = await signedInPage()
    debugLink('locate') // the page's own watch, as the "Show where I am" button starts it
    return await fn(page)
  } finally {
    page?.close()
    unforward()
    restoreGps()
  }
}

const run = (id, title, body, o = {}) => scenario(id, title, async (note) => {
  const notes = []
  await body((t) => {
    notes.push(t)
    note(t)
  })
  record(id.toLowerCase(), { notes })
}, { onFail: diagnose, ...o })

// ---- the scenarios ---------------------------------------------------------------------------------------------------

await run('EM-PLACE-01', 'Add a place on the full database: Use my position refused at 80 m, offered and used at 8 m; the places nearby from the real data; sent: the square pin at the spot, "Added by you", the proposal on the server [REQ-23]', async (note) => {
  await withPage(async (page) => {
    // The last start's pins-ready (signing in started the app again): the full database's map, clustered.
    const pins = beacons().filter((b) => b.name === 'pins-ready').pop() ?? null
    if (pins) note(`the map of the full database at the last start: pins-ready with ${pins.n} places, clustered in ${pins.ms} ms`)
    const rows = serverPlaces().length
    await placePhone(80)
    await openAddPlace(page, note)
    note(`pick mode: "${(await texts(page, 'pick-text'))[0]}"`)
    // A rough position: offered with its accuracy, refused with the words why.
    const rough = (await texts(page, 'pick-mine'))[0]
    if (!/±\s?8\d m/.test(rough)) throw new Error(`with an 80 m position the button reads "${rough}"`)
    await tapTestId(page, 'pick-mine')
    const why = await until('the words why', async () => (await texts(page, 'pick-warning'))[0] ?? null, { timeoutMs: 10_000, everyMs: 200 })
    if (!why.startsWith('GPS is rough here')) throw new Error(`the rough position gave "${why}"`)
    if (!(await page.eval(`!!document.querySelector('[data-testid="layer-pick"]')`))) throw new Error('the rough position was taken')
    note(`at 80 m: the button "${rough}", tapped: "${why}"; still in pick mode`)
    // A good position: offered with its accuracy and used.
    await placePhone(8)
    const good = await until('the button with the new accuracy', async () => {
      const l = (await texts(page, 'pick-mine'))[0]
      return /±\s?[0-9] m\)/.test(l) ? l : null
    }, { timeoutMs: 20_000, everyMs: 300 })
    const t0 = Date.now()
    await tapTestId(page, 'pick-mine')
    await waitFor(page, 'propose-form', 'the form')
    const nearIds = await until('the places nearby', () => page.eval(`(() => { const s = document.querySelector('[data-testid="propose-near"]'); if (!s || /Loading/.test(s.innerText)) return null; return [...s.querySelectorAll('[data-testid^="propose-near-"]')].map((e) => e.dataset.testid.slice(13)) })()`), { timeoutMs: 30_000, everyMs: 50 })
    const nearMs = Date.now() - t0
    note(`at 8 m: the button "${good}", tapped: the form, its line "${(await texts(page, 'propose-where-line'))[0]}"`)
    const listed = nearIds.filter((x) => x !== 'none')
    note(`the nearby check on the full database: ${nearMs} ms from the tap to the list; listed ${listed.length}: ${listed.join(', ')}`)
    if (listed.length === 0 || listed.length > 5 || !listed.every((x) => NEAR_IDS.includes(x)) || !listed.includes(GREEN_MAN.id)) throw new Error(`the places nearby are ${JSON.stringify(listed)}`)
    if (await exists(page, 'propose-fix-row')) throw new Error('the phone\'s position tick is offered when the position is the phone\'s own')
    await fillForm(page, { layer: 'rocks', name: 'Emulator Test Stone', noteText: 'A test stone by the church path, about knee high.' })
    const sent = await send(page)
    note(`Send: ${sent.toast ? `"${sent.toast}"` : 'no snackbar seen'}; the square pin drawn ${sent.ms} ms after the tap`)
    const off = await pinOffset(page, sent.clientId)
    note(`the pin: ${off.w} x ${off.h} px, ${off.dx}, ${off.dy} px from the middle of the map, corners ${off.radius}`)
    if (Math.abs(off.dx) > 30 || Math.abs(off.dy) > 30) throw new Error(`the square pin is ${off.dx}, ${off.dy} px from the middle of the map, not at the spot`)
    const mine = phonePlaces().find((r) => r.clientId === sent.clientId)
    const want = [Math.round(HERE[0] * 1e5), Math.round(HERE[1] * 1e5)]
    if (!mine || mine.lat5 !== want[0] || mine.lon5 !== want[1] || mine.layer !== 'rocks') throw new Error(`the phone's row: ${JSON.stringify(mine)}`)
    const row = await until('the proposal on the test server', () => serverPlaces().find((r) => r.id === sent.clientId) ?? null, { timeoutMs: 60_000, everyMs: 1000 })
    if (row.state !== 'pending' || row.method !== 'gps' || row.acc > 10 || row.lat5 !== want[0] || row.lon5 !== want[1] || row.hasFix || row.layer !== 'rocks') throw new Error(`the server's row: ${JSON.stringify({ ...row, nearby: undefined })}`)
    const sentNear = JSON.parse(row.nearby).map((n) => n.id ?? n)
    note(`the server's row: pending, rocks, "${row.name}", method gps with ${row.acc} m, at the injected spot, no separate fix, note ${row.noteLen} characters, nearby as shown (${sentNear.length})`)
    if (serverPlaces().length !== rows + 1) throw new Error('more than one proposal reached the server')
    const added = await addedRows(page)
    if (!added.includes('Emulator Test Stone') || !added.includes(words('place_mine.state.pending'))) throw new Error(`"Added by you" reads: ${added.slice(0, 300)}`)
    note(`"Added by you": ${added.replace(/\s+/g, ' ').slice(0, 160)}`)
    await backToMap()
    await settledScreenshot(join(OUT, 'place-square-pin.png'))
    record('em-place-01-times', { nearbyMs: nearMs, squarePinMs: sent.ms, pinsReadyMs: pins?.ms ?? null })
  })
})

await run('EM-PLACE-02', 'with the network off a place put by the cross is saved, drawn and waiting to send, and still so after the app is killed; with the network on it is sent once [REQ-23][REQ-08]', async (note) => {
  await withPage(async (page) => {
    const rows = serverPlaces().length
    const uploads = placeUploads().length
    await placePhone(8)
    await netOff()
    note('Wi-Fi and mobile data off; Android reports no default network')
    await openAddPlace(page, note)
    // The map moved under the cross by a finger: a drag on the map, then "Use this position".
    adb(['shell', 'input', 'swipe', '540', '1300', '420', '1150', '600'])
    await new Promise((r) => setTimeout(r, 1500))
    await tapTestId(page, 'pick-use')
    await waitFor(page, 'propose-form', 'the form')
    note(`the map moved under the cross, "Use this position": "${(await texts(page, 'propose-where-line'))[0]}"; the phone's position tick ${(await exists(page, 'propose-fix-row')) ? 'offered' : 'NOT offered'}`)
    await fillForm(page, { layer: 'plaques', name: 'Emulator Offline Plaque', noteText: 'A small plaque on the wall, put here with no signal.' })
    // (the phone's position beside a place put by hand: by the report rule, fresh, 100 m or better and not a mock location;
    // the test provider's positions are mock locations, so none is expected here, and the line says why)
    note(`the phone's position line: "${(await texts(page, 'propose-fix-line'))[0] ?? ''}"`)
    const sent = await send(page)
    note(`Send offline: ${sent.toast ? `"${sent.toast}"` : 'no snackbar seen'}; the square pin drawn ${sent.ms} ms after the tap`)
    const queued = phonePlaces().find((r) => r.clientId === sent.clientId)
    if (queued?.state !== 'queued') throw new Error(`the phone's row is ${JSON.stringify(queued)}`)
    const added = await addedRows(page)
    if (!added.includes('Emulator Offline Plaque') || !added.includes(words('place_mine.state.waiting'))) throw new Error(`"Added by you" reads: ${added.slice(0, 300)}`)
    note(`"Added by you" offline: ${added.replace(/\s+/g, ' ').slice(0, 200)}`)
    // Killed and started again, still offline.
    page.close()
    unforward()
    forceStop()
    const again = launch()
    await waitReady(again.since)
    const page2 = await attach(appPid())
    try {
      const pinBack = await until('the square pin after the restart', () => exists(page2, `own-pin-${sent.clientId}`), { timeoutMs: 30_000, everyMs: 300 }).catch(() => false)
      const stillQueued = phonePlaces().find((r) => r.clientId === sent.clientId)?.state
      if (stillQueued !== 'queued') throw new Error(`after the restart the phone's row is ${stillQueued}`)
      note(`killed (force-stop) and started again offline: the row still queued, the square pin ${pinBack ? 'drawn' : 'NOT drawn where the map is'}`)
      if (serverPlaces().length !== rows || placeUploads().length !== uploads) throw new Error('the server heard of the place while the phone was offline')
      await netOn()
      note('network on again')
      const row = await until('the proposal on the test server', () => serverPlaces().find((r) => r.id === sent.clientId) ?? null, { timeoutMs: 120_000, everyMs: 1000 })
      const settle = Date.now() + 30_000
      await until('30 s after it arrived', () => Date.now() > settle, { timeoutMs: 35_000, everyMs: 1000 })
      const after = placeUploads().slice(uploads)
      const n = serverPlaces().filter((r) => r.id === sent.clientId).length
      if (n !== 1 || serverPlaces().length !== rows + 1 || after.filter((s) => s === 201).length !== 1) throw new Error(`after the network came back: uploads ${JSON.stringify(after)}, rows with its id ${n}`)
      note(`sent once: uploads ${JSON.stringify(after)}, one row (state ${row.state}, method ${row.method}, the phone's own position ${row.hasFix ? 'sent beside it' : 'not sent'}); nothing more in the next 30 s`)
      const final = await until('the phone\'s row sent', () => (phonePlaces().find((r) => r.clientId === sent.clientId)?.state === 'sent' ? true : null), { timeoutMs: 30_000, everyMs: 1000 })
      void final
    } finally {
      page2.close()
    }
  })
}, { network: true })

await run('EM-PLACE-03', 'killed in pick mode and in the form after the position is chosen: nothing half-made is left; a saved proposal survives [REQ-23]', async (note) => {
  await withPage(async (page) => {
    await placePhone(8)
    // A proposal saved first, which must survive.
    await openAddPlace(page, note)
    await tapTestId(page, 'pick-mine')
    await waitFor(page, 'propose-form', 'the form')
    await fillForm(page, { layer: 'trees', name: 'Emulator Saved Tree', noteText: 'An old oak by the lane, saved before the kills.' })
    const saved = await send(page)
    const before = phonePlaces()
    note(`saved first: "Emulator Saved Tree" (${before.length} row${before.length === 1 ? '' : 's'} on the phone, with the account's earlier ones the server listed back)`)
    // Killed in pick mode.
    await openAddPlace(page)
    page.close()
    unforward()
    forceStop()
    let l = launch()
    await waitReady(l.since)
    let p = await attach(appPid())
    try {
      const layerOpen = await p.eval(`!!document.querySelector('[data-testid="layer-pick"], [data-testid="layer-propose"]')`)
      if (layerOpen) throw new Error('after a kill in pick mode the app came back in pick mode or the form')
      if (phonePlaces().length !== before.length) throw new Error('a kill in pick mode left a row')
      note('killed in pick mode: started again on the map, no pick mode, no form, no new row')
      // Killed in the form, after the position, a layer and a name.
      debugLink('locate')
      await placePhone(8)
      await openAddPlace(p)
      await tapTestId(p, 'pick-mine')
      await waitFor(p, 'propose-form', 'the form')
      await tapTestId(p, 'propose-layer-wells')
      await typeInto(p, 'propose-name', 'Emulator Half Made Well')
      p.close()
      unforward()
      forceStop()
      l = launch()
      await waitReady(l.since)
      p = await attach(appPid())
      const formBack = await p.eval(`!!document.querySelector('[data-testid="layer-propose"], [data-testid="layer-pick"]')`)
      const rowsNow = phonePlaces()
      const pinsNow = await p.eval(`[...document.querySelectorAll('[data-testid^="own-pin-"]')].map((e) => e.dataset.testid.slice(8))`)
      if (formBack) throw new Error('after a kill in the form the app came back with the form or pick mode open')
      if (rowsNow.length !== before.length || rowsNow.some((r) => r.name === 'Emulator Half Made Well')) throw new Error(`a kill in the form left a row: ${JSON.stringify(rowsNow.map((r) => r.name))}`)
      if (!rowsNow.some((r) => r.clientId === saved.clientId)) throw new Error('the proposal saved before the kills is gone')
      note(`killed in the form (position chosen, layer and name typed): started again on the map; the form, its position, layer and name are not kept (the design keeps no drafts: "an unsent form is kept only while the layer is open"); no row, no pin for it; the proposal saved before is still there (${rowsNow.length} row${rowsNow.length === 1 ? '' : 's'}${pinsNow.includes(saved.clientId) ? ', its square pin drawn' : ''})`)
    } finally {
      p.close()
    }
  })
})

if (own) {
  await own.close()
  console.log('  stopped the test server')
}
void sendLink
