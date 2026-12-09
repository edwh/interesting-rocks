// Reads an APK (a zip) without any tool: the central directory, the compression method of each entry, and the
// bytes of one entry. The emulator scripts use it to check what the build packed (testing.md 5).
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'

const EOCD = 0x06054b50
const CEN = 0x02014b50
const LOC = 0x04034b50

/** @returns {Map<string, {name:string, method:number, compressed:number, size:number, offset:number}>} */
export function readCentralDirectory(buf) {
  let i = buf.length - 22
  const stop = Math.max(0, buf.length - 22 - 0xffff)
  while (i >= stop && buf.readUInt32LE(i) !== EOCD) i--
  if (i < stop) throw new Error('not a zip file: no end-of-central-directory record')
  const count = buf.readUInt16LE(i + 10)
  let p = buf.readUInt32LE(i + 16)
  const entries = new Map()
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== CEN) throw new Error('bad central directory entry')
    const method = buf.readUInt16LE(p + 10)
    const compressed = buf.readUInt32LE(p + 20)
    const size = buf.readUInt32LE(p + 24)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const offset = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen)
    entries.set(name, { name, method, compressed, size, offset })
    p += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

export function entryBytes(buf, e) {
  if (buf.readUInt32LE(e.offset) !== LOC) throw new Error(`bad local header for ${e.name}`)
  const start = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28)
  const raw = buf.subarray(start, start + e.compressed)
  if (e.method === 0) return raw
  if (e.method === 8) return inflateRawSync(raw)
  throw new Error(`${e.name}: compression method ${e.method} not supported`)
}

export const sha256 = (b) => createHash('sha256').update(b).digest('hex')

export function openApk(path) {
  const buf = readFileSync(path)
  return { buf, entries: readCentralDirectory(buf), bytes: (e) => entryBytes(buf, e) }
}

/**
 * What a release build allows over plain HTTP. `manifestXml` is the merged or source AndroidManifest, `netConfigs`
 * the network security configs that apply to that build type. Returns a list of problems (empty is good).
 */
export function cleartextProblems(manifestXml, netConfigs) {
  const problems = []
  if (/usesCleartextTraffic\s*=\s*"true"/.test(manifestXml)) problems.push('the manifest sets usesCleartextTraffic="true"')
  if (!/networkSecurityConfig\s*=/.test(manifestXml)) problems.push('the manifest names no networkSecurityConfig, so the platform default applies')
  if (netConfigs.length === 0) problems.push('no network security config was found')
  for (const [name, xml] of netConfigs) {
    const text = xml.replace(/<!--[\s\S]*?-->/g, '')
    if (/cleartextTrafficPermitted\s*=\s*"true"/.test(text)) problems.push(`${name} permits cleartext`)
    if (!/<base-config[^>]*cleartextTrafficPermitted\s*=\s*"false"/.test(text)) problems.push(`${name} has no base-config that forbids cleartext`)
  }
  return problems
}
