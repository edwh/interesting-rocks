import { describe, expect, it } from 'vitest'
import { FakeClock, MemoryFiles } from '@rocks/core/ports'
import { FakeLog } from './fake'
import { createLog } from './index'

describe('log adapter', () => {
  it('AU-ADAPT-120 a release build keeps info and above, a debug build keeps debug lines too [REQ-15]', () => {
    const clock = new FakeClock()
    const files = new MemoryFiles()
    const rel = createLog({ clock, files, config: { build: 'release' } })
    const dbg = createLog({ clock, files, config: { build: 'debug' } })
    for (const l of [rel, dbg]) {
      l.debug('t', 'd')
      l.info('t', 'i')
    }
    expect(rel.entries().map((e) => e.msg)).toEqual(['i'])
    expect(dbg.entries().map((e) => e.msg)).toEqual(['d', 'i'])
  })

  it('AU-ADAPT-121 entries reach the files adapter on flush and addresses and emails are redacted [REQ-14]', async () => {
    const clock = new FakeClock({ nowMs: 5 })
    const files = new MemoryFiles()
    const log = createLog({ clock, files, config: { build: 'debug' } })
    log.info('sync', 'sent to someone@example.org')
    await log.flush()
    const text = await files.readText('logs/app.0.jsonl')
    expect(text).toContain('"tag":"sync"')
    expect(text).not.toContain('someone@example.org')
  })

  it('AU-ADAPT-122 a failing files adapter never makes logging throw [REQ-15]', async () => {
    const files = new MemoryFiles()
    const log = createLog({ clock: new FakeClock(), files, config: { build: 'debug' } })
    files.setFailing(true)
    log.error('x', 'boom')
    await expect(log.flush()).resolves.toBeUndefined()
  })

  it('AU-ADAPT-123 the fake log keeps entries in order and can find them by text [REQ-15]', () => {
    const f = new FakeLog()
    f.warn('a', 'one')
    f.info('b', 'two')
    expect(f.entries().map((e) => e.level)).toEqual(['warn', 'info'])
    expect(f.find('two')).toHaveLength(1)
  })
})
