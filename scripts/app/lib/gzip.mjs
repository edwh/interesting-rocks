// Gzip that gives the same bytes on every machine (data.md 4.3): level 9, then the header is rewritten: the MTIME
// bytes (4 to 7) are zero and the OS byte (9) is 255, so the Windows and Linux builds of zlib cannot differ.
// Node writes no file-name field, which is checked by `checkGzipHeader`.
import zlib from 'node:zlib'

export function gzipDeterministic(buf) {
  const out = Buffer.from(zlib.gzipSync(buf, { level: 9 }))
  out.fill(0, 4, 8)
  out[9] = 255
  return out
}

export function gunzip(buf) {
  return zlib.gunzipSync(buf)
}

/** Null when the header is the one `gzipDeterministic` writes, else a sentence saying what differs. */
export function checkGzipHeader(buf) {
  if (buf.length < 18 || buf[0] !== 0x1f || buf[1] !== 0x8b || buf[2] !== 8) return 'not a gzip file'
  if ((buf[3] & 0x08) !== 0) return 'the header carries a file name'
  if (buf.readUInt32LE(4) !== 0) return 'the header carries a modification time'
  if (buf[9] !== 255) return `the operating-system byte is ${buf[9]}, not 255`
  return null
}
