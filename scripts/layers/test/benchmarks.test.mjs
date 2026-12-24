// How Ordnance Survey's bench mark descriptions read on a card (scripts/layers/benchmarks/words.mjs).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readable, title, year } from '../benchmarks/words.mjs'

test('BM-WORDS-01 abbreviations are spelt out, in ordinary case, with metres written as such', () => {
  assert.equal(readable('NBM WALL NE SIDE RD SW FACE 11M SE METH CH'), 'New bench mark wall north-east side road south-west face 11 m south-east Methodist church')
  assert.equal(readable('MS W SIDE RD 23M NE JUNC'), 'Milestone west side road 23 m north-east junction')
  assert.equal(readable('FL BR S3044 BLDG S ANG SW FACE'), 'Flush bracket S3044 building south corner south-west face', 'a bracket keeps its number')
})

test('BM-WORDS-02 "ST" before a church is Saint, with the name, however long; the S of an apostrophe is not south', () => {
  assert.equal(readable('ST STEPHENS CH NE ANG E FACE'), 'St Stephens church north-east corner east face')
  assert.equal(readable('ST JOHN THE BAPTIST CH NW ANG'), 'St John the Baptist church north-west corner')
  assert.equal(readable("ST MAGNUS'S CH S FACE"), "St Magnus's church south face")
  assert.match(readable('ST MARYS RC CHAP S SIDE'), /^St Marys Roman Catholic chapel/)
  assert.doesNotMatch(readable('FL BR 0825 S ST THOMAS S CH E FACE'), /[\u0000-\u001f]/, 'no marker is left behind')
})

test('BM-WORDS-03 place names and years', () => {
  assert.equal(title('BOLTON BY BOWLAND'), 'Bolton by Bowland')
  assert.equal(year('1957'), '1957')
  assert.equal(year(' '), '')
  assert.equal(year('Q96'), '')
})
