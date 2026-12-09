#!/usr/bin/env node
// Renders the server's mails with sample values and photographs them in headless Chromium, light and dark, at the
// widths people read mail at. For looking at, and it reports any width at which a mail scrolls sideways.
//
//   node scripts/app/mail-preview.mjs [outDir]     default build/mail-preview
//
// Needs go and a Chromium (CHROME, else google-chrome). DISPLAY is emptied: nothing opens a window.
// Writes <name>.html and <name>.txt (name: signin, review, delete) and <name>-<width>-<light|dark>.png.

import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const out = resolve(process.argv[2] ?? join(ROOT, 'build', 'mail-preview'))
const chrome = process.env.CHROME ?? 'google-chrome'
const env = { ...process.env, DISPLAY: '' }
const NAMES = ['signin', 'review', 'delete']
const WIDTHS = [320, 390, 700]

mkdirSync(out, { recursive: true })
execFileSync('go', ['test', './internal/mail', '-run', 'TestMailPreview', '-count=1'], {
  cwd: join(ROOT, 'server'), env: { ...env, MAIL_PREVIEW_DIR: out }, stdio: 'inherit',
})

function shoot(args) {
  return execFileSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

// The mail is shown in an iframe of exactly the width under test, because a headless window is never narrower than
// about 500 px: the iframe is what the mail's media queries and wrapping see. The window is wider; the picture is
// cropped to the mail when ImageMagick is there.
const HAS_CONVERT = (() => { try { execFileSync('convert', ['-version'], { stdio: 'ignore' }); return true } catch { return false } })()
const frame = (file, width, height, probe) => `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#888"><iframe id="f" src="file://${file}" width="${width}" height="${height}" style="border:0;display:block;background:#fff"></iframe>` +
  (probe ? `<script>f.onload = () => { const d = f.contentDocument.documentElement; document.title = d.scrollWidth + 'x' + Math.ceil(Math.max(...[...f.contentDocument.body.querySelectorAll('*')].map((e) => e.getBoundingClientRect().bottom))) + 'x' + matchMedia('(prefers-color-scheme: dark)').matches }</script>` : '')

let sideways = 0
for (const name of NAMES) {
  const file = join(out, `${name}.html`)
  const wrapper = join(out, `${name}.frame.html`)
  for (const dark of [false, true]) {
    const scheme = dark ? 'dark' : 'light'
    const flags = dark ? ['--blink-settings=preferredColorScheme=0'] : [] // Chromium: 0 is dark, no setting is light
    for (const width of WIDTHS) {
      writeFileSync(wrapper, frame(file, width, 10, true))
      const dom = shoot([...flags, '--dump-dom', '--virtual-time-budget=2000', `--window-size=${Math.max(width, 520)},800`, `file://${wrapper}`])
      const m = /<title>(\d+)x(\d+)x(true|false)<\/title>/.exec(dom)
      if (!m) throw new Error(`no measurement for ${name} ${scheme} ${width}`)
      const [sw, sh, isDark] = [Number(m[1]), Number(m[2]), m[3] === 'true']
      if (isDark !== dark) throw new Error(`asked for ${scheme} but the page sees prefers-color-scheme dark=${isDark}`)
      if (sw > width) { sideways++; console.error(`SIDEWAYS: ${name} ${scheme} at ${width}px is ${sw}px wide`) }
      const png = join(out, `${name}-${width}-${scheme}.png`)
      writeFileSync(wrapper, frame(file, width, sh, false))
      shoot([...flags, `--screenshot=${png}`, '--virtual-time-budget=2000', `--window-size=${Math.max(width, 520)},${sh + 150}`, `file://${wrapper}`]) // the window has a toolbar of about 90 px that the page does not get
      if (HAS_CONVERT) execFileSync('convert', [png, '-crop', `${width}x${sh}+0+0`, '+repage', png])
    }
    rmSync(wrapper, { force: true })
  }
}
console.log(sideways ? `${sideways} sideways scroll(s)` : `no mail scrolls sideways at ${WIDTHS.join(', ')} px; pictures in ${out}`)
process.exit(sideways ? 1 : 0)
