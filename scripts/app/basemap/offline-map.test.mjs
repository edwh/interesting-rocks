// The check that an app build carries the pinned offline map, whole (offline-map.mjs).
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { test } from 'node:test'
import { fileNames, mapProblems } from './offline-map.mjs'

const files = { 'base-000.mappart': Buffer.from('abcd'), 'base-001.mappart': Buffer.from('ef'), 'detail-000.mappart': Buffer.from('xyz') }
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex')
const pin = { version: '20270101', pieceBytes: 4, base: { bytes: 6, pieces: 2, sha256: sha('abcdef') }, detail: { bytes: 3, pieces: 1, sha256: sha('xyz') } }
const read = (o = {}) => (n) => (n in o ? o[n] : n === 'map.json' ? Buffer.from(JSON.stringify(pin)) : (files[n] ?? null))

test('ST-OFFMAP-01 the pinned map passes, and its files are named in order [REQ-06]', () => {
  assert.deepEqual(mapProblems(pin, read()), [])
  assert.deepEqual(fileNames(pin), ['map.json', 'base-000.mappart', 'base-001.mappart', 'detail-000.mappart'])
})

test('ST-OFFMAP-02 a missing, short, changed or other map is said in words [REQ-06]', () => {
  assert.match(mapProblems(pin, () => null)[0], /map.json is not there/)
  assert.match(mapProblems(pin, read({ 'base-001.mappart': null })).join(), /base-001.mappart is not there/)
  assert.match(mapProblems(pin, read({ 'base-001.mappart': Buffer.from('e') })).join(), /base is 5 bytes, not 6/)
  assert.match(mapProblems(pin, read({ 'detail-000.mappart': Buffer.from('xyy') })).join(), /detail has the wrong SHA-256/)
  assert.match(mapProblems(pin, read({ 'map.json': Buffer.from('{"version":"old"}') })).join(), /not the pinned one/)
})
