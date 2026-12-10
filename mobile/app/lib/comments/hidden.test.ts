// The hidden list of photos and comments (comments.md section 3.4, decision I-50): one list on the phone, under the key it had
// before comments (ir.photos.hidden.v1). Pure; the list lives with the app's photos (lib/photos/hidden.ts), so its test of the
// comments' fields is here beside the comments' other app code.
import { describe, expect, it } from 'vitest'
import { HIDDEN_PREF, dropFlags, emptyHidden, flagId, hideAuthor, hideComment, hidePhoto, queueFlag, readHidden, unhideAuthors } from '~/lib/photos/hidden'
import { visiblePeoplePhotos, type PeoplePhoto } from '~/lib/photos/peoplePhotos'
import { cleanPlaceComments, visiblePeopleComments, type PeopleComment } from './peopleComments'

const photo = (key: string, author: string): PeoplePhoto => ({ key, author, url: 'https://x.example/a.jpg', thumbUrl: 'https://x.example/t.jpg', w: 1, h: 1, credit: 'C', licence: 'CC-BY-SA-4.0' })
const comment = (key: string, author: string): PeopleComment => ({ key, author, text: 'Worth the climb.', credit: 'C', licence: 'CC-BY-SA-4.0', day: '2026-12-08' })

describe('the hidden list of photos and comments (comments.md 3.4)', () => {
  it('CU-COMMENT-03 hiding a person leaves out both their photos and their comments; a reported comment is left out; Show them again brings the person back, not what was reported [REQ-22]', () => {
    const photos = [photo('p1', 'auth-a'), photo('p2', 'auth-b')]
    const comments = [comment('c1', 'auth-a'), comment('c2', 'auth-b'), comment('c3', 'auth-c')]
    let h = emptyHidden()
    expect(visiblePeopleComments(comments, h).map((c) => c.key)).toEqual(['c1', 'c2', 'c3'])
    // a comment reported here, with "Also hide photos and comments by this person"
    h = hideAuthor(hideComment(h, 'c3'), 'auth-a')
    expect(visiblePeopleComments(comments, h).map((c) => c.key)).toEqual(['c2'])
    expect(visiblePeoplePhotos(photos, h).map((p) => p.key)).toEqual(['p2'])
    // a photo reported here hides no comment, and a reported comment no photo
    h = hidePhoto(h, 'p2')
    expect(visiblePeopleComments(comments, h).map((c) => c.key)).toEqual(['c2'])
    expect(visiblePeoplePhotos(photos, h)).toEqual([])
    h = unhideAuthors(h)
    expect(visiblePeopleComments(comments, h).map((c) => c.key)).toEqual(['c1', 'c2'])
    expect(visiblePeoplePhotos(photos, h).map((p) => p.key)).toEqual(['p1'])
    // twice the same key is kept once
    expect(hideComment(hideComment(emptyHidden(), 'c1'), 'c1').comments).toEqual(['c1'])
  })

  it('CU-COMMENT-03 queued reports carry a kind: a comment\'s and a photo\'s of the same key are two, each dropped by its own id; a comment report\'s reason must be a comment reason [REQ-22]', () => {
    let h = queueFlag(emptyHidden(), { key: 'k1', reason: 'person', at: 1 })
    h = queueFlag(h, { kind: 'comment', key: 'k1', reason: 'spam', note: 'An advert.', at: 2 })
    h = queueFlag(h, { kind: 'comment', key: 'k1', reason: 'other', at: 3 })
    expect(h.flags.map(flagId)).toEqual(['k1', 'comment:k1'])
    expect(dropFlags(h, ['comment:k1']).flags).toEqual([{ key: 'k1', reason: 'person', at: 1 }])
    expect(dropFlags(h, ['k1']).flags).toEqual([{ kind: 'comment', key: 'k1', reason: 'spam', note: 'An advert.', at: 2 }])
    // read back as written; a report of an unknown kind, or with a reason of the other kind, is left out
    expect(readHidden(JSON.parse(JSON.stringify(h)))).toEqual(h)
    expect(
      readHidden({
        v: 1,
        flags: [
          { kind: 'comment', key: 'c1', reason: 'person', at: 1 },
          { kind: 'video', key: 'v1', reason: 'other', at: 1 },
          { kind: 'photo', key: 'p1', reason: 'spam', at: 1 },
          { kind: 'photo', key: 'p2', reason: 'copy', at: 1 },
        ],
      }).flags,
    ).toEqual([{ key: 'p2', reason: 'copy', at: 1 }])
  })

  it('CU-COMMENT-03 an older value (no comments, no kind) reads exactly as before; the key is unchanged [REQ-22]', () => {
    const older = { v: 1, photos: ['p1'], authors: ['auth-a'], flags: [{ key: 'p9', reason: 'copy', note: 'Mine.', at: 4 }] }
    const read = readHidden(older)
    expect(read).toEqual({ v: 1, photos: ['p1'], comments: [], authors: ['auth-a'], flags: [{ key: 'p9', reason: 'copy', note: 'Mine.', at: 4 }] })
    expect(read.flags[0]!.kind).toBeUndefined()
    expect(HIDDEN_PREF).toBe('ir.photos.hidden.v1')
    // a damaged comments list keeps what it can
    expect(readHidden({ comments: ['c1', 7, 'c1', ''] }).comments).toEqual(['c1'])
  })

  it('CU-COMMENT-03 an E46 answer is checked item by item: anything malformed is left out, at most twenty, `more` as said [REQ-22]', () => {
    const good = comment('c1', 'auth-a')
    const bad = [{ ...good, key: '' }, { ...good, text: '   ' }, { ...good, author: 7 }, { ...good, day: 'yesterday' }, null, 'x']
    expect(cleanPlaceComments({ comments: [good, ...bad] as never, more: true })).toEqual({ comments: [good], more: true })
    expect(cleanPlaceComments({ comments: Array.from({ length: 25 }, (_, i) => comment(`c${i}`, 'a')) }).comments).toHaveLength(20)
    expect(cleanPlaceComments(null)).toEqual({ comments: [], more: false })
  })
})
