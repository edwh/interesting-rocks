// The icons and store pictures made from the owner's logo by make-icons.py (README.md in this folder): every output is
// there at exactly its size, the build tool's default art is gone, and a changed source or script without regenerated
// outputs fails.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '../../..')
const RES = path.join(ROOT, 'mobile/android/app/src/main/res')
const DENSITIES = { mdpi: [48, 108], hdpi: [72, 162], xhdpi: [96, 216], xxhdpi: [144, 324], xxxhdpi: [192, 432] }
const read = (p) => fs.readFileSync(p)
const sha = (p) => createHash('sha256').update(read(p)).digest('hex')

/** Decodes an 8-bit, non-interlaced PNG to { width, height, channels, data } (no dependencies). */
function decodePng(file) {
  const buf = read(file)
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${file} is not a PNG`)
  let pos = 8
  let ihdr
  const idat = []
  let hasTrns = false
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString('latin1', pos + 4, pos + 8)
    const body = buf.subarray(pos + 8, pos + 8 + len)
    if (type === 'IHDR') ihdr = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], colour: body[9], interlace: body[12] }
    if (type === 'IDAT') idat.push(body)
    if (type === 'tRNS') hasTrns = true
    pos += 12 + len
  }
  const { width, height, depth, colour, interlace } = ihdr
  assert.equal(depth, 8, `${file}: 8 bits per channel expected`)
  assert.equal(interlace, 0)
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colour]
  const raw = zlib.inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const out = Buffer.alloc(height * stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[y * stride + x - channels] : 0
      const b = y > 0 ? out[(y - 1) * stride + x] : 0
      const c = x >= channels && y > 0 ? out[(y - 1) * stride + x - channels] : 0
      let v = line[x]
      if (filter === 1) v += a
      else if (filter === 2) v += b
      else if (filter === 3) v += (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      out[y * stride + x] = v & 255
    }
  }
  return { width, height, channels, colour, hasTrns, data: out }
}

const hasAlphaChannel = (png) => png.colour === 4 || png.colour === 6 || png.hasTrns

/** The flat cream of the logo's background: the adaptive icon's background colour. */
function creamOf() {
  const xml = fs.readFileSync(path.join(RES, 'values/ic_launcher_background.xml'), 'utf8')
  const hex = /name="ic_launcher_background">#([0-9A-Fa-f]{6})</.exec(xml)?.[1]
  assert.ok(hex, 'the adaptive icon background colour is a flat #RRGGBB')
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))
}
// The emblem's dark green (the rocks), and the old badge's green and frame gold (the first logo, replaced): the old
// badge was a dark green square with a gold frame near its edge, so a full square with green or gold at its edge is it.
const EMBLEM_GREEN = [0x12, 0x35, 0x24]
const near = (data, i, c, d) => Math.hypot(data[i] - c[0], data[i + 1] - c[1], data[i + 2] - c[2]) < d

/** Shares of a decoded picture's opaque pixels: near the cream, near the emblem's green; and the opaque pixels of its
 * outer band (the outer `band` share of each side) that are not the cream. */
function colourShares(png, band = 0) {
  const cream = creamOf()
  let opaque = 0
  let c = 0
  let g = 0
  let edgeInk = 0
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const i = (y * png.width + x) * png.channels
      if (png.channels === 4 && png.data[i + 3] < 250) continue
      opaque++
      if (near(png.data, i, cream, 14)) c++
      else if (x < png.width * band || x >= png.width * (1 - band) || y < png.height * band || y >= png.height * (1 - band)) edgeInk++
      if (near(png.data, i, EMBLEM_GREEN, 40)) g++
    }
  }
  return { opaque, cream: c / opaque, green: g / opaque, edgeInk }
}

test('ST-BRAND-01 every output exists at exactly the stated pixel size', () => {
  const sizes = {
    'store/play/icon-512.png': [512, 512],
    'store/ios/icon-1024.png': [1024, 1024],
    'store/play/feature-1024x500.png': [1024, 500],
  }
  for (const [name, [leg, lay]] of Object.entries(DENSITIES)) {
    for (const f of ['ic_launcher', 'ic_launcher_round']) sizes[`mobile/android/app/src/main/res/mipmap-${name}/${f}.png`] = [leg, leg]
    for (const f of ['ic_launcher_foreground', 'ic_launcher_monochrome']) sizes[`mobile/android/app/src/main/res/mipmap-${name}/${f}.png`] = [lay, lay]
  }
  for (const [file, [w, h]] of Object.entries(sizes)) {
    const abs = path.join(ROOT, file)
    assert.ok(fs.existsSync(abs), `${file} is missing`)
    const png = decodePng(abs)
    assert.deepEqual([png.width, png.height], [w, h], `${file} is ${png.width}x${png.height}, wanted ${w}x${h}`)
  }
})

test('ST-BRAND-02 the Play icon is under 1 MB; the iOS icon, the Play icon and the feature graphic have no transparency', () => {
  assert.ok(fs.statSync(path.join(ROOT, 'store/play/icon-512.png')).size < 1024 * 1024)
  for (const f of ['store/play/icon-512.png', 'store/ios/icon-1024.png', 'store/play/feature-1024x500.png']) {
    const png = decodePng(path.join(ROOT, f))
    assert.ok(!hasAlphaChannel(png), `${f} has an alpha channel`)
  }
  // a full square: the four corners are the flat cream, not white (the supplied picture's corners) nor the old badge
  const cream = creamOf()
  for (const [f, s] of [['store/play/icon-512.png', 512], ['store/ios/icon-1024.png', 1024]]) {
    const p = decodePng(path.join(ROOT, f))
    for (const [x, y] of [[0, 0], [s - 1, 0], [0, s - 1], [s - 1, s - 1]]) {
      const i = (y * s + x) * p.channels
      for (let k = 0; k < 3; k++) assert.ok(Math.abs(p.data[i + k] - cream[k]) <= 2, `${f}: corner ${x},${y} is not the cream`)
    }
  }
})

test('ST-BRAND-03 the full squares and the legacy launcher icons are mostly the cream with the emblem\'s green in them, and nothing of the old badge (its green ground, its gold frame) is left', () => {
  // the Play and iPhone icons: the emblem spans about four fifths of the width, the outer band is cream all round
  for (const f of ['store/play/icon-512.png', 'store/ios/icon-1024.png']) {
    const png = decodePng(path.join(ROOT, f))
    const s = colourShares(png, 0.05)
    assert.ok(s.cream > 0.5, `${f}: only ${Math.round(100 * s.cream)}% of it is the cream`)
    assert.ok(s.green > 0.15, `${f}: only ${Math.round(100 * s.green)}% of it is the emblem's green`)
    assert.equal(s.edgeInk, 0, `${f}: there is ink at the edge of the square (the old frame?)`)
    const cream = creamOf()
    let x0 = png.width
    let x1 = 0
    for (let y = 0; y < png.height; y++) {
      for (let x = 0; x < png.width; x++) {
        if (!near(png.data, (y * png.width + x) * png.channels, cream, 40)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x) }
      }
    }
    const span = (x1 - x0 + 1) / png.width
    assert.ok(span > 0.74 && span < 0.86, `${f}: the emblem spans ${Math.round(100 * span)}% of the width, about 80% wanted`)
  }
  // the legacy icons (before Android 8): the adaptive composition masked, the cream round the emblem
  for (const [name, [leg]] of Object.entries(DENSITIES)) {
    for (const f of ['ic_launcher', 'ic_launcher_round']) {
      const png = decodePng(path.join(RES, `mipmap-${name}`, `${f}.png`))
      assert.equal(png.channels, 4)
      const s = colourShares(png)
      assert.ok(s.opaque > leg * leg * 0.6, `${name}/${f} is mostly transparent`)
      assert.ok(s.cream > 0.4, `${name}/${f}: only ${Math.round(100 * s.cream)}% of it is the cream`)
      assert.ok(s.green > 0.15, `${name}/${f}: only ${Math.round(100 * s.green)}% of it is the emblem's green`)
    }
  }
  // the source is the simpler logo; the first one is gone
  assert.ok(fs.existsSync(path.join(HERE, 'logo-simple-source.jpg')))
  assert.ok(!fs.existsSync(path.join(HERE, 'logo-source.jpg')), 'the first logo (the badge) is still in the folder')
})

test('ST-BRAND-04 the adaptive icon files name layers that exist, the background is a flat colour, and the foreground and the themed layer have something in them', () => {
  for (const f of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
    const xml = fs.readFileSync(path.join(RES, 'mipmap-anydpi-v26', f), 'utf8')
    const refs = [...xml.matchAll(/android:drawable="@(\w+)\/(\w+)"/g)].map((m) => [m[1], m[2]])
    assert.deepEqual(refs.map((r) => r[1]), ['ic_launcher_background', 'ic_launcher_foreground', 'ic_launcher_monochrome'], f)
    for (const [kind, name] of refs) {
      if (kind === 'color') {
        assert.match(fs.readFileSync(path.join(RES, 'values/ic_launcher_background.xml'), 'utf8'), new RegExp(`name="${name}"`))
      } else {
        assert.equal(kind, 'mipmap')
        for (const d of Object.keys(DENSITIES)) assert.ok(fs.existsSync(path.join(RES, `mipmap-${d}`, `${name}.png`)), `${name} in ${d}`)
      }
    }
  }
  for (const f of ['ic_launcher_foreground', 'ic_launcher_monochrome']) {
    const png = decodePng(path.join(RES, 'mipmap-xxxhdpi', `${f}.png`))
    let ink = 0
    let outerInk = 0
    for (let y = 0; y < 432; y++) {
      for (let x = 0; x < 432; x++) {
        if (png.data[(y * 432 + x) * 4 + 3] > 128) {
          ink++
          if (x < 432 / 108 * 14 || x >= 432 / 108 * 94 || y < 432 / 108 * 14 || y >= 432 / 108 * 94) outerInk++
        }
      }
    }
    assert.ok(ink > 432 * 432 * 0.04, `${f} has hardly any ink`)
    assert.ok(outerInk === 0, `${f} has ink in the outer 14 units of the 108 canvas (a mask would cut it)`)
  }
  // the themed layer is white on transparent
  const mono = decodePng(path.join(RES, 'mipmap-xxxhdpi/ic_launcher_monochrome.png'))
  for (let i = 0; i < mono.data.length; i += 4) {
    if (mono.data[i + 3] > 0) assert.deepEqual([mono.data[i], mono.data[i + 1], mono.data[i + 2]], [255, 255, 255])
  }
})

test('ST-BRAND-05 the splash screen is the flat cream with the icon, its system bars have dark icons, and none of the build tool\'s default art is left', () => {
  const styles = fs.readFileSync(path.join(RES, 'values/styles.xml'), 'utf8')
  assert.match(styles, /windowSplashScreenBackground">@color\/ic_launcher_background</)
  assert.match(styles, /windowSplashScreenAnimatedIcon">@drawable\/splash_icon</)
  assert.match(styles, /android:windowBackground">@drawable\/splash</)
  // the cream is light, so the status bar and the navigation bar over it have dark icons while the splash shows
  const launch = /<style name="AppTheme\.NoActionBarLaunch"[^>]*>([\s\S]*?)<\/style>/.exec(styles)?.[1] ?? ''
  assert.match(launch, /name="android:windowLightStatusBar"[^>]*>true</)
  assert.match(launch, /name="android:windowLightNavigationBar"[^>]*>true</)
  const splash = fs.readFileSync(path.join(RES, 'drawable/splash.xml'), 'utf8')
  assert.match(splash, /@color\/ic_launcher_background/)
  assert.match(splash, /@drawable\/splash_icon/)
  assert.ok(fs.existsSync(path.join(RES, 'drawable-nodpi/splash_emblem.png')))
  // the default art: Capacitor's splash pictures, and the vector launcher background and foreground (teal grid, android robot)
  for (const stale of [
    'drawable/splash.png', 'drawable/ic_launcher_background.xml', 'drawable-v24/ic_launcher_foreground.xml',
    ...['land', 'port'].flatMap((o) => Object.keys(DENSITIES).map((d) => `drawable-${o}-${d}/splash.png`)),
  ]) assert.ok(!fs.existsSync(path.join(RES, stale)), `${stale} is the default art and must not be there`)
  // every picture and drawable of the app is one of ours
  const known = new Set([
    'splash_emblem.png', 'splash.xml', 'splash_icon.xml',
    'ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png', 'ic_launcher_monochrome.png', 'ic_launcher.xml', 'ic_launcher_round.xml',
  ])
  for (const dir of fs.readdirSync(RES).filter((d) => /^(drawable|mipmap)/.test(d))) {
    for (const f of fs.readdirSync(path.join(RES, dir))) assert.ok(known.has(f), `${dir}/${f} is not part of the icon set`)
  }
  assert.equal(fs.readFileSync(path.join(RES, 'values/ic_launcher_background.xml'), 'utf8').includes('#FFFFFF'), false)
  const cream = creamOf()
  assert.ok(cream.every((v) => v > 220) && cream[0] > cream[2], 'the adaptive background is the light warm cream')
})

test('ST-BRAND-08 the iPhone app: its icon is the App Store icon, its launch screen is the flat cream with the emblem, and Capacitor\'s default art is gone [REQ-20]', () => {
  const IOS = path.join(ROOT, 'mobile/ios/App/App')
  const icons = path.join(IOS, 'Assets.xcassets/AppIcon.appiconset')
  const iconSet = JSON.parse(fs.readFileSync(path.join(icons, 'Contents.json'), 'utf8'))
  // one 1024 picture serves every size (Xcode 14 and later make the rest from it)
  assert.deepEqual(iconSet.images.map((i) => [i.idiom, i.platform, i.size, i.filename]), [['universal', 'ios', '1024x1024', 'AppIcon-512@2x.png']])
  const icon = path.join(icons, 'AppIcon-512@2x.png')
  assert.equal(sha(icon), sha(path.join(ROOT, 'store/ios/icon-1024.png')), 'the app icon is the App Store icon')
  assert.ok(!hasAlphaChannel(decodePng(icon)), 'the iPhone icon has no transparency (App Store Connect refuses one)')
  assert.deepEqual(fs.readdirSync(icons).sort(), ['AppIcon-512@2x.png', 'Contents.json'])

  const splashDir = path.join(IOS, 'Assets.xcassets/Splash.imageset')
  const splashSet = JSON.parse(fs.readFileSync(path.join(splashDir, 'Contents.json'), 'utf8'))
  assert.deepEqual(splashSet.images.map((i) => [i.idiom, i.filename, i.scale]), [['universal', 'splash-2732x2732.png', undefined]])
  assert.deepEqual(fs.readdirSync(splashDir).sort(), ['Contents.json', 'splash-2732x2732.png'], 'Capacitor\'s default splash pictures are gone')
  const splash = decodePng(path.join(splashDir, 'splash-2732x2732.png'))
  assert.deepEqual([splash.width, splash.height], [2732, 2732])
  assert.ok(!hasAlphaChannel(splash))
  const cream = creamOf()
  const px = (x, y) => [0, 1, 2].map((k) => splash.data[(y * 2732 + x) * splash.channels + k])
  const isCream = (c) => c.every((v, k) => Math.abs(v - cream[k]) <= 3)
  // the corners and the edges of the narrowest screen's visible middle (a 9:19.5 phone shows the middle 46%) are the
  // cream, and the emblem is in the middle, inside that band
  for (const [x, y] of [[0, 0], [2731, 0], [0, 2731], [2731, 2731], [1366, 0], [1366, 2731], [740, 1366], [1992, 1366]]) {
    assert.ok(isCream(px(x, y)), `the launch picture at ${x},${y} is not the cream`)
  }
  let ink = 0
  for (let y = 1000; y < 1732; y += 4) for (let x = 1000; x < 1732; x += 4) if (!isCream(px(x, y))) ink++
  assert.ok(ink > 1000, 'the emblem is in the middle of the launch picture')

  // the launch screen's own colour, behind the picture, is the same cream (no flash on a screen of another shape)
  const board = fs.readFileSync(path.join(IOS, 'Base.lproj/LaunchScreen.storyboard'), 'utf8')
  const colour = /<color key="backgroundColor" red="([\d.]+)" green="([\d.]+)" blue="([\d.]+)" alpha="1" colorSpace="custom" customColorSpace="sRGB"\/>/.exec(board)
  assert.ok(colour, 'the launch screen has an sRGB background colour')
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(Number(colour[k + 1]) * 255 - cream[k]) <= 1, 'the launch screen colour is the cream')
  assert.match(board, /image="Splash"/)
  assert.doesNotMatch(board, /systemBackgroundColor/)
})

function jpegSize(file) {
  const b = read(file)
  assert.equal(b.readUInt16BE(0), 0xffd8, `${file} is not a JPEG`)
  let pos = 2
  while (pos < b.length) {
    assert.equal(b[pos], 0xff)
    const marker = b[pos + 1]
    const len = b.readUInt16BE(pos + 2)
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [b.readUInt16BE(pos + 7), b.readUInt16BE(pos + 5)]
    pos += 2 + len
  }
  throw new Error('no size in ' + file)
}

test('ST-BRAND-07 the website\'s favicons, touch icon, social card and header mark, and the app\'s own copy of the icon, are made at their sizes', () => {
  const site = (f) => path.join(ROOT, 'site/public', f)
  for (const [f, s] of [['favicon-32.png', 32], ['favicon-192.png', 192], ['apple-touch-icon.png', 180], ['images/logo-mark.png', 96]]) {
    const png = decodePng(site(f))
    assert.deepEqual([png.width, png.height], [s, s], f)
  }
  assert.ok(!hasAlphaChannel(decodePng(site('apple-touch-icon.png'))), 'the touch icon has no transparency')
  assert.deepEqual(jpegSize(site('images/og.jpg')), [1200, 630])
  const icon = decodePng(path.join(ROOT, 'mobile/app/assets/brand/icon-192.png'))
  assert.deepEqual([icon.width, icon.height], [192, 192])
  assert.match(fs.readFileSync(site('favicon.svg'), 'utf8'), /^<svg[^>]*>.*<image /s)
})

test('ST-BRAND-06the record of the source\'s and the script\'s hashes matches, so a changed source or script without regenerated outputs fails', () => {
  const rec = JSON.parse(fs.readFileSync(path.join(HERE, 'brand-record.json'), 'utf8'))
  assert.equal(rec.source.sha256, sha(path.join(ROOT, rec.source.file)), 'the logo source changed: run make-icons.py again')
  for (const [file, hash] of Object.entries(rec.scripts)) assert.equal(hash, sha(path.join(ROOT, file)), `${file} changed: run make-icons.py again`)
  for (const [file, hash] of Object.entries(rec.outputs)) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), `${file} is missing`)
    assert.equal(hash, sha(path.join(ROOT, file)), `${file} is not what make-icons.py made: run it again`)
  }
  assert.ok(Object.keys(rec.outputs).length >= 25, 'the record lists the outputs')
})
