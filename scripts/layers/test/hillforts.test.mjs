// How the Atlas of Hillforts' summaries read on a card (scripts/layers/hillforts/words.mjs). The examples are the Atlas's.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { datesOf, kindOf, nameOf, plain, sentences } from '../hillforts/words.mjs'
import { stableId } from '../stable-id.mjs'

test('HF-WORDS-01 the archaeologists\' words and abbreviations become ordinary ones', () => {
  assert.equal(plain('A possible univallate hillfort lying on a ridge at 86m OD between Lodge Farm and Stockhill Farm.'), 'A possible single-banked hillfort lying on a ridge at 86 m above sea level between Lodge Farm and Stockhill Farm.')
  assert.equal(plain('Roughly oval measuring c. 200m N-S by 150m, with internal area 2.5ha.'), 'Roughly oval measuring about 200 m north to south by 150 m, with internal area 2.5 hectares.')
  assert.equal(plain('Fine views N to Mendips, S and W, with Ham Hill 18km to SW.'), 'Fine views north to Mendips, south and west, with Ham Hill 18 km to south-west.')
  assert.equal(plain('Precipitous slopes to the W and N. Rampart surrounds camp.'), 'Precipitous slopes to the west and north. Rampart surrounds camp.')
  assert.equal(plain('Mulivallate fort; ditches on N.W. side. N precipitous, now lost at 340m O.D, sloping. Trivallate for the entire circuit.'), 'Many-banked fort; ditches on north-west side. North precipitous, now lost at 340 m above sea level, sloping. Triple-banked for the entire circuit.')
  assert.equal(plain('one of the highest points of the Ridge at 211m ASL. Dominant views to W'), 'one of the highest points of the Ridge at 211 m above sea level. Dominant views to west')
})

test('HF-WORDS-02 references go; people\'s initials and grid references stay as they are', () => {
  assert.equal(plain("interpreted as a 'doubtful' univallate hillfort by Hogg (1975)."), "interpreted as a 'doubtful' single-banked hillfort by Hogg.")
  assert.equal(plain('Directly opposite to Craig-adwy-wynt hillfort (Atlas No.1184) 1.5km away.'), 'Directly opposite to Craig-adwy-wynt hillfort 1.5 km away.')
  assert.equal(plain('trial trenching by W. Ford in the early 1970s'), 'trial trenching by W. Ford in the early 1970s')
})

test('HF-WORDS-03 whole sentences up to the length, an abbreviation is no end, and one long sentence is cut at a word', () => {
  assert.equal(sentences('North of Goleen, Co. Cork. It is a headland. More.', 45), 'North of Goleen, Co. Cork. It is a headland.')
  const long = sentences('word '.repeat(60).trim() + '.', 50)
  assert.ok(long.length <= 50 && long.endsWith('…'))
})

test('HF-WORDS-04 the type, the dates, the name and the id', () => {
  const r = { 'Hillfort Type: Promontory Fort': 'Yes', 'Topographic Position: Coastal Promontory': 'Yes', 'Reliability of Interpretation': 'Unconfirmed', 'Dating Evidence: 800BC - 400BC': 'Yes', 'Dating Evidence: 400BC - AD50': 'Yes', Name: 'Fron Goth Ii' }
  assert.equal(kindOf(r), 'Possible coastal promontory fort')
  assert.equal(datesOf(r), 'Dating evidence: 800 to 400 BC and 400 BC to AD 50.')
  assert.equal(datesOf({}), '')
  assert.equal(nameOf(r), 'Fron Goth II')
  assert.equal(stableId({ src: 'hillforts EN0406; wikidata Q936255' }), 'hf-en0406', 'the Atlas\'s number, whatever Wikidata does')
})
