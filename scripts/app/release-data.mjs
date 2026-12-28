#!/usr/bin/env node
// The place data of a release (docs/app/society-data.md). It holds the Milestone Society's records, which are not in the
// repository, so a build made from the repository alone would lose them without a word: this is what stops it.
//
//   node scripts/app/release-data.mjs check [DIR]      the data in DIR (default: what the app's build carries,
//                                                      mobile/public/data/snapshot) has every layer of the last release,
//                                                      none a fifth smaller. scripts/app/release-aab.sh runs it, and
//                                                      CircleCI before an iPhone build is uploaded.
//   node scripts/app/release-data.mjs fetch VERSION [--from URL]
//                                                      brings data built elsewhere into build/app-data/data and the
//                                                      app's snapshot folder, checked byte for byte. CircleCI has no
//                                                      other way to it. URL (default https://interesting-rocks.org/data/)
//                                                      must hold manifest-VERSION.json and the two files it names.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyOutput } from './lib/verify.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SNAPSHOT = path.join(ROOT, 'mobile/public/data/snapshot')
const VERSION = /^\d{4}-\d{2}-\d{2}\.\d+\.[0-9a-f]{8}$/

/** What is wrong with a release's data, one line each; empty when it may go out. */
export function problemsOf (manifest, baseline) {
  const now = new Map(manifest.layers.map((l) => [l.key, l.count]))
  return Object.entries(baseline.layers).flatMap(([key, was]) => {
    const n = now.get(key)
    if (n === undefined) return [`the layer ${key} (${was.places} places) is not in it`]
    return n < was.places * 0.8 ? [`the layer ${key} has ${n} places, ${was.places} in the last release`] : []
  })
}

/** Downloads the data of `version` into `out` and checks it as the build does. Returns its manifest. */
export async function fetchData (version, from, out) {
  if (!VERSION.test(version)) throw new Error(`${JSON.stringify(version)} is not a data version, such as 2026-12-28.6.0a1b2c3d`)
  const base = from.endsWith('/') ? from : `${from}/`
  const get = async (name) => {
    const r = await fetch(new URL(name, base))
    if (!r.ok) throw new Error(`${new URL(name, base)}: HTTP ${r.status}`)
    return Buffer.from(await r.arrayBuffer())
  }
  fs.rmSync(out, { recursive: true, force: true })
  fs.mkdirSync(out, { recursive: true })
  const text = await get(`manifest-${version}.json`)
  const manifest = JSON.parse(text.toString('utf8'))
  if (manifest.dataVersion !== version) throw new Error(`the manifest is of ${manifest.dataVersion}, not ${version}`)
  fs.writeFileSync(path.join(out, 'manifest.json'), text)
  for (const file of [manifest.db.file, manifest.points.file]) {
    if (path.basename(file) !== file) throw new Error(`the manifest names ${file}`)
    fs.writeFileSync(path.join(out, file), await get(file))
  }
  // the content hash in the version is worked out again from the places themselves
  const bad = verifyOutput(out)
  if (bad.length) throw new Error(bad.map((b) => `${b.rule}: ${b.message}`).join('\n'))
  return manifest
}

const say = (m) => `data ${m.dataVersion}: ${m.counts.places} places in ${m.counts.layers} layers`

async function main ([command, arg, ...rest]) {
  if (command === 'check') {
    const dir = arg ?? SNAPSHOT
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
    const bad = problemsOf(manifest, JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/app/baseline-society.json'), 'utf8')))
    if (bad.length === 0) return console.log(`release data: ${say(manifest)}, nothing of the last release missing`)
    console.error(`release data: ${say(manifest)}, which is not all a release carries:\n  ${bad.join('\n  ')}\nThe Milestone Society's records are not in the repository: see docs/app/society-data.md.`)
    process.exitCode = 1
  } else if (command === 'fetch' && arg !== undefined && (rest.length === 0 || (rest.length === 2 && rest[0] === '--from'))) {
    const out = path.join(ROOT, 'build/app-data/data')
    const manifest = await fetchData(arg, rest[1] ?? 'https://interesting-rocks.org/data/', out)
    fs.rmSync(SNAPSHOT, { recursive: true, force: true })
    fs.cpSync(out, SNAPSHOT, { recursive: true })
    console.log(`release data: fetched and checked ${say(manifest)}`)
  } else {
    console.error('usage: release-data.mjs check [DIR] | fetch VERSION [--from URL]')
    process.exitCode = 2
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(`release data: ${e.message}`)
    process.exitCode = 1
  })
}
