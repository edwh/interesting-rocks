import { describe, expect, it } from 'vitest'
import { FakeClock, MemoryFiles } from '../ports/fakes'
import { RingLog, redact, redactData, utf8Length } from './index'
import type { RingLogOptions } from './index'

const F0 = 'logs/app.0.jsonl'
const F1 = 'logs/app.1.jsonl'

function setup(o: Partial<RingLogOptions> = {}) {
  const clock = new FakeClock({ nowMs: 1_000_000 })
  const files = new MemoryFiles()
  const log = new RingLog({ clock, files, level: 'debug', ...o })
  return { clock, files, log }
}
const lines = (text: string | null) => (text ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l))

describe('redact', () => {
  it('CU-LOG-01 an email address becomes [email] [REQ-14]', () => {
    expect(redact('sent to ann.b+x@mail.example.co.uk now')).toBe('sent to [email] now')
    expect(redact('a@b.c and d@e.fg')).toBe('[email] and [email]')
  })

  it('CU-LOG-02 a run of 24 or more of A-Z a-z 0-9 _ - becomes [token], 23 does not [REQ-14]', () => {
    expect(redact(`t=${'a'.repeat(24)}`)).toBe('t=[token]')
    expect(redact(`t=${'a'.repeat(23)}`)).toBe(`t=${'a'.repeat(23)}`)
    expect(redact('x ABCDEFGHIJKLMNOP_-qrstuvwxyz0123 y')).toBe('x [token] y')
    expect(redact(`hash ${'0123456789abcdef'.repeat(4)}`)).toBe('hash [token]')
  })

  it('CU-LOG-03 a number with four or more decimals becomes [num], fewer do not [REQ-14]', () => {
    expect(redact('at 51.50735 and -0.12780')).toBe('at [num] and [num]')
    expect(redact('at 51.507 and 12.5 and 3')).toBe('at 51.507 and 12.5 and 3')
    expect(redact('lat=54.9783, lon=-1.6178')).toBe('lat=[num], lon=[num]')
  })

  it('CU-LOG-04 place ids, counts and versions pass through [REQ-14]', () => {
    const s = 'opened angel-north-1234 with 119573 places, data 2026-11-30.0 app 0.1.0'
    expect(redact(s)).toBe(s)
  })

  it('CU-LOG-05 a long hyphenated place id is treated as a token, as the design says [REQ-14]', () => {
    expect(redact('place greenman-the-green-man-of-some-village-2')).toBe('place [token]')
  })

  it('CU-LOG-06 redactData redacts strings, turns long decimals into [num] and leaves other values [REQ-14]', () => {
    expect(
      redactData({ who: 'a@b.co', lat: 51.50735, n: 3, ok: true, near: 'x'.repeat(30), short: 1.25 }),
    ).toEqual({ who: '[email]', lat: '[num]', n: 3, ok: true, near: '[token]', short: 1.25 })
    expect(redactData(undefined)).toBeUndefined()
  })
})

describe('RingLog memory', () => {
  it('CU-LOG-07 the ring keeps the newest entries up to its size, oldest first [REQ-14]', () => {
    const { log } = setup({ maxEntries: 3 })
    for (let i = 1; i <= 5; i++) log.info('t', `m${i}`)
    expect(log.entries().map((e) => e.msg)).toEqual(['m3', 'm4', 'm5'])
  })

  it('CU-LOG-08 each entry has the time, level, tag, redacted message and redacted data [REQ-14]', () => {
    const { log, clock } = setup()
    clock.advance(500)
    log.warn('sync', 'failed for a@b.co', { place: 'x', lat: 51.50735 })
    expect(log.entries()).toEqual([
      { t: 1_000_500, level: 'warn', tag: 'sync', msg: 'failed for [email]', data: { place: 'x', lat: '[num]' } },
    ])
  })

  it('CU-LOG-09 a release build keeps info and above; debug and e2e keep everything [REQ-14]', () => {
    const rel = setup({ level: 'info' }).log
    rel.debug('t', 'd')
    rel.info('t', 'i')
    rel.warn('t', 'w')
    rel.error('t', 'e')
    expect(rel.entries().map((e) => e.level)).toEqual(['info', 'warn', 'error'])
    const dbg = setup({ level: 'debug' }).log
    dbg.debug('t', 'd')
    expect(dbg.entries()).toHaveLength(1)
  })

  it('CU-LOG-10 a message that is not safe to build never throws out of the log [REQ-14]', () => {
    const { log } = setup()
    expect(() => log.info('t', undefined as unknown as string)).not.toThrow()
    expect(log.entries()).toHaveLength(1)
  })
})

describe('RingLog files', () => {
  it('CU-LOG-11 flush appends only the new entries as JSON lines to the current file [REQ-14]', async () => {
    const { log, files } = setup()
    log.info('a', 'one')
    await log.flush()
    log.info('a', 'two')
    log.info('a', 'three')
    await log.flush()
    await log.flush()
    expect(lines(await files.readText(F0)).map((e) => e.msg)).toEqual(['one', 'two', 'three'])
    expect(await files.readText(F1)).toBeNull()
  })

  it('CU-LOG-12 at the size limit the current file becomes the previous one and the old previous is dropped [REQ-14]', async () => {
    const { log, files } = setup({ maxFileBytes: 400 })
    const big = ' pad'.repeat(15)
    for (let i = 0; i < 4; i++) log.info('t', `${i}${big}`)
    await log.flush()
    const first = (await files.readText(F0)) ?? ''
    expect(utf8Length(first)).toBeLessThanOrEqual(400)
    for (let i = 4; i < 8; i++) log.info('t', `${i}${big}`)
    await log.flush()
    expect(await files.readText(F1)).toBe(first)
    for (let i = 8; i < 12; i++) log.info('t', `${i}${big}`)
    await log.flush()
    const prev = lines(await files.readText(F1)).map((e) => e.msg[0])
    const cur = lines(await files.readText(F0)).map((e) => e.msg[0])
    expect(prev).not.toContain('0')
    expect(cur).toContain('9')
    expect(cur).toContain('1')
    expect(utf8Length((await files.readText(F0)) ?? '')).toBeLessThanOrEqual(400)
    expect(utf8Length((await files.readText(F1)) ?? '')).toBeLessThanOrEqual(400)
  })

  it('CU-LOG-13 file size counts bytes, not characters [REQ-14]', () => {
    expect(utf8Length('abc')).toBe(3)
    expect(utf8Length('é')).toBe(2)
    expect(utf8Length('€')).toBe(3)
    expect(utf8Length('😀')).toBe(4)
  })

  it('CU-LOG-14 a failed write drops that batch, counts it and never throws; the next flush works [REQ-14]', async () => {
    const { log, files } = setup()
    log.info('t', 'lost1')
    log.info('t', 'lost2')
    files.setFailing(true)
    await expect(log.flush()).resolves.toBeUndefined()
    expect(log.dropped).toBe(2)
    files.setFailing(false)
    log.info('t', 'kept')
    await log.flush()
    expect(lines(await files.readText(F0)).map((e) => e.msg)).toEqual(['kept'])
    expect(log.entries().map((e) => e.msg)).toEqual(['lost1', 'lost2', 'kept'])
  })

  it('CU-LOG-15 start reads both files, drops entries older than 7 days and keeps the rest in order [REQ-14]', async () => {
    const { log, files, clock } = setup()
    const day = 24 * 3600 * 1000
    const now = clock.now()
    const e = (t: number, msg: string) => JSON.stringify({ t, level: 'info', tag: 't', msg })
    await files.writeText(F1, [e(now - 9 * day, 'ancient'), e(now - 6 * day, 'older')].join('\n') + '\n')
    await files.writeText(F0, [e(now - 1 * day, 'newer'), 'not json', e(now - 8 * day, 'stale')].join('\n') + '\n')
    await log.start()
    expect(log.entries().map((x) => x.msg)).toEqual(['older', 'newer'])
    expect(lines(await files.readText(F1)).map((x) => x.msg)).toEqual(['older'])
    expect(lines(await files.readText(F0)).map((x) => x.msg)).toEqual(['newer'])
    log.info('t', 'fresh')
    await log.flush()
    expect(lines(await files.readText(F0)).map((x) => x.msg)).toEqual(['newer', 'fresh'])
    log.stop()
  })

  it('CU-LOG-16 start flushes every logFlushMs on the clock and stop ends it [REQ-14]', async () => {
    const { log, files, clock } = setup({ flushMs: 2000 })
    await log.start()
    log.info('t', 'a')
    clock.advance(1999)
    await Promise.resolve()
    expect(await files.readText(F0)).toBeNull()
    clock.advance(1)
    await log.idle()
    expect(lines(await files.readText(F0)).map((x) => x.msg)).toEqual(['a'])
    log.stop()
    log.info('t', 'b')
    clock.advance(10_000)
    await log.idle()
    expect(lines(await files.readText(F0)).map((x) => x.msg)).toEqual(['a'])
    expect(clock.pending()).toBe(0)
  })

  it('CU-LOG-17 start with unreadable files starts empty and does not throw [REQ-14]', async () => {
    const { log, files } = setup()
    files.setFailing(true)
    await expect(log.start()).resolves.toBeUndefined()
    expect(log.entries()).toEqual([])
    log.stop()
  })

  it('CU-LOG-18 nothing in the files holds an email, a token or a long coordinate [REQ-14]', async () => {
    const { log, files } = setup()
    log.error('auth', 'link for ann@example.org token ' + 'Q'.repeat(40), { at: 51.507351 })
    await log.flush()
    const text = (await files.readText(F0)) ?? ''
    expect(text).not.toMatch(/@/)
    expect(text).not.toMatch(/Q{24}/)
    expect(text).not.toMatch(/51\.5073/)
  })
})
