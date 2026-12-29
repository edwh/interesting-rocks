#!/usr/bin/env node
// Whether the number of places we say there are is still right, wherever we say it (the owner's rule, 29 December 2026: "standard
// rule for releases - check counts. update when 1% or more diff"). The website's own words are worked out from the data; a
// picture and the stores' pages are not, and one said 119,573 when there were 245,148.
//
//   node scripts/app/check-counts.mjs [--live] [--data FILE]
//
// FILE is the data of the release: the app's manifest.json (default mobile/public/data/snapshot/manifest.json) or a layers.json
// with every layer. --live also reads the website and the two stores' pages. Exit 1 when a count is 1% out or more, or when a
// page could not be read or states no count.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
export const LIMIT = 0.01

/** The counts of places a text states: "about 120,000 places", "Over 245,000 interesting places", "All 245,148 places". */
export function countsIn (text) {
  const plain = text.replace(/<[^>]*>/g, ' ').replace(/&[#a-z0-9]+;/gi, "'")
  return [...plain.matchAll(/\b(\d{1,3}(?:,\d{3})+)\s+(?:(?:interesting|odd|other)\s+)*(?:places|corners)\b/gi)].map((m) => Number(m[1].replaceAll(',', '')))
}

/** What to say of one source: ok when every count in it is less than 1% from `places`. */
export function judge (name, counts, places) {
  if (counts.length === 0) return { name, ok: false, say: 'no count found in it' }
  const out = [...new Set(counts)].filter((n) => Math.abs(n - places) / places >= LIMIT)
  const f = (n) => n.toLocaleString('en-GB')
  if (out.length === 0) return { name, ok: true, say: [...new Set(counts)].map(f).join(', ') }
  return { name, ok: false, say: `says ${out.map((n) => `${f(n)} (${(Math.abs(n - places) / places * 100).toFixed(1)}% out)`).join(', ')}: update it to ${f(places)} or thereabouts` }
}

export function placesOf (data) {
  if (data.counts?.places) return data.counts.places
  const layers = Array.isArray(data) ? data : data.layers
  return layers.reduce((n, l) => n + l.count, 0)
}

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8')
const page = async (url) => {
  const r = await fetch(url, { headers: { 'accept-language': 'en-GB' }, signal: AbortSignal.timeout(20_000) })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return r.text()
}

async function main (args) {
  const at = args.indexOf('--data')
  const file = at === -1 ? path.join(ROOT, 'mobile/public/data/snapshot/manifest.json') : path.resolve(args[at + 1])
  const places = placesOf(JSON.parse(fs.readFileSync(file, 'utf8')))
  console.log(`places in this release: ${places.toLocaleString('en-GB')}`)
  const sources = [
    ['the website\'s social card (scripts/app/brand/README.md)', async () => [JSON.parse(read('scripts/app/brand/brand-record.json')).cardPlaces]],
    ['our text for Google Play (store/play/listing.md)', async () => countsIn(read('store/play/listing.md'))],
  ]
  if (args.includes('--live')) {
    const id = JSON.parse(read('mobile/app-identity.json')).appId
    sources.push(
      ['the website', async () => countsIn(await page('https://interesting-rocks.org/'))],
      ['the Google Play page', async () => countsIn((await page(`https://play.google.com/store/apps/details?id=${id}&hl=en_GB&gl=GB`)))],
      ['the App Store page', async () => countsIn(JSON.parse(await page(`https://itunes.apple.com/lookup?bundleId=${id}&country=gb`)).results[0].description)],
    )
  }
  const said = await Promise.all(sources.map(async ([name, counts]) => {
    try { return judge(name, await counts(), places) } catch (e) { return { name, ok: false, say: `could not be read (${e.message})` } }
  }))
  for (const s of said) console.log(`${s.ok ? 'ok    ' : 'UPDATE'} ${s.name}: ${s.say}`)
  return said.every((s) => s.ok) ? 0 : 1
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2))
