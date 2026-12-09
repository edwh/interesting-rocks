#!/usr/bin/env node
// Checks the committed overview basemap against its pin (data.md 12.2). No dependencies. It fails when the file's size
// or SHA-256 differ from basemap.json, the magic is not "PMTiles", the version is not 3, the tile type is not MVT, the
// zoom range is not 0 to 9, or the size is outside 5 to 7 MB. The app runs the same header rules on the bytes it loads
// (data.md 12.3); the offsets are those of the PMTiles v3 header of 127 bytes.
//
//   node scripts/app/basemap/check.mjs [FILE]
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const MIN_BYTES = 5e6
export const MAX_BYTES = 7e6
const TILE_TYPE_MVT = 1

/** Reads the fields of the 127-byte header that the rules use. */
export function readHeader(bytes) {
  if (bytes.length < 127) return null
  return {
    magic: bytes.subarray(0, 7).toString('latin1'),
    version: bytes[7],
    tileType: bytes[99],
    minZoom: bytes[100],
    maxZoom: bytes[101],
    bbox: [bytes.readInt32LE(102) / 1e7, bytes.readInt32LE(106) / 1e7, bytes.readInt32LE(110) / 1e7, bytes.readInt32LE(114) / 1e7],
    tileEntries: Number(bytes.readBigUInt64LE(80)),
  }
}

/** @returns {string[]} what is wrong, in words; empty when the file is the pinned one */
export function checkBasemap(file = path.join(HERE, readPin().file), pin = readPin()) {
  const problems = []
  let bytes
  try {
    bytes = fs.readFileSync(file)
  } catch (e) {
    return [`cannot read ${file}: ${e.message}`]
  }
  if (bytes.length < MIN_BYTES || bytes.length > MAX_BYTES) problems.push(`the size ${bytes.length} is outside 5 to 7 MB`)
  if (bytes.length !== pin.bytes) problems.push(`the size is ${bytes.length}, basemap.json says ${pin.bytes}`)
  const sha = crypto.createHash('sha256').update(bytes).digest('hex')
  if (sha !== pin.sha256) problems.push(`the SHA-256 is ${sha}, basemap.json says ${pin.sha256}`)
  const h = readHeader(bytes)
  if (!h) return [...problems, 'the file is shorter than a PMTiles header']
  if (h.magic !== 'PMTiles') problems.push(`the magic is ${JSON.stringify(h.magic)}, not "PMTiles"`)
  if (h.version !== 3) problems.push(`the PMTiles version is ${h.version}, not 3`)
  if (h.tileType !== TILE_TYPE_MVT) problems.push(`the tile type is ${h.tileType}, not 1 (MVT)`)
  if (h.minZoom !== pin.minZoom || h.maxZoom !== pin.maxZoom || h.minZoom !== 0 || h.maxZoom !== 9) problems.push(`the zoom range is ${h.minZoom} to ${h.maxZoom}, not 0 to 9`)
  return problems
}

export function readPin() {
  return JSON.parse(fs.readFileSync(path.join(HERE, 'basemap.json'), 'utf8'))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = checkBasemap(process.argv[2])
  if (problems.length) {
    for (const p of problems) console.error(`FAIL ${p}`)
    process.exit(1)
  }
  const pin = readPin()
  console.log(`overview basemap ok: ${pin.file}, ${pin.bytes} bytes, zoom ${pin.minZoom} to ${pin.maxZoom}, Protomaps ${pin.protomapsVersion}, build ${pin.build}`)
}
