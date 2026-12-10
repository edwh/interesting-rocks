#!/usr/bin/env node
// EM-PHOTO-01 to 04 (photos.md section 15, build step 12): photos from the person, on a real Android system.
//   01  "Take a photo" in Log a visit opens the system camera with no permission dialog for the app, which holds no camera
//       or media permission; the photo shows in the sheet, is saved with the report, reaches the test server, whose two copies
//       are JPEGs at most 2048 px, upright, with no metadata; the app shows it waiting to be checked.
//   02  A JPEG with a GPS position in its EXIF, pushed to the phone's pictures, chosen with "Choose from phone" (the system
//       photo picker, no permission dialog): Android hides the position from the app, so the photo is sent with none, and the
//       line under it says so.
//   03  A HEIC pushed and chosen the same way arrives on the server as a JPEG.
//   04  Network off: a photo is queued and shown waiting to send; network on: it is sent once (one upload, one row).
//
// The app is the fixture build (make apk-fixture), signed in as the store reviewer at the test server (lib/testserver.mjs),
// which runs with photos on. run-all.mjs starts that server and names its folder in IR_TEST_SERVER_STATE (and its log in
// IR_TEST_SERVER_LOG); run alone, this script starts its own on port 7456. The page is read and its buttons found through
// the WebView's DevTools socket (lib/webview.mjs), but every tap is a real touch; the camera's and the picker's screens are
// read with UI Automator. Pictures pushed to the phone are taken away again.
//
//   node scripts/app/emulator/em-photo.mjs        prints PASSED or FAILED for each (IR_ONLY=EM-PHOTO-03 for one)
import { join } from 'node:path'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { APP_ID, OUT, ROOT, adb, appPid, deviceNowMs, netOff, netOn, record, scenario, sendLink, settledScreenshot, until, waitBeacon } from './lib/emu.mjs'
import { FIXTURE_APK, PLACES, REVIEW_EMAIL, diagnose, freshApp, signInAsReviewer, stateBeacon } from './lib/alerts.mjs'
import { HEIC_FIXTURE } from './lib/heic.mjs'
import {
  chooseNewestInPicker, colourGrid, heldPermissions, jpegSegments, judgeUpright, metadataMarkers, pushPicture, removePicture, serverPhotos,
  sharedPictureCount, shootWithSystemCamera, uploadsInLog, windowInFront, words,
} from './lib/photos.mjs'
import { TEST_SERVER_PORT, serverFiles, startTestServer } from './lib/testserver.mjs'
import { attach, count, tapTestId, texts, unforward } from './lib/webview.mjs'

const PLACE = PLACES.axbridge
const CREDIT = 'Emulator Tester'
const GPS_JPEG = join(ROOT, 'scripts', 'app', 'emulator', 'lib', 'fixtures', 'photos', 'gps-upright.jpg')

// ---- the test server ---------------------------------------------------------------------------------------------------
let own = null
if (!process.env.IR_TEST_SERVER_STATE) {
  own = await startTestServer({ port: TEST_SERVER_PORT, reviewEmail: REVIEW_EMAIL })
  console.log(`  started the test server with photos on at ${own.url} (log ${own.log})`)
}
const STATE = process.env.IR_TEST_SERVER_STATE ?? own.stateDir
const LOG = process.env.IR_TEST_SERVER_LOG ?? own?.log ?? join(OUT, 'test-server.log')
const { db: DB, photos: FILES } = serverFiles(STATE)

// ---- steps ----------------------------------------------------------------------------------------------------------------

/** A clean start of the app, signed in at the test server; returns the page, attached. */
async function signedInPage() {
  await freshApp({ explore: false, settings: null, high: false })
  await signInAsReviewer()
  return attach(appPid())
}

/** The place's card, then its Log a visit with "I found it", down to the Photos row. */
async function openLog(page) {
  sendLink(`interestingrocks://place/${PLACE.id}`)
  await until('the place card', async () => ((await stateBeacon()).layerDepth >= 1 ? true : null), { timeoutMs: 30_000, everyMs: 600 })
  await tapTestId(page, 'card-log')
  await until('Log a visit', () => page.eval(`!!document.querySelector('[data-testid="log-form"]')`), { timeoutMs: 20_000, everyMs: 400 })
  await tapTestId(page, 'log-outcome-found')
  await until('the Photos row (the app must have been told photos are on)', async () => (await count(page, 'log-row-photos')) === 1, { timeoutMs: 20_000, everyMs: 400 })
}

/** The agreement, the first time: the name typed with the phone's keyboard, then "I agree". Returns whether it was shown. */
async function agreeIfAsked(page) {
  const shown = await until('the agreement or another screen', async () => {
    if (await page.eval(`!!document.querySelector('[data-testid="photo-agree-yes"]')`)) return 'agreement'
    const front = windowInFront()
    return front !== '' && !front.includes(APP_ID) ? 'other' : null
  }, { timeoutMs: 20_000, everyMs: 500 })
  if (shown !== 'agreement') return false
  await tapTestId(page, 'photo-agree-name')
  await page.eval(`document.querySelector('[data-testid="photo-agree-name"]').select()`)
  adb(['shell', 'input', 'text', CREDIT.replace(/ /g, '%s')])
  await until('the name typed', async () => (await page.eval(`document.querySelector('[data-testid="photo-agree-name"]').value`)) === CREDIT, { timeoutMs: 10_000, everyMs: 300 })
  await tapTestId(page, 'photo-agree-yes')
  return true
}

/**
 * Adds a photo with the button `take` or `choose`, after the agreement, through the system's screen; returns what the sheet
 * then shows of it and what the debug build reported of the plugin's answer.
 */
async function addPhoto(page, how, note) {
  const before = await count(page, 'log-photo')
  const since = deviceNowMs()
  await tapTestId(page, how === 'take' ? 'log-photo-take' : 'log-photo-choose')
  if (await agreeIfAsked(page)) note(`the agreement came first; "${CREDIT}" typed with the phone's keyboard, then "I agree"`)
  const system = how === 'take' ? await shootWithSystemCamera() : await chooseNewestInPicker()
  const media = await waitBeacon('photo-media', { since, timeoutMs: 60_000 })
  await until('the photo in the sheet', async () => (await count(page, 'log-photo')) > before, { timeoutMs: 30_000, everyMs: 500 })
  const lines = await texts(page, 'log-photo-pos')
  const img = await page.eval(`(() => { const i = [...document.querySelectorAll('[data-testid="log-photo"] img')].pop(); return i ? { w: i.naturalWidth, h: i.naturalHeight, src: i.src.slice(0, 5) } : null })()`)
  return { system, media, line: lines[lines.length - 1], img, switches: await count(page, 'log-photo-send') }
}

/** "Send report", then the sheet closes. */
async function save(page) {
  await tapTestId(page, 'log-send')
  await until('Log a visit to close', async () => !(await page.eval(`!!document.querySelector('[data-testid="log-form"]')`)), { timeoutMs: 20_000, everyMs: 400 })
}

/** Waits for one more photo row on the server than `n`; returns the new row. */
const newRow = (n, timeoutMs = 90_000) => until('the photo on the test server', () => {
  const rows = serverPhotos(DB)
  return rows.length > n ? rows[rows.length - 1] : null
}, { timeoutMs, everyMs: 1000 })

/** The two copies of a row on the server: their bytes checked, the display copy judged for which way up it is. */
function checkCopies(row, kind, note) {
  const out = {}
  for (const [size, max] of [['d', 2048], ['t', 480]]) {
    const file = join(FILES, `${row.key}-${size}.jpg`)
    if (!existsSync(file)) throw new Error(`the server has no ${size === 'd' ? 'display' : 'thumbnail'} copy`)
    const s = jpegSegments(readFileSync(file))
    if (!s.jpeg) throw new Error(`the ${size} copy is not a JPEG`)
    if (Math.max(s.width, s.height) > max) throw new Error(`the ${size} copy is ${s.width} x ${s.height}, over ${max} px`)
    const meta = metadataMarkers(s.markers)
    if (meta.length) throw new Error(`the ${size} copy holds metadata segments ${meta.join(', ')}`)
    out[size] = { file, ...s, bytes: statSync(file).size }
  }
  const judged = judgeUpright(colourGrid(out.d.file), kind)
  if (judged.verdict !== 'upright') throw new Error(`the display copy is not upright (${judged.verdict}): ${judged.why}`)
  note(`server copies: display ${out.d.width} x ${out.d.height} JPEG (${Math.round(out.d.bytes / 1024)} kB), thumbnail ${out.t.width} x ${out.t.height} (${Math.round(out.t.bytes / 1024)} kB); segments ${out.d.markers.join(' ')}: no APP1, APP13 or COM`)
  note(`upright, judged from the picture itself (a 24 x 24 grid of mean colours): ${judged.why}`)
  return out
}

/** The person's own photos on the card, as words; waits until one says `want`. */
async function ownStateBecomes(page, want, timeoutMs = 60_000) {
  sendLink(`interestingrocks://place/${PLACE.id}`)
  return until(`the card to show "${want}"`, async () => {
    const states = await texts(page, 'own-photo-state')
    return states.some((s) => s.startsWith(want)) ? states : null
  }, { timeoutMs, everyMs: 1000 })
}

const shapeNote = (m) =>
  `the plugin's answer: webPath ${m.webPath}, uri ${m.uri || '(none)'}, metadata keys [${m.metaKeys}], format "${m.format}", metadata.exif ${m.exifType}` +
  (m.exifType === 'absent' ? '' : ` with tags [${m.exifTags}] and ${m.exifGpsTags} GPS tags (${m.exifGpsValues})`) +
  `; the file: ${m.bytes} bytes beginning ${m.head}, ${m.jpegWidth ? `a JPEG of ${m.jpegWidth} x ${m.jpegHeight}, EXIF Orientation ${m.jpegOrientation}, ${m.jpegGps ? 'WITH a GPS position in it' : m.jpegGpsZero ? 'a GPS block whose position is 0, 0 (emptied)' : 'no GPS position in it'}` : 'not a JPEG'}`

function noPermissions(note) {
  const p = heldPermissions()
  if (!p.read) throw new Error('dumpsys package listed no requested permissions')
  if (p.requested.length || p.granted.length) throw new Error(`the app asks for ${p.requested.join(', ') || 'nothing refused'} and holds ${p.granted.join(', ') || 'nothing refused'}`)
  note('dumpsys package: the app neither requests nor holds CAMERA, READ_MEDIA_IMAGES, READ_MEDIA_VISUAL_USER_SELECTED, READ_EXTERNAL_STORAGE, WRITE_EXTERNAL_STORAGE or ACCESS_MEDIA_LOCATION')
}

async function withPage(fn) {
  let page = null
  try {
    page = await signedInPage()
    return await fn(page)
  } finally {
    page?.close()
    unforward()
  }
}

const results = {}
const run = (id, title, body, o = {}) => scenario(id, title, async (note) => {
  const notes = []
  const n = (t) => {
    notes.push(t)
    note(t)
  }
  await body(n)
  results[id] = notes
  record(id.toLowerCase(), { notes })
}, { apk: FIXTURE_APK, onFail: diagnose, ...o })

// ---- the scenarios -------------------------------------------------------------------------------------------------------

await run('EM-PHOTO-01', 'Take a photo with the system camera: no permission asked or held; it reaches the server as an upright JPEG with no metadata and waits to be checked [REQ-22][REQ-14]', async (note) => {
  await withPage(async (page) => {
    noPermissions(note)
    const pictures = sharedPictureCount()
    const rows = serverPhotos(DB).length
    await openLog(page)
    const got = await addPhoto(page, 'take', note)
    note(`the system camera opened (${got.system.camera}), shutter and confirmation pressed; ${got.system.dialogs.length ? `the camera app's own first-run dialogs answered: ${got.system.dialogs.join(' / ')}` : 'no permission dialog appeared'}`)
    note(shapeNote(got.media))
    if (!got.media.head.startsWith('ff d8 ff')) throw new Error('the camera plugin handed back no JPEG')
    if (Math.max(got.media.jpegWidth, got.media.jpegHeight) > 2048) throw new Error(`the camera photo is ${got.media.jpegWidth} x ${got.media.jpegHeight}, over 2048 px`)
    if (got.media.jpegOrientation !== 1) throw new Error(`the camera photo's file says Orientation ${got.media.jpegOrientation}: the plugin left a stale tag`)
    if (!got.img || got.img.w === 0) throw new Error('the sheet shows no picture for the photo')
    note(`the sheet shows the photo (${got.img.w} x ${got.img.h}, from a ${got.img.src} address), its line: "${got.line}"`)
    noPermissions(note)
    if (sharedPictureCount() !== pictures) throw new Error('the camera photo was added to the phone\'s shared pictures')
    note('the phone\'s shared pictures are as before: the photo was not saved to the gallery')
    await save(page)
    const row = await newRow(rows)
    if (row.state !== 'pending' || row.source !== 'camera' || row.credit !== CREDIT || !row.report) throw new Error(`the server's row: ${JSON.stringify({ state: row.state, source: row.source, credit: row.credit === CREDIT, report: !!row.report })}`)
    note(`the server's row: state ${row.state}, source ${row.source}, credit as typed, tied to the visit log, ${row.width} x ${row.height}, position ${row.hasPos ? `sent (from the ${row.posFrom}${row.hasAcc ? ', with its accuracy' : ''})` : 'not sent'}`)
    checkCopies(row, 'camera', note)
    const states = await ownStateBecomes(page, words('photo.state.pending'))
    note(`the place card's "Your photos of this place": ${states.map((s) => `"${s}"`).join(', ')}`)
    await settledScreenshot(join(OUT, 'photo-camera-card.png'))
  })
})

await run('EM-PHOTO-02', 'a JPEG with a GPS position chosen with the photo picker: no permission dialog; Android hides the position, so it is sent with none and the sheet says so [REQ-22][REQ-14]', async (note) => {
  let pushed = null
  try {
    await withPage(async (page) => {
      pushed = await pushPicture(GPS_JPEG, 'ir-em-photo-gps.jpg')
      note('pushed fixtures/photos/gps-upright.jpg (3000 x 2250, a GPS position in its EXIF) to Pictures and had the media store scan it')
      const rows = serverPhotos(DB).length
      await openLog(page)
      const got = await addPhoto(page, 'choose', note)
      note(`the system photo picker opened (${got.system.picker}); ${got.system.dialogs.length ? `dialogs: ${got.system.dialogs.join(' / ')}` : 'no permission dialog appeared'}; chosen: "${got.system.chosen}"`)
      if (got.system.dialogs.length) throw new Error('a permission dialog appeared over the picker')
      note(shapeNote(got.media))
      if (got.media.jpegGps) throw new Error('the chosen file still holds a GPS position: Android did not hide it')
      if (/GPSLatitude\b|GPSLongitude\b/.test(got.media.exifGpsValued)) throw new Error(`the plugin's metadata holds a coordinate (${got.media.exifGpsValued}): Android did not hide it`)
      if (got.media.exifGpsValued) note(`the GPS tags that still hold something are no coordinates: ${got.media.exifGpsValued}`)
      if (got.line !== words('photo.pos.none')) throw new Error(`the line under the photo says "${got.line}", not "${words('photo.pos.none')}"`)
      if (got.switches !== 0) throw new Error('the photo offers the switch "Send where it was taken" with no position to send')
      note(`the line under it: "${got.line}", and no switch`)
      noPermissions(note)
      await save(page)
      const row = await newRow(rows)
      if (row.source !== 'library' || row.hasPos || row.posFrom !== null) throw new Error(`the server's row: source ${row.source}, a position ${row.hasPos ? 'was' : 'was not'} stored (from ${row.posFrom})`)
      note(`the server's row: state ${row.state}, source library, NO position stored, ${row.width} x ${row.height}`)
      const copies = checkCopies(row, 'fixture', note)
      if (Math.max(copies.d.width, copies.d.height) !== 2048) throw new Error(`a 3000 px picture should arrive as 2048 px, not ${copies.d.width} x ${copies.d.height}`)
    })
  } finally {
    if (pushed) removePicture(pushed)
  }
})

await run('EM-PHOTO-03', 'a HEIC chosen with the photo picker arrives on the server as a JPEG [REQ-22]', async (note) => {
  let pushed = null
  try {
    await withPage(async (page) => {
      pushed = await pushPicture(HEIC_FIXTURE, 'ir-em-photo-heic.heic')
      note('pushed fixtures/photos/upright.heic (3000 x 2250 HEVC still image, made by lib/heic.mjs with ffmpeg) to Pictures and had the media store scan it')
      const rows = serverPhotos(DB).length
      await openLog(page)
      const got = await addPhoto(page, 'choose', note)
      note(`the system photo picker opened (${got.system.picker}); chosen: "${got.system.chosen}"`)
      note(shapeNote(got.media))
      if (!got.media.head.startsWith('ff d8 ff')) throw new Error(`the plugin handed the app a ${got.media.format || 'non-JPEG'} file (it begins ${got.media.head})`)
      await save(page)
      const row = await newRow(rows)
      note(`the server's row: state ${row.state}, source ${row.source}, ${row.width} x ${row.height}`)
      checkCopies(row, 'fixture', note)
    })
  } finally {
    if (pushed) removePicture(pushed)
  }
})

await run('EM-PHOTO-04', 'with the network off a photo waits on the phone, shown as waiting to send; with it back it is sent once [REQ-22][REQ-08]', async (note) => {
  await withPage(async (page) => {
    const rows = serverPhotos(DB).length
    const uploads = uploadsInLog(LOG).length
    await netOff()
    note('Wi-Fi and mobile data off; Android reports no default network')
    await openLog(page)
    await addPhoto(page, 'take', note)
    await save(page)
    const waiting = await ownStateBecomes(page, words('photo.state.waiting'))
    note(`offline, the card says: ${waiting.map((s) => `"${s}"`).join(', ')}`)
    // The server hears nothing while the phone is offline.
    const quietUntil = Date.now() + 15_000
    await until('15 s offline', () => Date.now() > quietUntil, { timeoutMs: 20_000, everyMs: 1000 })
    if (serverPhotos(DB).length !== rows || uploadsInLog(LOG).length !== uploads) throw new Error('the server heard of the photo while the phone was offline')
    await netOn()
    note('network on again')
    const row = await newRow(rows, 120_000)
    // Once: no second upload follows, and the server holds one row with its id.
    const settleUntil = Date.now() + 30_000
    await until('30 s after the upload', () => Date.now() > settleUntil, { timeoutMs: 35_000, everyMs: 1000 })
    const after = uploadsInLog(LOG).slice(uploads)
    const same = serverPhotos(DB).filter((r) => r.id === row.id).length
    if (after.length !== 1 || after[0] !== 201 || same !== 1 || serverPhotos(DB).length !== rows + 1) throw new Error(`after the network came back: uploads ${JSON.stringify(after)}, rows with its id ${same}, rows in all ${serverPhotos(DB).length - rows} new`)
    note(`sent once: one upload (201), one row (state ${row.state}); nothing more in the 30 s after`)
    const states = await ownStateBecomes(page, words('photo.state.pending'))
    note(`the card then says: ${states.map((s) => `"${s}"`).join(', ')}`)
  })
}, { network: true })

if (own) {
  await own.close()
  console.log('  stopped the test server')
}
