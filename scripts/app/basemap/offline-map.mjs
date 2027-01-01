#!/usr/bin/env node
// Puts the offline map into the app and checks it. The map is about 300 MB, too big for git, so the repository holds
// only its pin (offline-map.json: version, sizes and hashes). The pieces come from the folder of the app's data address,
// or from OFFLINE_MAP_FROM (a folder or an address), unless the right ones are already there.
//
//   node scripts/app/basemap/offline-map.mjs           fetch if needed, then check every byte
//   node scripts/app/basemap/offline-map.mjs --pin     write the pin from the map that build-offline.sh just made
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PIN = path.join(HERE, 'offline-map.json')
const OUT = path.join(HERE, '..', '..', '..', 'mobile', 'public', 'offline-map')
const FROM = 'https://interesting-rocks.org/data/offline-map/'

export const pieceName = (archive, n) => `${archive}-${String(n).padStart(3, '0')}.mappart`
export const fileNames = (pin) => ['map.json', ...['base', 'detail'].flatMap((a) => Array.from({ length: pin[a].pieces }, (_, n) => pieceName(a, n)))]

/** What is wrong with a map against its pin, in words. `read` gives a file's bytes, or null when it is not there. */
export function mapProblems(pin, read) {
  const problems = []
  const info = read('map.json')
  if (info === null) return ['map.json is not there']
  if (JSON.stringify(JSON.parse(info.toString('utf8'))) !== JSON.stringify(pin)) problems.push('map.json is not the pinned one')
  for (const a of ['base', 'detail']) {
    const hash = crypto.createHash('sha256')
    let bytes = 0
    for (let n = 0; n < pin[a].pieces; n++) {
      const b = read(pieceName(a, n))
      if (b === null) {
        problems.push(`${pieceName(a, n)} is not there`)
        break
      }
      hash.update(b)
      bytes += b.length
    }
    if (bytes !== pin[a].bytes) problems.push(`${a} is ${bytes} bytes, not ${pin[a].bytes}`)
    else if (hash.digest('hex') !== pin[a].sha256) problems.push(`${a} has the wrong SHA-256`)
  }
  return problems
}

const readFrom = (dir) => (n) => {
  const f = path.join(dir, n)
  return fs.existsSync(f) ? fs.readFileSync(f) : null
}

async function fetchAll(pin, from) {
  fs.rmSync(OUT, { recursive: true, force: true })
  fs.mkdirSync(OUT, { recursive: true })
  const names = fileNames(pin)
  const remote = /^https?:/.test(from)
  const base = remote ? new URL(`${pin.version}/`, from) : null
  const worker = async () => {
    for (let n = names.shift(); n !== undefined; n = names.shift()) {
      if (!remote) {
        fs.copyFileSync(path.join(from, n), path.join(OUT, n))
        continue
      }
      const res = await fetch(new URL(n, base))
      if (!res.ok) throw new Error(`${res.url}: ${res.status}`)
      fs.writeFileSync(path.join(OUT, n), Buffer.from(await res.arrayBuffer()))
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))
}

async function main() {
  if (process.argv[2] === '--pin') {
    const info = JSON.parse(fs.readFileSync(path.join(OUT, 'map.json'), 'utf8'))
    fs.writeFileSync(PIN, `${JSON.stringify(info, null, 1)}\n`)
  }
  const pin = JSON.parse(fs.readFileSync(PIN, 'utf8'))
  let problems = mapProblems(pin, readFrom(OUT))
  if (problems.length > 0 && process.argv[2] !== '--pin') {
    const from = process.env.OFFLINE_MAP_FROM || FROM
    console.log(`fetching the offline map ${pin.version} from ${from}`)
    await fetchAll(pin, from)
    problems = mapProblems(pin, readFrom(OUT))
  }
  for (const p of problems) console.error(`FAIL ${p}`)
  if (problems.length > 0) process.exit(1)
  console.log(`offline map ok: ${pin.version}, ${((pin.base.bytes + pin.detail.bytes) / 1e6).toFixed(1)} MB in ${fileNames(pin).length} files`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
