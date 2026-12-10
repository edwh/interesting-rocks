// People's photos of a place (photos.md sections 6.7, 7 and 9; build step 9): what E33 answers, kept in memory for ten
// minutes per place with one retry, and what this phone hides (AU-PHOTO-06). Keys and authors are made up.
import { describe, expect, it } from 'vitest'
import type { PlacePhotoItem, PlacePhotosResponse } from '@rocks/core/api'
import { FakeClock, MemoryPrefs, TransportError } from '@rocks/core/ports'
import { ServerError, classifyTransport } from '@rocks/core/server'
import { HIDDEN_PREF, emptyHidden, hideAuthor, hidePhoto, queueFlag, readHidden, unhideAuthors, dropFlags } from './hidden'
import { PEOPLE_PHOTOS_TTL_MS, PeoplePhotoCache, cleanPlacePhotos, sendFlag, visiblePeoplePhotos } from './peoplePhotos'

const item = (key: string, author = 'auth-a', over: Partial<PlacePhotoItem> = {}): PlacePhotoItem => ({
  key,
  url: `https://rocks.example.org/photos/${key}-d.jpg`,
  thumbUrl: `https://rocks.example.org/photos/${key}-t.jpg`,
  w: 2048,
  h: 1365,
  credit: 'Ada L.',
  licence: 'CC-BY-SA-4.0',
  takenDay: '2026-12-08',
  author,
  ...over,
})

function server(answers: (() => PlacePhotosResponse)[]) {
  const calls: string[] = []
  return {
    calls,
    api: {
      photos: {
        place: async (id: string): Promise<PlacePhotosResponse> => {
          calls.push(id)
          const next = answers.shift()
          if (!next) throw new Error('no answer scripted')
          return next()
        },
      },
    },
  }
}
const quiet = { debug: () => undefined, warn: () => undefined }
const busy = (): never => {
  throw new ServerError({ kind: 'server', action: 'wait_retry_after', retryable: true, status: 503, code: 'busy', detail: '503' })
}

describe('what this phone hides (AU-PHOTO-06)', () => {
  it('AU-PHOTO-06 a photo reported on this phone and every photo of a hidden author are left out of the card; others stay in order [REQ-22]', () => {
    const list = [item('k1', 'auth-a'), item('k2', 'auth-b'), item('k3', 'auth-a'), item('k4', 'auth-c')]
    let h = emptyHidden()
    expect(visiblePeoplePhotos(list, h).map((p) => p.key)).toEqual(['k1', 'k2', 'k3', 'k4'])
    h = hidePhoto(h, 'k4')
    h = hideAuthor(h, 'auth-a')
    expect(visiblePeoplePhotos(list, h).map((p) => p.key)).toEqual(['k2'])
    // "Show them again" brings the authors back; a photo reported here stays hidden
    h = unhideAuthors(h)
    expect(visiblePeoplePhotos(list, h).map((p) => p.key)).toEqual(['k1', 'k2', 'k3'])
  })

  it('AU-PHOTO-06 the lists are read back from the phone however damaged, without repeats, and the queue of reports keeps one per photo [REQ-22]', () => {
    expect(readHidden(undefined)).toEqual(emptyHidden())
    expect(readHidden('nonsense')).toEqual(emptyHidden())
    expect(readHidden({ v: 1, photos: ['k1', 7, 'k1'], authors: [null, 'a'], flags: [{ key: 'k1', reason: 'other', at: 1 }, { key: 2 }] })).toEqual({
      v: 1,
      photos: ['k1'],
      comments: [],
      authors: ['a'],
      flags: [{ key: 'k1', reason: 'other', at: 1 }],
    })
    let h = queueFlag(emptyHidden(), { key: 'k1', reason: 'person', note: 'A face.', at: 5 })
    h = queueFlag(h, { key: 'k1', reason: 'other', at: 6 })
    h = queueFlag(h, { key: 'k2', reason: 'copy', at: 7 })
    expect(h.flags.map((f) => f.key)).toEqual(['k1', 'k2'])
    expect(dropFlags(h, ['k1']).flags.map((f) => f.key)).toEqual(['k2'])
    expect(HIDDEN_PREF).toBe('ir.photos.hidden.v1')
  })
})

describe('the card asks E33 (photos.md 6.7)', () => {
  it('AU-PHOTO-07 one call per place, kept for ten minutes in memory, then asked again [REQ-22]', async () => {
    const clock = new FakeClock({ nowMs: 1_800_000_000_000 })
    const s = server([() => ({ photos: [item('k1')] }), () => ({ photos: [item('k1'), item('k2')] })])
    const cache = new PeoplePhotoCache({ api: () => s.api, clock, log: quiet, wait: async () => undefined })
    expect(cache.cached('p-1')).toBeNull()
    expect((await cache.load('p-1'))?.map((p) => p.key)).toEqual(['k1'])
    expect((await cache.load('p-1'))?.map((p) => p.key)).toEqual(['k1'])
    expect(s.calls).toEqual(['p-1'])
    clock.advance(PEOPLE_PHOTOS_TTL_MS - 1)
    expect(cache.cached('p-1')?.map((p) => p.key)).toEqual(['k1'])
    clock.advance(1)
    expect(cache.cached('p-1')).toBeNull()
    expect((await cache.load('p-1'))?.map((p) => p.key)).toEqual(['k1', 'k2'])
    expect(s.calls).toEqual(['p-1', 'p-1'])
  })

  it('AU-PHOTO-07 a failure that may pass is tried once more after a wait; a second failure or a refusal gives nothing and keeps nothing [REQ-22]', async () => {
    const clock = new FakeClock({ nowMs: 1_800_000_000_000 })
    const waits: number[] = []
    const wait = async (ms: number): Promise<void> => void waits.push(ms)
    const once = server([busy, () => ({ photos: [item('k1')] })])
    expect((await new PeoplePhotoCache({ api: () => once.api, clock, log: quiet, wait }).load('p-1'))?.map((p) => p.key)).toEqual(['k1'])
    expect(once.calls).toEqual(['p-1', 'p-1'])
    expect(waits).toHaveLength(1)

    const twice = server([busy, busy])
    const c2 = new PeoplePhotoCache({ api: () => twice.api, clock, log: quiet, wait })
    expect(await c2.load('p-1')).toBeNull()
    expect(twice.calls).toHaveLength(2)
    expect(c2.cached('p-1')).toBeNull()

    const refused = server([
      () => {
        throw new ServerError({ kind: 'invalid', action: 'permanent', retryable: false, status: 400, code: 'bad_request', detail: '400' })
      },
    ])
    expect(await new PeoplePhotoCache({ api: () => refused.api, clock, log: quiet, wait }).load('p-1')).toBeNull()
    expect(refused.calls).toHaveLength(1)
    // with no server address there is nothing to ask
    expect(await new PeoplePhotoCache({ api: () => null, clock, log: quiet, wait }).load('p-1')).toBeNull()
  })

  it('AU-PHOTO-07 an answer is checked item by item: anything malformed is left out, at most eight are kept [REQ-22]', () => {
    const many = Array.from({ length: 10 }, (_, i) => item(`k${i}`))
    expect(cleanPlacePhotos({ photos: many }).map((p) => p.key)).toEqual(many.slice(0, 8).map((p) => p.key))
    const bad = [item('ok'), { ...item('x1'), url: 'javascript:alert(1)' }, { ...item('x2'), author: 5 }, { key: 'x3' }, null, item('ok2', 'a', { credit: '' })]
    expect(cleanPlacePhotos({ photos: bad } as never).map((p) => p.key)).toEqual(['ok'])
    expect(cleanPlacePhotos(null as never)).toEqual([])
  })
})

describe('a report of a photo (E34)', () => {
  it('AU-PHOTO-08 sent: done on 200 and on any refusal (404 for a photo no longer shown); kept for later when it may pass [REQ-22]', async () => {
    const sent: unknown[] = []
    const api = (answer: () => Promise<{ ok: true }>) => ({ photos: { flag: async (key: string, body: unknown) => (sent.push([key, body]), answer()) } })
    const flag = { key: 'k1', reason: 'offensive' as const, note: 'Rude words.', at: 1 }
    expect(await sendFlag(api(async () => ({ ok: true })), flag)).toBe('done')
    expect(sent[0]).toEqual(['k1', { reason: 'offensive', note: 'Rude words.' }])
    const notFound = new ServerError({ kind: 'not_found', action: 'permanent', retryable: false, status: 404, code: 'not_found', detail: '404' })
    expect(await sendFlag(api(async () => Promise.reject(notFound)), flag)).toBe('done')
    const limited = new ServerError({ kind: 'rate_limited', action: 'wait_retry_after', retryable: true, status: 429, code: 'rate_limited', detail: '429' })
    expect(await sendFlag(api(async () => Promise.reject(limited)), flag)).toBe('later')
    expect(await sendFlag(api(async () => Promise.reject(classifyTransport(new TransportError('unreachable', 'no network')))), flag)).toBe('later')
    expect(await sendFlag(api(async () => Promise.reject(new TransportError('timeout', 'no answer'))), flag)).toBe('later')
    // no note: none is sent
    await sendFlag(api(async () => ({ ok: true })), { key: 'k2', reason: 'other', at: 1 })
    expect(sent.at(-1)).toEqual(['k2', { reason: 'other' }])
  })

  it('AU-PHOTO-06 the lists are kept in the prefs under their own key and nowhere else [REQ-22]', async () => {
    const prefs = new MemoryPrefs()
    const h = hideAuthor(hidePhoto(emptyHidden(), 'k1'), 'auth-a')
    await prefs.set(HIDDEN_PREF, h)
    expect(readHidden(await prefs.get(HIDDEN_PREF, null))).toEqual(h)
  })
})
