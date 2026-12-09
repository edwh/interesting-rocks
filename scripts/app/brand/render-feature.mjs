// Renders the Play feature graphic: node render-feature.mjs INPUT.html OUTPUT.png (1024 by 500, headless Chromium, no display).
// Playwright is the project's own, from mobile/node_modules (nothing is installed).
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(resolve(here, '../../../mobile/package.json'))
const { chromium } = require('@playwright/test')

const [input, output] = process.argv.slice(2)
if (!input || !output) throw new Error('usage: render-feature.mjs INPUT.html OUTPUT.png')
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 500 }, deviceScaleFactor: 1 })
  await page.goto(pathToFileURL(resolve(input)).href)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForFunction(() => document.fonts.check("600 40px Newsreader") && [...document.images].every((i) => i.complete))
  await page.screenshot({ path: resolve(output), clip: { x: 0, y: 0, width: 1024, height: 500 } })
} finally {
  await browser.close()
}
