// A HEIC picture for EM-PHOTO-03, made on this machine with the tools it has: ffmpeg encodes one frame of
// fixtures/photos/upright.png with its HEVC encoder (libx265) into an MP4, and `heicFromMp4` moves that frame into the
// still-image container a phone's camera writes (HEIF, ISO/IEC 23008-12: ftyp heic, a meta box naming one hvc1 item with
// its decoder configuration hvcC and its size ispe, and the frame's bytes in mdat). No HEIF writer is installed here
// (ImageMagick reads HEIC but cannot write it), so the container is written by hand; ImageMagick's reader checks the result.
//
//   node scripts/app/emulator/lib/heic.mjs      writes fixtures/photos/upright.heic (committed, so a run needs no ffmpeg)
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const u32 = (n) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255])
const u16 = (n) => Buffer.from([(n >>> 8) & 255, n & 255])
const box = (type, ...parts) => {
  const body = Buffer.concat(parts)
  return Buffer.concat([u32(8 + body.length), Buffer.from(type, 'latin1'), body])
}
const full = (type, version, flags, ...parts) => box(type, Buffer.from([version, (flags >>> 16) & 255, (flags >>> 8) & 255, flags & 255]), ...parts)

/** The boxes of an ISO BMFF buffer from `start` to `end`: [{ type, start, body, end }]. */
export function boxes(buf, start = 0, end = buf.length) {
  const out = []
  let i = start
  while (i + 8 <= end) {
    const size = buf.readUInt32BE(i)
    const type = buf.toString('latin1', i + 4, i + 8)
    if (size < 8 || i + size > end) throw new Error(`a broken box ${JSON.stringify(type)} at ${i}`)
    out.push({ type, start: i, body: i + 8, end: i + size })
    i += size
  }
  return out
}

/** The first box found by a path of types, e.g. ['moov', 'trak', 'mdia']. Containers with a version/flags header list their offset. */
function find(buf, path, from = 0, to = buf.length) {
  const SKIP = { stsd: 8, meta: 4 } // stsd: version, flags, entry count; meta: version and flags
  const SAMPLE_ENTRY = 78 // a visual sample entry's fixed fields before its child boxes (hvc1, avc1)
  let range = [from, to]
  let hit = null
  for (const type of path) {
    hit = boxes(buf, ...range).find((b) => b.type === type)
    if (!hit) throw new Error(`no ${path.join('/')} box (missing ${type})`)
    const skip = SKIP[type] ?? (type === 'hvc1' ? SAMPLE_ENTRY : 0)
    range = [hit.body + skip, hit.end]
  }
  return hit
}

/** The one sample of an MP4 of one frame: its bytes (length-prefixed NAL units) and the hvcC box whole. */
export function frameOfMp4(mp4) {
  const stbl = ['moov', 'trak', 'mdia', 'minf', 'stbl']
  const hvcC = find(mp4, [...stbl, 'stsd', 'hvc1', 'hvcC'])
  const stsz = find(mp4, [...stbl, 'stsz'])
  const stco = find(mp4, [...stbl, 'stco'])
  const fixed = mp4.readUInt32BE(stsz.body + 4)
  const count = mp4.readUInt32BE(stsz.body + 8)
  if (count !== 1) throw new Error(`the MP4 holds ${count} samples, not one`)
  const size = fixed !== 0 ? fixed : mp4.readUInt32BE(stsz.body + 12)
  if (mp4.readUInt32BE(stco.body + 4) !== 1) throw new Error('the MP4 has more than one chunk')
  const offset = mp4.readUInt32BE(stco.body + 8)
  return { sample: mp4.subarray(offset, offset + size), hvcC: mp4.subarray(hvcC.start, hvcC.end) }
}

/** A HEIC file of one HEVC-coded image: the frame of a one-frame MP4 (hvc1), `width` x `height` pixels. */
export function heicFromMp4(mp4, { width, height }) {
  const { sample, hvcC } = frameOfMp4(mp4)
  const ftyp = box('ftyp', Buffer.from('heic', 'latin1'), u32(0), Buffer.from('mif1heic', 'latin1'))
  const meta = (extentOffset) =>
    full(
      'meta', 0, 0,
      full('hdlr', 0, 0, u32(0), Buffer.from('pict', 'latin1'), u32(0), u32(0), u32(0), Buffer.from([0])),
      full('pitm', 0, 0, u16(1)),
      // offset and length 4 bytes each, no base offset; item 1, data reference 0, one extent
      full('iloc', 0, 0, Buffer.from([0x44, 0x00]), u16(1), u16(1), u16(0), u16(1), u32(extentOffset), u32(sample.length)),
      full('iinf', 0, 0, u16(1), full('infe', 2, 0, u16(1), u16(0), Buffer.from('hvc1', 'latin1'), Buffer.from([0]))),
      box('iprp', box('ipco', hvcC, full('ispe', 0, 0, u32(width), u32(height))), full('ipma', 0, 0, u32(1), u16(1), Buffer.from([2, 0x81, 0x02]))),
    )
  const metaLen = meta(0).length
  const mdatStart = ftyp.length + metaLen
  return Buffer.concat([ftyp, meta(mdatStart + 8), box('mdat', sample)])
}

const here = dirname(fileURLToPath(import.meta.url))
export const HEIC_FIXTURE = join(here, 'fixtures', 'photos', 'upright.heic')

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const png = join(here, 'fixtures', 'photos', 'upright.png')
  const dir = mkdtempSync(join(tmpdir(), 'heic-'))
  try {
    const mp4 = join(dir, 'one.mp4')
    const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', png, '-frames:v', '1', '-c:v', 'libx265', '-pix_fmt', 'yuv420p', '-x265-params', 'log-level=error:keyint=1', '-tag:v', 'hvc1', mp4], { encoding: 'utf8' })
    if (r.status !== 0) throw new Error(`ffmpeg could not encode HEVC: ${r.stderr || r.error}`)
    const size = spawnSync('identify', ['-format', '%w %h', png], { encoding: 'utf8' }).stdout.trim().split(' ').map(Number)
    writeFileSync(HEIC_FIXTURE, heicFromMp4(readFileSync(mp4), { width: size[0], height: size[1] }))
    const check = spawnSync('identify', [HEIC_FIXTURE], { encoding: 'utf8' })
    console.log(check.status === 0 ? `wrote ${HEIC_FIXTURE}: ${check.stdout.trim()}` : `wrote ${HEIC_FIXTURE}, but ImageMagick cannot read it: ${check.stderr.trim()}`)
    if (check.status !== 0) process.exitCode = 1
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
