// Helpers of the photo scenarios (EM-PHOTO-01 to 04, photos.md section 15, build step 12): the test server's view of the
// photos (its database and its copies, read on this machine), what a copy holds (its segments, its size, which way up its
// picture is), the system camera's and the system photo picker's own screens (UI Automator reads native screens), the
// permission dialogs, pictures pushed to the phone's shared storage and taken away again, and the app's page through
// lib/webview.mjs. Nothing here prints a position, an email address or a token.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { APP_ID, ROOT, adb, sh, until } from './emu.mjs'

// ---- the words the app shows (the catalogue, so a change of wording does not break a scenario) ----------------------
const CATALOGUE = JSON.parse(readFileSync(join(ROOT, 'core', 'text', 'en-GB.json'), 'utf8'))
export const words = (key) => {
  const w = CATALOGUE[key]
  if (typeof w !== 'string') throw new Error(`no text ${key} in the catalogue`)
  return w
}

// ---- the test server's side ----------------------------------------------------------------------------------------

/** The photos rows of the test server: [{ id, key, state, source, width, height, credit, report, hasPos, posFrom, posAcc }]. */
export function serverPhotos(db) {
  const r = spawnSync('sqlite3', ['-json', '-cmd', '.timeout 10000', db, 'SELECT id, key, state, source, width, height, credit, report_id AS report, pos_lat5 IS NOT NULL AS hasPos, pos_from AS posFrom, pos_acc_m IS NOT NULL AS hasAcc, disk_bytes AS diskBytes FROM photos ORDER BY seq'], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`reading the test server's photos failed: ${r.stderr.trim()}`)
  return r.stdout.trim() === '' ? [] : JSON.parse(r.stdout)
}

/** The statuses of the POSTs to `path` (the photo uploads by default) the test server has answered, from its log. */
export function uploadsInLog(log, path = '/v1/photos') {
  if (!existsSync(log)) return []
  return readFileSync(log, 'utf8')
    .split('\n')
    .filter((l) => l.includes('"method":"POST"') && l.includes(`"path":"${path}"`))
    .map((l) => JSON.parse(l).status)
}

// ---- a JPEG copy's bytes ----------------------------------------------------------------------------------------------

/** The markers of a JPEG's segments before its image data, and its size: { jpeg, markers: ['e0', 'db', ...], width, height }. */
export function jpegSegments(buf) {
  if (!(buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)) return { jpeg: false, markers: [], width: 0, height: 0 }
  const markers = []
  let width = 0
  let height = 0
  let i = 2
  while (i + 3 < buf.length && buf[i] === 0xff) {
    const m = buf[i + 1]
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) {
      i += 2
      continue
    }
    const len = buf.readUInt16BE(i + 2)
    markers.push(m.toString(16))
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(m)) {
      height = buf.readUInt16BE(i + 5)
      width = buf.readUInt16BE(i + 7)
    }
    if (m === 0xda) break
    i += 2 + len
  }
  return { jpeg: true, markers, width, height }
}

/** Segments that would carry metadata: APP1 (EXIF, XMP), APP13 (IPTC), COM. */
export const metadataMarkers = (markers) => markers.filter((m) => m === 'e1' || m === 'ed' || m === 'fe')

// ---- which way up a picture is ----------------------------------------------------------------------------------------

/** The picture scaled to `w` x `h` cells of mean colour (ImageMagick's box filter): [[r, g, b], ...] row by row. */
export function colourGrid(file, w = 24, h = 24) {
  const r = spawnSync('convert', [file + '[0]', '-filter', 'Box', '-resize', `${w}x${h}!`, '-depth', '8', 'rgb:-'], { maxBuffer: 1 << 20 })
  if (r.status !== 0 || r.stdout.length !== w * h * 3) throw new Error(`ImageMagick could not read ${file}: ${String(r.stderr).trim()}`)
  const cells = []
  for (let y = 0; y < h; y++) {
    const row = []
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 3
      row.push([r.stdout[o], r.stdout[o + 1], r.stdout[o + 2]])
    }
    cells.push(row)
  }
  return cells
}

/** The centre of the cells a test says yes to, as fractions of the width and height: { x, y, n }, or null. */
export function centroid(grid, test) {
  let sx = 0
  let sy = 0
  let n = 0
  const h = grid.length
  const w = grid[0].length
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (test(grid[y][x])) {
        sx += (x + 0.5) / w
        sy += (y + 0.5) / h
        n++
      }
    }
  }
  return n === 0 ? null : { x: sx / n, y: sy / n, n }
}

/** The colours of the two pictures the scenarios judge. */
export const COLOUR = {
  // The emulator's camera scene (hw.camera.back=emulated): a house whose brown roof is above its purple door.
  roof: ([r, g, b]) => r >= 130 && r <= 200 && g >= 85 && g <= 140 && b >= 75 && b <= 130 && r - g >= 25 && g - b >= 0,
  door: ([r, g, b]) => b >= 120 && b - g >= 45 && r - g >= 20 && b - r >= 15,
  // fixtures/photos (make.py): sky blue above grass green, a red square top left, a yellow disc top right.
  sky: ([r, g, b]) => b >= 170 && b - r >= 80 && b - g >= 50,
  grass: ([r, g, b]) => g >= 110 && g - r >= 60 && g - b >= 50,
  red: ([r, g, b]) => r >= 180 && r - g >= 120 && r - b >= 120,
  yellow: ([r, g, b]) => r >= 200 && g >= 170 && b <= 100,
}

/**
 * Which way up the picture is, judged from the scene: 'upright', 'turned' (a quarter or a half turn) or 'unknown' (the
 * scene's colours are not found). `kind` 'camera' (the house: the roof's centre is above the door's, more up than across)
 * or 'fixture' (sky above grass, red square top left, yellow disc top right). Returns { verdict, why }.
 */
export function judgeUpright(grid, kind) {
  if (kind === 'camera') {
    const roof = centroid(grid, COLOUR.roof)
    const door = centroid(grid, COLOUR.door)
    if (!roof || !door) return { verdict: 'unknown', why: `roof ${roof ? 'found' : 'not found'}, door ${door ? 'found' : 'not found'}` }
    const dy = door.y - roof.y
    const dx = door.x - roof.x
    const why = `the door's centre is ${Math.round(Math.abs(dy) * 100)}% of the height ${dy > 0 ? 'below' : 'above'} the roof's and ${Math.round(Math.abs(dx) * 100)}% of the width ${dx > 0 ? 'right' : 'left'} of it`
    return { verdict: dy > 0 && dy > Math.abs(dx) ? 'upright' : 'turned', why }
  }
  const sky = centroid(grid, COLOUR.sky)
  const grass = centroid(grid, COLOUR.grass)
  const red = centroid(grid, COLOUR.red)
  const yellow = centroid(grid, COLOUR.yellow)
  if (!sky || !grass || !red || !yellow) return { verdict: 'unknown', why: 'the fixture\'s colours are not all found' }
  const ok = sky.y < 0.3 && grass.y > 0.55 && red.x < 0.3 && red.y < 0.35 && yellow.x > 0.7 && yellow.y < 0.35
  const pct = (p) => `(${Math.round(p.x * 100)}%, ${Math.round(p.y * 100)}%)`
  return { verdict: ok ? 'upright' : 'turned', why: `centres across and down: sky ${pct(sky)}, grass ${pct(grass)}, red square ${pct(red)}, yellow disc ${pct(yellow)}` }
}

// ---- the phone: permissions, shared pictures, the system's screens ---------------------------------------------------

/** Permissions the app must neither ask for nor hold (photos.md section 13, ST-PHOTO-01). */
export const REFUSED = ['CAMERA', 'READ_MEDIA_IMAGES', 'READ_MEDIA_VISUAL_USER_SELECTED', 'READ_EXTERNAL_STORAGE', 'WRITE_EXTERNAL_STORAGE', 'ACCESS_MEDIA_LOCATION']

/** What `dumpsys package` says of the refused permissions for the app: the ones requested and the ones granted. */
export function heldPermissions() {
  const text = sh(`dumpsys package ${APP_ID}`, { timeout: 60_000 })
  const requestedBlock = /requested permissions:\n([\s\S]*?)\n\s{4}\S/.exec(text)?.[1] ?? ''
  const requested = REFUSED.filter((p) => new RegExp(`android\\.permission\\.${p}\\b`).test(requestedBlock))
  const granted = REFUSED.filter((p) => new RegExp(`android\\.permission\\.${p}: granted=true`).test(text))
  return { requested, granted, read: requestedBlock !== '' }
}

/** The window in front, as `dumpsys window` names it (package/activity). */
export const windowInFront = () => /mCurrentFocus=Window\{\S+ \S+ ([^}]+)\}/.exec(sh('dumpsys window | grep mCurrentFocus', { allowFail: true }))?.[1] ?? ''

/** Every node of the screen with its text, content description, resource id and centre. */
export function screenNodes() {
  adb(['shell', 'uiautomator', 'dump', '/sdcard/ir-ui.xml'], { allowFail: true })
  const xml = adb(['shell', 'cat', '/sdcard/ir-ui.xml'], { allowFail: true })
  const nodes = []
  for (const m of xml.matchAll(/<node ([^>]*?)\/?>/g)) {
    const a = (k) => new RegExp(`\\b${k}="([^"]*)"`).exec(m[1])?.[1] ?? ''
    const b = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(a('bounds'))
    if (!b) continue
    const [x1, y1, x2, y2] = b.slice(1, 5).map(Number)
    nodes.push({ text: a('text'), desc: a('content-desc'), id: a('resource-id'), pkg: a('package'), cx: Math.round((x1 + x2) / 2), cy: Math.round((y1 + y2) / 2), area: (x2 - x1) * (y2 - y1) })
  }
  return nodes
}

export const tapAt = (n) => adb(['shell', 'input', 'tap', String(n.cx), String(n.cy)])

const PERMISSION_UI = /permissioncontroller|GrantPermissionsActivity/

/**
 * A permission dialog on the screen now, or null: { app (the words naming who asks), text }. Android's dialog names the
 * asking app in bold at its head ("Allow <app> to take pictures and record video?").
 */
export function permissionDialog() {
  if (!PERMISSION_UI.test(windowInFront())) return null
  const nodes = screenNodes()
  const text = nodes.map((n) => n.text).filter(Boolean).join(' | ')
  return { text, ours: /Interesting Rocks/i.test(text) }
}

/**
 * Drives the system camera that the app's "Take a photo" opened: answers the camera app's OWN first-run permission dialogs
 * (they ask for the camera app, not for ours; each is noted), presses the shutter, then the confirmation ("done"). Fails if a
 * dialog names our app. Returns { camera: the camera's package/activity, dialogs: [what each dialog said] }.
 */
export async function shootWithSystemCamera() {
  const dialogs = []
  const front = await until('the system camera in front', () => {
    const d = permissionDialog()
    if (d) {
      if (d.ours) throw Object.assign(new Error(`a permission dialog for the app itself: ${d.text}`), { fatal: true })
      dialogs.push(d.text)
      const allow = screenNodes().find((n) => /^(While using the app|Only this time|Allow)$/i.test(n.text))
      if (allow) tapAt(allow)
      return null
    }
    const w = windowInFront()
    return /camera/i.test(w) && !/interestingrocks/.test(w) ? w : null
  }, { timeoutMs: 45_000, everyMs: 700 }).catch((e) => {
    throw e.fatal ? e : new Error(`${e.message} (in front: ${windowInFront()})`)
  })
  const shutter = await until('the camera\'s shutter', () => screenNodes().find((n) => /shutter_button$/.test(n.id)) ?? null, { timeoutMs: 30_000, everyMs: 700 })
  // The emulated camera needs a moment after opening before a press is taken (its preview starts).
  await until('the camera\'s preview to run', () => /preview|surface|texture/i.test(screenNodes().map((n) => n.id).join(' ')), { timeoutMs: 15_000, everyMs: 500 }).catch(() => undefined)
  tapAt(shutter)
  const done = await until('the camera\'s confirmation (done)', () => {
    const n = screenNodes().find((x) => /done_button$/.test(x.id))
    if (!n) {
      // The press may not have been taken while the preview started: press again.
      const s = screenNodes().find((x) => /shutter_button$/.test(x.id))
      if (s) tapAt(s)
    }
    return n ?? null
  }, { timeoutMs: 30_000, everyMs: 1500 })
  tapAt(done)
  await until('the app back in front', () => windowInFront().includes(APP_ID), { timeoutMs: 30_000, everyMs: 500 })
  return { camera: front, dialogs }
}

/**
 * In the system photo picker that "Choose from phone" opened: waits for it, fails on a permission dialog for our app, and
 * taps the newest photo (the grid's first; the scenario makes its pushed picture the newest). Returns { picker, chosen }.
 */
export async function chooseNewestInPicker() {
  const dialogs = []
  const picker = await until('the system photo picker in front', () => {
    const d = permissionDialog()
    if (d) {
      if (d.ours) throw Object.assign(new Error(`a permission dialog for the app itself: ${d.text}`), { fatal: true })
      dialogs.push(d.text)
      return null
    }
    const w = windowInFront()
    return /photopicker|documentsui|providers\.media/i.test(w) ? w : null
  }, { timeoutMs: 45_000, everyMs: 700 })
  const cell = await until('a photo in the picker', () => screenNodes().find((n) => /^Photo taken on /.test(n.desc)) ?? null, { timeoutMs: 30_000, everyMs: 700 })
  tapAt(cell)
  await until('the app back in front', () => windowInFront().includes(APP_ID), { timeoutMs: 30_000, everyMs: 500 })
  return { picker, chosen: cell.desc, dialogs }
}

/** Rows of the phone's shared pictures (MediaStore): how many there are now (to see that nothing was added). */
export const sharedPictureCount = () => sh('content query --uri content://media/external/images/media --projection _id', { allowFail: true }).split('\n').filter((l) => l.startsWith('Row:')).length

/** Pushes a picture into the phone's Pictures folder as the newest, and has the media store scan it. Returns its path there. */
export async function pushPicture(local, name) {
  const remote = `/sdcard/Pictures/${name}`
  adb(['push', local, remote])
  sh(`touch '${remote}'`)
  sh(`am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d 'file://${remote}'`)
  await until(`${name} in the media store`, () => sh(`content query --uri content://media/external/images/media --projection _display_name --where "_display_name='${name}'"`, { allowFail: true }).includes(name), { timeoutMs: 20_000, everyMs: 500 })
  return remote
}

/** Takes a pushed picture away again, from the folder and from the media store. */
export function removePicture(remote) {
  sh(`rm -f '${remote}'`, { allowFail: true })
  const name = remote.split('/').pop()
  sh(`content delete --uri content://media/external/images/media --where "_display_name='${name}'"`, { allowFail: true })
}
