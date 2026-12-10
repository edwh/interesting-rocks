import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CATALOGUE, SERVER_TEXT, SERVER_PREFIXES, serverKeys, renderServerText } from './gen-server-text.mjs'

const catalogue = JSON.parse(readFileSync(CATALOGUE, 'utf8'))

test('ST-SERVERTEXT-01 only the mail and page keys are copied, in catalogue order [REQ-07]', () => {
  const keys = serverKeys(catalogue)
  assert.ok(keys.length > 0, 'the server needs at least the sign-in mail')
  for (const k of keys) assert.ok(SERVER_PREFIXES.some((p) => k.startsWith(p)), `${k} should not be copied`)
  assert.ok(keys.includes('mail.signin.subject'))
  assert.ok(keys.includes('mail.signin.body'))
  assert.ok(keys.includes('page.signin.button'))
  assert.ok(keys.includes('photo.reason.blurry'), 'the reject reasons are shared with the photo review page')
  assert.ok(!keys.some((k) => k.startsWith('photo.') && !k.startsWith('photo.reason.')), 'other photo words stay in the app')
  assert.ok(keys.includes('place_mine.reason.exists'), 'the reasons a place is not accepted are shared with the New places review page')
  assert.ok(!keys.some((k) => k.startsWith('place_mine.') && !k.startsWith('place_mine.reason.')), 'other words of a proposal stay in the app')
  assert.ok(keys.includes('comment.reason.personal'), 'the reasons a comment is not used are shared with the comments review page')
  assert.ok(!keys.some((k) => k.startsWith('comment.') && !k.startsWith('comment.reason.')), 'other comment words stay in the app')
  assert.ok(!keys.some((k) => k.startsWith('signin.') || k.startsWith('map.')), 'app words stay in the app')
  const order = Object.keys(catalogue).filter((k) => keys.includes(k))
  assert.deepEqual(keys, order)
})

test('ST-SERVERTEXT-02 the copy is a JSON object of the same strings, two-space indented with a final newline [REQ-07]', () => {
  const out = renderServerText(catalogue)
  assert.ok(out.endsWith('}\n'))
  const parsed = JSON.parse(out)
  for (const k of serverKeys(catalogue)) assert.equal(parsed[k], catalogue[k])
  assert.equal(Object.keys(parsed).length, serverKeys(catalogue).length)
  assert.ok(out.startsWith('{\n  "'))
})

test('ST-SERVERTEXT-03 the copy in the server folder is not stale [REQ-07]', () => {
  const current = readFileSync(SERVER_TEXT, 'utf8')
  assert.equal(current, renderServerText(catalogue), 'run node scripts/app/gen-server-text.mjs')
})

test('ST-SERVERTEXT-04 a changed catalogue text changes the output, so a stale copy is detectable [REQ-07]', () => {
  const changed = { ...catalogue, 'mail.signin.subject': catalogue['mail.signin.subject'] + '!' }
  assert.notEqual(renderServerText(changed), renderServerText(catalogue))
})

test('ST-SERVERTEXT-05 a non-string value is refused [REQ-07]', () => {
  assert.throws(() => renderServerText({ 'mail.x': 3 }), /not a string/)
})
