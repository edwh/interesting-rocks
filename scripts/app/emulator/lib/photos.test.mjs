// Tests of the photo scenarios' own judgements (photos.mjs): which way up a picture is, and what a JPEG's segments are.
// Synthetic grids and bytes only; the real pictures are judged on the emulator (EM-PHOTO-01 to 03).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { boxes, frameOfMp4 } from './heic.mjs'
import { HEIC_FIXTURE } from './heic.mjs'
import { centroid, jpegSegments, judgeUpright, metadataMarkers } from './photos.mjs'

const W = [255, 255, 255]
const ROOF = [160, 114, 103]
const DOOR = [120, 80, 155]
const SKY = [58, 123, 213]
const GRASS = [46, 139, 58]
const RED = [220, 30, 30]
const YELLOW = [250, 210, 40]

/** A grid of `h` rows of `w` cells, filled by f(x, y). */
const grid = (w, h, f) => Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => f(x, y)))
const turn = (g) => g[0].map((_, x) => g.map((row) => row[x]).reverse()) // a quarter turn clockwise
const half = (g) => g.map((row) => [...row].reverse()).reverse()

const house = grid(10, 10, (x, y) => (y === 3 && x > 2 && x < 8 ? ROOF : y === 7 && x === 5 ? DOOR : W))
const fixture = grid(12, 9, (x, y) => (y === 0 && x === 0 ? RED : y === 0 && x === 11 ? YELLOW : y < 4 ? SKY : GRASS))

test('ST-EMPHOTO-01 the camera scene is upright when the door is below the roof, turned after a quarter or half turn, unknown without them [REQ-22]', () => {
  assert.equal(judgeUpright(house, 'camera').verdict, 'upright')
  assert.equal(judgeUpright(turn(house), 'camera').verdict, 'turned')
  assert.equal(judgeUpright(half(house), 'camera').verdict, 'turned')
  assert.equal(judgeUpright(grid(4, 4, () => W), 'camera').verdict, 'unknown')
})

test('ST-EMPHOTO-02 the fixture picture is upright only with sky above grass, red top left and yellow top right [REQ-22]', () => {
  assert.equal(judgeUpright(fixture, 'fixture').verdict, 'upright')
  assert.equal(judgeUpright(turn(fixture), 'fixture').verdict, 'turned')
  assert.equal(judgeUpright(half(fixture), 'fixture').verdict, 'turned')
  assert.equal(judgeUpright(fixture.map((row) => [...row].reverse()), 'fixture').verdict, 'turned') // a mirror image
  assert.deepEqual(centroid(grid(2, 2, () => W), () => false), null)
})

test('ST-EMPHOTO-03 a JPEG\'s segments and size are read, and metadata segments named; anything else is no JPEG [REQ-22][REQ-14]', () => {
  const seg = (m, data) => [0xff, m, (data.length + 2) >> 8, (data.length + 2) & 255, ...data]
  const sof = seg(0xc0, [8, 0x05, 0xdc, 0x07, 0xd0, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1])
  const plain = Buffer.from([0xff, 0xd8, ...seg(0xe0, [0x4a, 0x46, 0x49, 0x46, 0]), ...sof, ...seg(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0]), 0x12, 0xff, 0xd9])
  const withExif = Buffer.from([0xff, 0xd8, ...seg(0xe1, [0x45, 0x78, 0x69, 0x66, 0, 0]), ...seg(0xfe, [0x41]), ...sof, ...seg(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0]), 0xff, 0xd9])
  assert.deepEqual(jpegSegments(plain), { jpeg: true, markers: ['e0', 'c0', 'da'], width: 2000, height: 1500 })
  assert.deepEqual(metadataMarkers(jpegSegments(plain).markers), [])
  assert.deepEqual(metadataMarkers(jpegSegments(withExif).markers), ['e1', 'fe'])
  assert.equal(jpegSegments(Buffer.from('not a jpeg')).jpeg, false)
})

test('ST-EMPHOTO-04 the HEIC fixture is a HEIF still image: ftyp heic, a meta box, the frame in mdat [REQ-22]', () => {
  const heic = readFileSync(HEIC_FIXTURE)
  const top = boxes(heic).map((b) => b.type)
  assert.deepEqual(top, ['ftyp', 'meta', 'mdat'])
  assert.equal(heic.toString('latin1', 8, 12), 'heic')
  assert.throws(() => frameOfMp4(heic), /no moov/)
})
