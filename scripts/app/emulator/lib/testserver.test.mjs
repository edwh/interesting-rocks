// Tests of the emulator scenarios' own test server (testserver.mjs): its settings, and that it never points anywhere
// but this machine in test mode.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TEST_SERVER_PORT, serverEnv } from './testserver.mjs'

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

test('ST-EMSV-02 a port outside 7440 to 7459 is refused [REQ-15]', () => {
  for (const port of [7411, 7439, 7460, 8480]) {
    assert.throws(() => serverEnv({ port, stateDir: '/tmp/x', reviewEmail: 'a@review.invalid' }), /7440 to 7459/)
  }
})
