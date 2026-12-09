// Renders a page with headless Chromium: node render-feature.mjs INPUT.html OUTPUT.png [WIDTH HEIGHT]
// (1024 by 500 for the Play feature graphic unless told otherwise; 1200 by 630 for the site's social card).
// Playwright is the project's own, from mobile/node_modules (nothing is installed); no display is used.
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(resolve(here, '../../../mobile/package.json'))
const { chromium } = require('@playwright/test')

const [input, output, w = '1024', h = '500'] = process.argv.slice(2)
if (!input || !output) throw new Error('usage: render-feature.mjs INPUT.html OUTPUT.png [WIDTH HEIGHT]')
const width = Number(w)
const height = Number(h)
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
  await page.goto(pathToFileURL(resolve(input)).href)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForFunction(() => document.fonts.check('600 40px Newsreader') && [...document.images].every((i) => i.complete))
  await page.screenshot({ path: resolve(output), clip: { x: 0, y: 0, width, height } })
} finally {
  await browser.close()
}
