#!/usr/bin/env node
// Makes the icons the server draws on place pictures: every glyph of the project's own set, white on black, 96 pixels
// square, one under another in icons.png, and icons.json with their names in that order and the layers that use another
// glyph than the one their data names (the same file the app and the website read).
//
//   node scripts/site/place-picture/icons.mjs        (needs the site's packages: npm ci in site/)
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const OUT = join(ROOT, 'server/internal/placepages/assets')
const { chromium } = createRequire(join(process.env.IR_SITE_PACKAGES ?? join(ROOT, 'site'), 'package.json'))('@playwright/test')
const glyphs = JSON.parse(readFileSync(join(ROOT, 'core/src/icons/website-svg.json'), 'utf8'))
const layers = JSON.parse(readFileSync(join(ROOT, 'core/src/icons/layer-glyphs.json'), 'utf8'))
const names = Object.keys(glyphs).sort()
const SIZE = 96

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: SIZE, height: SIZE * names.length } })
await page.setContent(`<style>body{margin:0;background:#000;color:#fff}svg{display:block;width:${SIZE}px;height:${SIZE}px}</style>${names.map((n) => glyphs[n]).join('')}`)
await page.screenshot({ path: join(OUT, 'icons.png') })
await browser.close()
writeFileSync(join(OUT, 'icons.json'), JSON.stringify({ size: SIZE, names, layers }) + '\n')
console.log(`icons: ${names.length} glyphs`)
