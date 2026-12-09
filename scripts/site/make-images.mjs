// Makes the site's favicons and its social-card picture from the project's own icon drawings (core/src/icons) and
// the app's colours and fonts. Run it by hand when the drawings change: node scripts/site/make-images.mjs
// It writes into site/public (favicon.svg, favicon-32.png, favicon-192.png, apple-touch-icon.png, images/og.jpg),
// which are committed. Headless Chromium only; the DISPLAY variable is emptied.
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const site = join(repo, 'site')
const { chromium } = createRequire(join(site, 'package.json'))('@playwright/test')

const tokens = JSON.parse(readFileSync(join(repo, 'mobile/app/assets/tokens.json'), 'utf8')).themes.light
const glyphs = JSON.parse(readFileSync(join(repo, 'core/src/icons/website-svg.json'), 'utf8'))
const layers = JSON.parse(readFileSync(join(repo, 'data/layers.json'), 'utf8'))
const total = layers.reduce((n, l) => n + l.count, 0)
const inner = (name) => glyphs[name].replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')

// the mark: the cairn drawing in white on the app's sand colour
const mark = (size, round) => {
  const cut = tokens.sand
  const g = inner('cairn').replaceAll('currentColor', '#ffffff').replaceAll('var(--c, #000)', cut)
  const bg = round ? `<circle cx="12" cy="12" r="12" fill="${cut}"/>` : `<rect width="24" height="24" fill="${cut}"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}">${bg}<g transform="translate(4 4) scale(1.3333)">${g}</g></svg>`
}

const out = (...p) => join(site, 'public', ...p)
mkdirSync(out('images'), { recursive: true })
writeFileSync(out('favicon.svg'), mark(32, true))

const browser = await chromium.launch({ env: { ...process.env, DISPLAY: '' } })
const shoot = async (html, w, h, file, type = 'png') => {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 })
  // a file, so that the fonts and pictures beside it can be read (a page set from a string cannot open files)
  const f = join(mkdtempSync(join(tmpdir(), 'site-img-')), 'page.html')
  writeFileSync(f, html)
  await page.goto('file://' + f, { waitUntil: 'load' })
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: file, type, ...(type === 'jpeg' ? { quality: 88 } : { omitBackground: true }) })
  await page.close()
}
const icon = (px, round) => `<body style="margin:0;background:transparent">${mark(px, round)}</body>`
await shoot(icon(32, true), 32, 32, out('favicon-32.png'))
await shoot(icon(192, true), 192, 192, out('favicon-192.png'))
await shoot(icon(180, false), 180, 180, out('apple-touch-icon.png'))

// the social card
const fonts = join(site, 'public', 'fonts')
const font = (family, file, weight) => `@font-face{font-family:'${family}';src:url('file://${join(fonts, file)}');font-weight:${weight}}`
const img = (n) => `file://${join(site, 'public/images', n)}`
const card = `<style>
${font('Newsreader', 'newsreader-latin-opsz-normal.woff2', '200 800')}
${font('IBM Plex Sans', 'ibm-plex-sans-latin-400-normal.woff2', 400)}
*{box-sizing:border-box}
body{margin:0;width:1200px;height:630px;background:${tokens.bg};color:${tokens.ink};font-family:'IBM Plex Sans',sans-serif;position:relative;overflow:hidden}
.t{position:absolute;left:72px;top:150px;width:600px}
.t h1{font:600 92px/1 'Newsreader',serif;margin:0 0 26px;letter-spacing:-.01em}
.t p{font-size:30px;line-height:1.4;color:${tokens.muted};margin:0}
.m{position:absolute;left:72px;top:64px;display:flex;align-items:center;gap:14px;font:600 30px 'Newsreader',serif}
.p{position:absolute;border:8px solid ${tokens.ink};border-radius:40px;overflow:hidden;background:${tokens.ink};box-shadow:0 20px 50px rgba(0,0,0,.3)}
.p img{display:block;width:100%}
.band{position:absolute;left:0;right:0;bottom:0;height:18px;background:${tokens.sand}}
</style>
<body>
<div class="m">${mark(56, true)}</div>
<div class="t"><h1>Interesting Rocks</h1><p>${total.toLocaleString('en-GB')} odd corners of Britain on a map that works with no signal. The Android app is coming soon.</p></div>
<div class="p" style="left:730px;top:70px;width:230px;transform:rotate(-3deg)"><img src="${img('app-map.webp')}"></div>
<div class="p" style="left:930px;top:130px;width:230px;transform:rotate(3deg)"><img src="${img('app-card.webp')}"></div>
<div class="band"></div></body>`
await shoot(card, 1200, 630, out('images', 'og.jpg'), 'jpeg')
await browser.close()
console.log('images written to site/public')
