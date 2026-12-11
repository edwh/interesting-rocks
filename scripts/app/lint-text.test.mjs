import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CATALOGUE_PATH, PRIVACY_PATH, keysUsed, lintCatalogue, lintPrivacy, lintUsage, sentenceCaseErrors } from './lint-text.mjs'

const good = {
  'a.title': 'Places near you',
  'a.body': 'Works without a signal. Open Settings, Places on this phone.',
  'a.credit': 'Map © OpenStreetMap contributors. Contains OS data © Crown copyright and database right.',
  'a.wait': 'Getting the places ready… {pct}%',
  'a.count_one': 'One person could not find it.',
  'a.count_other': '{Count} people could not find it.',
  'a.step_one': '1 mile',
  'a.step_other': '{n} miles',
  'a.cond_one': 'Condition: {label}, from 1 report.',
  'a.cond_other': 'Condition: {label}, from {of} reports.',
  'a.gps': 'You are near the place: {about}, GPS ±{n} m.',
  'a.quote': 'Look up "{text}" as a town or postcode',
  'a.mail': 'First line:\n{link}',
  'dev.db': 'Database file and sync token',
}

function problemsFor(text, key = 'a.x') {
  return lintCatalogue({ [key]: text })
}

test('ST-TLINT-01 a catalogue that keeps every rule passes, and so does the committed one [REQ-15]', () => {
  assert.deepEqual(lintCatalogue(good), [])
  assert.deepEqual(lintCatalogue(JSON.parse(readFileSync(CATALOGUE_PATH, 'utf8'))), [])
})

test('ST-TLINT-02 exclamation marks and emoji are refused [REQ-15]', () => {
  assert.match(problemsFor('Well done!').join(), /exclamation/)
  assert.match(problemsFor('Well done \u{1F389}').join(), /emoji/)
  assert.deepEqual(problemsFor('Map © OpenStreetMap contributors'), [])
})

test('ST-TLINT-03 characters outside the Latin font subset and curly quotes are refused (D-UX-03) [REQ-03]', () => {
  assert.match(problemsFor('Go → north').join(), /U\+2192 is outside/)
  assert.match(problemsFor('Ćwm Idwal').join(), /U\+0106 is outside/)
  assert.match(problemsFor('It’s here').join(), /straight/)
  assert.match(problemsFor('Tab\there').join(), /U\+0009/)
  assert.deepEqual(problemsFor('Costs €5 − or less… “ok”'.replace(/[“”]/g, '"')), [])
})

test('ST-TLINT-04 sentence case: capitals only to start a sentence, for names, I and OK [REQ-15]', () => {
  assert.deepEqual(sentenceCaseErrors('Mark As Visited'), ['As', 'Visited'])
  assert.deepEqual(sentenceCaseErrors('Done. Next one? Yes: Go'), [])
  assert.deepEqual(sentenceCaseErrors('Tap OK when I say, using GPS, Wi-Fi or GeoJSON from Interesting Rocks'), [])
  assert.deepEqual(sentenceCaseErrors('Look up "Angel Of The North" here'), [])
  assert.deepEqual(sentenceCaseErrors('Within {Distance} of {Name}'), [])
  // The contractions of "I" are "I" (review 9); other capitalised contractions are not.
  assert.deepEqual(sentenceCaseErrors("Forget which places I've seen, as I'm done and I'll go"), [])
  assert.deepEqual(sentenceCaseErrors("Then You've gone"), ["You've"])
  assert.match(problemsFor('Your Visited places').join(), /sentence case: Visited/)
  assert.match(problemsFor('See the Map').join(), /sentence case: Map/)
})

test('ST-TLINT-05 American spellings are refused [REQ-15]', () => {
  for (const word of ['color', 'Colors', 'center', 'gray', 'neighbor', 'favorites', 'organize', 'organization'])
    assert.match(problemsFor(`A ${word.toLowerCase()} here`).join(), /British spelling/, word)
  assert.deepEqual(problemsFor('The colour of the centre, grey, a neighbour, favourites, organise'), [])
})

test('ST-TLINT-06 jargon is refused outside the Developer corner; database only as database right [REQ-15]', () => {
  for (const text of ['Saved as a POI', 'Uses the API', 'A geofence is set', 'Your token ran out', 'Sync now', 'Synced', 'The backend is down'])
    assert.match(problemsFor(text).join(), /jargon/, text)
  assert.match(problemsFor('The database is open').join(), /database/)
  assert.deepEqual(problemsFor('Crown copyright and database right'), [])
  assert.deepEqual(problemsFor('Open Database Licence (ODbL)'), [])
  assert.deepEqual(problemsFor('Pointing at a rapid stream'), [])
  assert.deepEqual(problemsFor('Database file and sync token', 'dev.db'), [])
})

test('ST-TLINT-07 text over 240 characters is refused except the privacy notice and the disclosure [REQ-15]', () => {
  const long = 'word '.repeat(60).trim() + '.'
  assert.match(problemsFor(long).join(), /longer than 240/)
  assert.deepEqual(problemsFor(long, 'alerts.disclosure.body'), [])
  assert.deepEqual(problemsFor(long, 'privacy.body'), [])
})

test('ST-TLINT-08 plurals come in pairs with matching values; stray braces are refused [REQ-15]', () => {
  assert.match(lintCatalogue({ 'a.n_one': 'One thing' }).join(), /without its pair a\.n_other/)
  assert.match(lintCatalogue({ 'a.n_other': '{n} things' }).join(), /without its pair a\.n_one/)
  assert.match(lintCatalogue({ 'a.n_one': 'One thing in {place}', 'a.n_other': '{n} things in {town}' }).join(), /values differ/)
  assert.match(lintCatalogue({ 'a.n_one': 'One {a}', 'a.n_other': '{n} {b} {c}' }).join(), /values differ/)
  assert.match(problemsFor('Within {distance of here').join(), /brace/)
  assert.match(problemsFor('').join(), /non-empty/)
})

test('ST-TLINT-09 usage: a used key must exist and every key must be used [REQ-15]', () => {
  const catalogue = { 'a.one': 'One', 'a.two': 'Two', 'a.p_one': 'One', 'a.p_other': '{n}', 'm.1': 'January', 'm.2': 'February' }
  assert.deepEqual([...keysUsed("t('a.one') tn(\"a.p\", n) t(`m.${i}`) // text-keys: a.two")].sort(), ['a.one', 'a.p', 'a.two', 'm.'])
  const ok = new Map([['x.vue', "t('a.one') t('a.two') tn('a.p', 2) t(`m.${month}`)"]])
  assert.deepEqual(lintUsage(catalogue, ok), [])
  const bad = new Map([['x.vue', "t('a.one') t('a.three') tn('a.p', 2) t(`m.${month}`)"]])
  assert.deepEqual(lintUsage(catalogue, bad), ['x.vue: uses the missing key a.three', 'a.two: not used anywhere'])
})

test('ST-TLINT-10 the privacy notice keeps the voice, holds only the owner values and names every service [REQ-14]', () => {
  assert.deepEqual(lintPrivacy(readFileSync(PRIVACY_PATH, 'utf8')), [])
  const ok = 'Run by {owner}. Write to {contact}. postcodes.io, OpenStreetMap, Wikimedia Commons and Geograph.'
  assert.deepEqual(lintPrivacy(ok), [])
  assert.match(lintPrivacy(ok + ' Hello {name}.').join(), /unknown value \{name\}/)
  assert.match(lintPrivacy(ok + ' We sync it!').join(), /exclamation.*jargon/)
  assert.match(lintPrivacy('Run by {owner}.').join(), /must name postcodes\.io/)
})
