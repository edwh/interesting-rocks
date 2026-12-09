// ST-PIC-nn: the little picture host the emulator scenarios serve from this machine (10.0.2.2 on the phone).
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { startPicServer } from './picserver.mjs'

function root() {
  const dir = mkdtempSync(join(tmpdir(), 'pics-'))
  mkdirSync(join(dir, 'data', 'photos', 'geograph'), { recursive: true })
  writeFileSync(join(dir, 'data', 'photos', 'geograph', '1.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]))
  writeFileSync(join(dir, 'secret.txt'), 'no')
  return dir
}

test('ST-PIC-01 it serves a file under the folder as an image, answers 404 for the rest, and logs every request [REQ-12]', async () => {
  const s = await startPicServer({ root: root(), port: 0 })
  try {
    const ok = await fetch(`http://127.0.0.1:${s.port}/data/photos/geograph/1.jpg`, { headers: { 'user-agent': 'InterestingRocks/test' } })
    assert.equal(ok.status, 200)
    assert.equal(ok.headers.get('content-type'), 'image/jpeg')
    assert.equal((await ok.arrayBuffer()).byteLength, 7)
    assert.equal((await fetch(`http://127.0.0.1:${s.port}/data/photos/geograph/none.jpg`)).status, 404)
    assert.deepEqual(s.requests.map((r) => [r.path, r.status]), [['/data/photos/geograph/1.jpg', 200], ['/data/photos/geograph/none.jpg', 404]])
    assert.equal(s.requests[0].userAgent, 'InterestingRocks/test')
  } finally {
    await s.close()
  }
})

test('ST-PIC-02 a path that climbs out of the folder is refused, and a file that is not an image type is not served [REQ-12]', async () => {
  const s = await startPicServer({ root: root(), port: 0 })
  try {
    const climb = await fetch(`http://127.0.0.1:${s.port}/%2e%2e/secret.txt`)
    assert.equal(climb.status, 404)
    assert.equal((await fetch(`http://127.0.0.1:${s.port}/secret.txt`)).status, 404)
  } finally {
    await s.close()
  }
})

test('ST-PIC-03 it listens on the loopback only (the emulator reaches that as 10.0.2.2), and a switch makes it answer 503 so the phone sees the host unreachable [REQ-12]', async () => {
  const s = await startPicServer({ root: root(), port: 0 })
  try {
    assert.equal(s.address, '127.0.0.1')
    s.setDown(true)
    assert.equal((await fetch(`http://127.0.0.1:${s.port}/data/photos/geograph/1.jpg`)).status, 503)
    s.setDown(false)
    assert.equal((await fetch(`http://127.0.0.1:${s.port}/data/photos/geograph/1.jpg`)).status, 200)
  } finally {
    await s.close()
  }
})
