// Tests of the emulator scenarios' own test server (testserver.mjs): its settings, and that it never points anywhere
// but this machine in test mode.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TEST_SERVER_PORT, serverEnv, serverFiles } from './testserver.mjs'

test('ST-EMSV-01 the scenarios\' server runs in test mode on this machine\'s loopback, with the store reviewer named and mail kept as files [REQ-15]', () => {
  const env = serverEnv({ port: 7456, stateDir: '/tmp/x', reviewEmail: 'emulator.store.reviewer.account@review.invalid' })
  assert.equal(env.ROCKS_ENV, 'test')
  assert.equal(env.LISTEN, '127.0.0.1:7456')
  assert.equal(env.STATE_DIR, '/tmp/x')
  assert.equal(env.MAIL_OUTBOX_DIR, '/tmp/x/outbox')
  assert.equal(env.REVIEW_EMAIL, 'emulator.store.reviewer.account@review.invalid')
  assert.equal(env.ROCKS_TEST_UNLIMITED, '1')
  assert.equal(env.SMTP_ADDR, '')
  assert.equal(TEST_SERVER_PORT, 7456)
})

test('ST-EMSV-03 photos, adding places and comments are on, mail links name the address the emulator reaches, photos kept in the run\'s own folder, with a reviewer and a contact address that are never real [REQ-15]', () => {
  const env = serverEnv({ port: 7456, stateDir: '/tmp/x', reviewEmail: 'emulator.store.reviewer.account@review.invalid' })
  assert.equal(env.PHOTOS_ENABLED, '1')
  assert.equal(env.PLACES_ENABLED, '1')
  assert.equal(env.COMMENTS_ENABLED, '1')
  assert.equal(env.PUBLIC_URL, 'http://10.0.2.2:7456')
  assert.equal(env.PHOTO_DIR, '/tmp/x/photos')
  assert.match(env.REVIEWER_EMAILS, /@example\.invalid$/)
  assert.match(env.OWNER_CONTACT_EMAIL, /@example\.invalid$/)
  assert.notEqual(env.REVIEWER_EMAILS, env.REVIEW_EMAIL)
  assert.deepEqual(serverFiles('/tmp/x'), { db: '/tmp/x/rocks.db', photos: '/tmp/x/photos/files' })
})

test('ST-EMSV-02 a port outside 7440 to 7459 is refused [REQ-15]', () => {
  for (const port of [7411, 7439, 7460, 8480]) {
    assert.throws(() => serverEnv({ port, stateDir: '/tmp/x', reviewEmail: 'a@review.invalid' }), /7440 to 7459/)
  }
})
