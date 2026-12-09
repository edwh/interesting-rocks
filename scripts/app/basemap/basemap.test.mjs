import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { checkBasemap, readHeader, readPin } from './check.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.join(HERE, '../../../build/app-data/test/basemap-test')
const pin = readPin()
const good = path.join(HERE, pin.file)

fs.rmSync(OUT, { recursive: true, force: true })
fs.mkdirSync(OUT, { recursive: true })
after(() => fs.rmSync(OUT, { recursive: true, force: true }))

/** A copy of the committed file with `change(bytes)` applied; returns the problems check.mjs finds. */
let serial = 0
function checkChanged(change, cut) {
  const bytes = Buffer.from(fs.readFileSync(good))
  change?.(bytes)
  const file = path.join(OUT, `copy-${serial++}.pmtiles`)
  fs.writeFileSync(file, cut === undefined ? bytes : bytes.subarray(0, cut))
  return checkBasemap(file)
}

describe('overview basemap check', () => {
  test('DB-BASEMAP-01 the committed file passes: pinned size and hash, PMTiles v3, MVT, zoom 0 to 9, 5 to 7 MB [REQ-06]', () => {
    assert.deepEqual(checkBasemap(), [])
    const h = readHeader(fs.readFileSync(good))
    assert.deepEqual({ magic: h.magic, version: h.version, tileType: h.tileType, minZoom: h.minZoom, maxZoom: h.maxZoom, tileEntries: h.tileEntries }, { magic: 'PMTiles', version: 3, tileType: 1, minZoom: 0, maxZoom: 9, tileEntries: pin.tileEntries })
    assert.deepEqual(h.bbox, pin.bbox)
    assert.equal(fs.statSync(good).size, 6005057)
  })

  test('DB-BASEMAP-02 one changed byte in the tile data is caught by the hash [REQ-06]', () => {
    const problems = checkChanged((b) => (b[b.length - 100] ^= 1))
    assert.equal(problems.length, 1)
    assert.match(problems[0], /SHA-256/)
  })

  test('DB-BASEMAP-03 a wrong magic, version, tile type or zoom range is each named [REQ-06]', () => {
    assert.ok(checkChanged((b) => (b[0] = 0x58)).some((p) => /magic/.test(p)))
    assert.ok(checkChanged((b) => (b[7] = 2)).some((p) => /version is 2/.test(p)))
    assert.ok(checkChanged((b) => (b[99] = 2)).some((p) => /tile type is 2/.test(p)))
    assert.ok(checkChanged((b) => (b[101] = 8)).some((p) => /zoom range is 0 to 8/.test(p)))
    assert.ok(checkChanged((b) => (b[100] = 1)).some((p) => /zoom range is 1 to 9/.test(p)))
  })

  test('DB-BASEMAP-04 a file of the wrong size, a short file and a missing file are refused [REQ-06]', () => {
    assert.ok(checkChanged(undefined, 4_000_000).some((p) => /outside 5 to 7 MB/.test(p)))
    assert.ok(checkChanged(undefined, 6_000_000).some((p) => /basemap.json says/.test(p)))
    assert.ok(checkChanged(undefined, 100).some((p) => /shorter than a PMTiles header/.test(p)))
    assert.ok(checkBasemap(path.join(OUT, 'absent.pmtiles')).some((p) => /cannot read/.test(p)))
  })

  test('DB-BASEMAP-05 the command line exits 0 on the committed file and 1 on a damaged one [REQ-06]', () => {
    const run = (...a) => spawnSync(process.execPath, [path.join(HERE, 'check.mjs'), ...a], { encoding: 'utf8' })
    assert.equal(run().status, 0)
    const bad = path.join(OUT, 'bad.pmtiles')
    const bytes = Buffer.from(fs.readFileSync(good))
    bytes[5000] ^= 1
    fs.writeFileSync(bad, bytes)
    const r = run(bad)
    assert.equal(r.status, 1)
    assert.match(r.stderr, /^FAIL the SHA-256/)
  })

  test('DB-BASEMAP-06 the pin matches the README and the layers the design lists [REQ-13]', () => {
    assert.deepEqual(pin.remainingLayers, ['boundaries', 'buildings', 'earth', 'landcover', 'places', 'roads', 'water'])
    assert.deepEqual(pin.droppedLayers, ['landuse', 'pois'])
    const readme = fs.readFileSync(path.join(HERE, 'README.md'), 'utf8')
    for (const must of [pin.sha256, pin.file, 'OpenStreetMap', 'Open Database Licence', '8 December 2026', pin.protomapsVersion]) assert.ok(readme.includes(must), `README mentions ${must}`)
  })
})
