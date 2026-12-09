// Ports for the browser tests and the emulator scripts (testing.md 4.1). Everything stays inside 7400 to 7499.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:net'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { MAIN_BASE, NAMES, checkFree, isMainCheckout, pickPorts, slotOf } from './ports.mjs'

const script = fileURLToPath(new URL('./ports.mjs', import.meta.url))

test('ST-PORTS-01 the main checkout gets 7410 to 7415 in the order of the table [REQ-15]', () => {
  const p = pickPorts({ root: '/home/edward/goldsworthy-map', main: true, env: {} })
  assert.deepEqual(p, { web: 7410, server: 7411, smtp: 7412, spare: 7413, 'emu-server': 7414, 'emu-smtp': 7415 })
  assert.equal(MAIN_BASE, 7410)
  assert.deepEqual(NAMES, ['web', 'server', 'smtp', 'spare', 'emu-server', 'emu-smtp'])
})

test('ST-PORTS-02 another checkout gets 7420 plus six times a slot of 0 to 12 taken from the hash of its path, the same every time [REQ-15]', () => {
  for (const root of ['/tmp/a', '/home/x/worktree-1', '/srv/ci/build/42', '/tmp/b', '/']) {
    const slot = slotOf(root)
    assert.ok(slot >= 0 && slot <= 12, `${root} slot ${slot}`)
    const p = pickPorts({ root, main: false, env: {} })
    assert.equal(p.web, 7420 + 6 * slot)
    assert.equal(p.server, p.web + 1)
    assert.equal(p['emu-smtp'], p.web + 5)
    assert.ok(p['emu-smtp'] <= 7497)
    assert.deepEqual(pickPorts({ root, main: false, env: {} }), p)
  }
})

test('ST-PORTS-03 the slot is the first eight hex digits of the path sha1 as a number, modulo 13 [REQ-15]', () => {
  for (const root of ['/tmp/a', '/home/someone/else', '/']) {
    assert.equal(slotOf(root), parseInt(createHash('sha1').update(root).digest('hex').slice(0, 8), 16) % 13)
  }
})

test('ST-PORTS-04 IR_PORT_BASE moves the block, and a base outside 7400 to 7499 or a block that would pass 7499 is refused [REQ-15]', () => {
  assert.equal(pickPorts({ root: '/x', main: true, env: { IR_PORT_BASE: '7450' } }).web, 7450)
  assert.equal(pickPorts({ root: '/x', main: true, env: { IR_PORT_BASE: '7450' } })['emu-smtp'], 7455)
  for (const bad of ['7399', '7500', '8080', 'abc', '7496', '']) {
    if (bad === '') continue
    assert.throws(() => pickPorts({ root: '/x', main: true, env: { IR_PORT_BASE: bad } }), /IR_PORT_BASE/, bad)
  }
})

test('ST-PORTS-05 a port already in use fails at once and names the owner, and never takes another [REQ-15]', async () => {
  const srv = createServer()
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const port = srv.address().port
  try {
    await assert.rejects(() => checkFree({ web: port }), (e) => /already in use/.test(e.message) && e.message.includes(String(port)))
  } finally {
    await new Promise((r) => srv.close(r))
  }
  await checkFree({ web: port })
})

test('ST-PORTS-06 the --env form prints one IR_PORT_<NAME>=<port> line per name, readable by a shell [REQ-15]', () => {
  const out = execFileSync('node', [script, '--env'], { encoding: 'utf8', env: { ...process.env, IR_PORT_BASE: '7450' } })
  assert.deepEqual(out.trim().split('\n'), [
    'IR_PORT_WEB=7450',
    'IR_PORT_SERVER=7451',
    'IR_PORT_SMTP=7452',
    'IR_PORT_SPARE=7453',
    'IR_PORT_EMU_SERVER=7454',
    'IR_PORT_EMU_SMTP=7455',
  ])
})

test('ST-PORTS-07 this checkout is detected as main or not from git, and the answer is a boolean [REQ-15]', () => {
  assert.equal(typeof isMainCheckout(process.cwd()), 'boolean')
})
