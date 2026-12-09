// After `nuxt generate`: the page not found is written out in full as 404.html, which the web server sends with a 404 status
// (Nuxt's own 404.html is only a shell that draws the page in the browser). The page is made at /not-found/ and moved.
import { cpSync, existsSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const site = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = process.env.SITE_OUT_DIR ? join(site, process.env.SITE_OUT_DIR, 'public') : join(site, '.output', 'public')
const made = join(out, 'not-found', 'index.html')
if (!existsSync(made)) throw new Error(`after-generate: ${made} was not made`)
cpSync(made, join(out, '404.html'))
rmSync(join(out, 'not-found'), { recursive: true, force: true })
console.log('after-generate: 404.html written')
