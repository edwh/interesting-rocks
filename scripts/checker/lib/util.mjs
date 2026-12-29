// Small helpers shared by the checker's modules. Node built-ins only.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

/** Great-circle distance in metres between two [lat, lon] pairs (the same formula as scripts/build-layers.mjs). */
export function metres(a, b) {
  const R = 6371000
  const toRad = (x) => (x * Math.PI) / 180
  const dLat = toRad(b[0] - a[0])
  const dLon = toRad(b[1] - a[1])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

/** A copy of a JSON value with every object's keys in sorted order, so the same value always gives the same text. */
export function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys)
  if (v && typeof v === 'object') {
    const out = {}
    for (const k of Object.keys(v).sort()) if (v[k] !== undefined) out[k] = sortKeys(v[k])
    return out
  }
  return v
}

/** Canonical JSON text: sorted keys, one-space indent, a final line feed. */
export const canonicalJson = (v) => JSON.stringify(sortKeys(v), null, 1) + '\n'

export const readJson = (file, fallback) => {
  if (fallback !== undefined && !fs.existsSync(file)) return fallback
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.part`
  fs.writeFileSync(tmp, canonicalJson(value))
  fs.renameSync(tmp, file)
}

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex')
export const fileHash = (file) => (fs.existsSync(file) ? sha256(fs.readFileSync(file)) : null)

/** Copy a file, making its folder first. Never a link: the copy may be written to without touching the original. */
export function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.copyFileSync(from, to)
}

/** Bytes used by a folder and everything in it (links are not followed). */
export function folderBytes(dir) {
  if (!fs.existsSync(dir)) return 0
  let n = 0
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) n += folderBytes(p)
    else if (e.isFile()) n += fs.lstatSync(p).size
  }
  return n
}

/** The clock: CHECKER_NOW (an ISO time, for tests) or the real time. Only the CLI reads it; modules take `now`. */
export const clockNow = (env = process.env) => (env.CHECKER_NOW ? new Date(env.CHECKER_NOW) : new Date())

/** A run's name from its start time, in UTC: 2026-12-09-0312. */
export const runName = (d) => d.toISOString().slice(0, 16).replace('T', '-').replace(':', '')

export const DAY_MS = 86400000

/**
 * Runs a command's main promise and sets the exit code from it. Node ends quietly, with code 0, when nothing is left to wait for
 * although the promise never settled: that is said, and is a failure.
 */
export function mustFinish(promise) {
  let done = false
  process.on('exit', (code) => {
    if (done || code) return // a code was set on purpose: stopped by a signal
    console.error('ended before it had finished: it was waiting for something that never came')
    process.exitCode = 1
  })
  return promise.then((code) => { done = true; process.exitCode = code }, (e) => { done = true; console.error(e.stack || String(e)); process.exitCode = 1 })
}
