import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deflateRawSync } from 'node:zlib'
import { cleartextProblems, openApk, readCentralDirectory, entryBytes } from './apk.mjs'

// A tiny zip writer for the test: entries are [name, bytes, method]; the CRC is not read by the reader.
function zip(entries) {
  const locals = []
  const central = []
  let offset = 0
  for (const [name, bytes, method] of entries) {
    const data = method === 8 ? deflateRawSync(bytes) : bytes
    const nameBuf = Buffer.from(name)
    const loc = Buffer.alloc(30)
    loc.writeUInt32LE(0x04034b50, 0)
    loc.writeUInt16LE(method, 8)
    loc.writeUInt32LE(data.length, 18)
    loc.writeUInt32LE(bytes.length, 22)
    loc.writeUInt16LE(nameBuf.length, 26)
    const cen = Buffer.alloc(46)
    cen.writeUInt32LE(0x02014b50, 0)
    cen.writeUInt16LE(method, 10)
    cen.writeUInt32LE(data.length, 20)
    cen.writeUInt32LE(bytes.length, 24)
    cen.writeUInt16LE(nameBuf.length, 28)
    cen.writeUInt32LE(offset, 42)
    locals.push(loc, nameBuf, data)
    central.push(cen, nameBuf)
    offset += 30 + nameBuf.length + data.length
  }
  const cd = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, end])
}

test('ST-APK-01 the zip reader gives each entry its method, size and bytes [REQ-05]', () => {
  const big = Buffer.alloc(5000, 7)
  const buf = zip([['a/stored.bin', Buffer.from('hello'), 0], ['b/deflated.bin', big, 8]])
  const e = readCentralDirectory(buf)
  assert.deepEqual([...e.keys()], ['a/stored.bin', 'b/deflated.bin'])
  assert.equal(e.get('a/stored.bin').method, 0)
  assert.equal(e.get('b/deflated.bin').method, 8)
  assert.equal(e.get('b/deflated.bin').size, 5000)
  assert.equal(entryBytes(buf, e.get('a/stored.bin')).toString(), 'hello')
  assert.ok(entryBytes(buf, e.get('b/deflated.bin')).equals(big))
  assert.throws(() => readCentralDirectory(Buffer.from('not a zip at all, just text')), /not a zip/)
  assert.equal(typeof openApk, 'function')
})

test('ST-APK-02 a release build that allows cleartext, by flag or by config, is reported [REQ-02]', () => {
  const good = '<application android:networkSecurityConfig="@xml/network_security_config"/>'
  const strict = '<network-security-config><base-config cleartextTrafficPermitted="false" /></network-security-config>'
  assert.deepEqual(cleartextProblems(good, [['n', strict]]), [])
  assert.match(cleartextProblems(good.replace('<application', '<application android:usesCleartextTraffic="true"'), [['n', strict]]).join(), /usesCleartextTraffic/)
  assert.match(cleartextProblems('<application/>', [['n', strict]]).join(), /no networkSecurityConfig/)
  const open = strict.replace('</network-security-config>', '<domain-config cleartextTrafficPermitted="true"><domain>10.0.2.2</domain></domain-config></network-security-config>')
  assert.match(cleartextProblems(good, [['n', open]]).join(), /n permits cleartext/)
  assert.match(cleartextProblems(good, [['n', '<network-security-config/>']]).join(), /no base-config/)
  assert.match(cleartextProblems(good, []).join(), /no network security config/)
  // a commented-out allowance is not an allowance
  assert.deepEqual(cleartextProblems(good, [['n', strict.replace('<base', '<!-- cleartextTrafficPermitted="true" --><base')]]), [])
})
