import { describe, expect, it } from 'vitest'
import { lastSeen } from './seen'

const base = { seen: null, seenBy: null, photos: [], visitedOn: null, currentYear: 2026 }
const photos = [
  { date: '2019-05-04', artist: 'Someone Else', page: 'https://commons.wikimedia.org/wiki/File:A.jpg' },
  { date: '2021-03-02', artist: 'Photo by Jane Doe', page: 'https://commons.wikimedia.org/wiki/File:B.jpg' },
]

describe('lastSeen (WEB-075)', () => {
  it('CU-SEEN-01 your own visit wins when there is no data date [REQ-03][REQ-09]', () => {
    expect(lastSeen({ ...base, visitedOn: '2026-12-05' })).toEqual({ kind: 'you', date: '2026-12-05', stale: false })
  })
  it('CU-SEEN-02 your visit wins when it is the same day or later than the data date, by plain text comparison [REQ-03][REQ-09]', () => {
    const d = { ...base, seen: '2021-03-02', seenBy: 'photo', photos }
    expect(lastSeen({ ...d, visitedOn: '2021-03-02' }).kind).toBe('you')
    expect(lastSeen({ ...d, visitedOn: '2025-01-01' }).kind).toBe('you')
    expect(lastSeen({ ...d, visitedOn: '2021-03-01' }).kind).toBe('photo')
  })
  it('CU-SEEN-03 a month-only or year-only data date compares as the website does, as text [REQ-03]', () => {
    expect(lastSeen({ ...base, seen: '2021-03', seenBy: 'photo', visitedOn: '2021-03-15' }).kind).toBe('you')
    expect(lastSeen({ ...base, seen: '2021', seenBy: 'photo', visitedOn: '2020-12-31' }).kind).toBe('photo')
    expect(lastSeen({ ...base, seen: '2021', seenBy: 'photo', visitedOn: '2021-01-01' }).kind).toBe('you')
  })
  it('CU-SEEN-04 a dated photo gives who took it, without "Photo by", and the page to see it (WEB-075) [REQ-03]', () => {
    expect(lastSeen({ ...base, seen: '2021-03-02', seenBy: 'photo', photos })).toEqual({
      kind: 'photo', date: '2021-03-02', who: 'Jane Doe', photoPage: 'https://commons.wikimedia.org/wiki/File:B.jpg', stale: false,
    })
  })
  it('CU-SEEN-05 the leading "Photograph by" and "Photo:" are removed too, whatever the case [REQ-03]', () => {
    const one = (artist: string) => lastSeen({ ...base, seen: '2021-03-02', seenBy: 'photo', photos: [{ date: '2021-03-02', artist, page: 'p' }] })
    expect(one('Photograph by  A B')).toMatchObject({ who: 'A B' })
    expect(one('photo: A B')).toMatchObject({ who: 'A B' })
    expect(one('PHOTO BY A B')).toMatchObject({ who: 'A B' })
    expect(one('Photographer Jones')).toMatchObject({ who: 'Photographer Jones' })
  })
  it('CU-SEEN-06 a photo date with no matching photo says unknown and has no page [REQ-03]', () => {
    expect(lastSeen({ ...base, seen: '2022-01-01', seenBy: 'photo', photos })).toEqual({
      kind: 'photo', date: '2022-01-01', who: null, photoPage: null, stale: false,
    })
    expect(lastSeen({ ...base, seen: '2021-03-02', seenBy: 'photo', photos: [{ date: '2021-03-02', artist: '', page: 'p' }] })).toMatchObject({ who: null, photoPage: 'p' })
  })
  it('CU-SEEN-07 an OpenStreetMap survey date links to the object it was checked on [REQ-03]', () => {
    expect(lastSeen({ ...base, seen: '2024-08', seenBy: 'osm way 12345' })).toEqual({
      kind: 'osm', date: '2024-08', osmType: 'way', osmId: '12345', href: 'https://www.openstreetmap.org/way/12345', stale: false,
    })
    expect(lastSeen({ ...base, seen: '2024', seenBy: 'osm node 9' })).toMatchObject({ kind: 'osm', osmType: 'node' })
    expect(lastSeen({ ...base, seen: '2024', seenBy: 'osm relation 7' })).toMatchObject({ kind: 'osm', osmType: 'relation' })
  })
  it('CU-SEEN-08 an osm source that is not "osm type number" is not linked to a made-up page [REQ-03]', () => {
    expect(lastSeen({ ...base, seen: '2024', seenBy: 'osm ' }).kind).toBe('none')
    expect(lastSeen({ ...base, seen: '2024', seenBy: 'osm tree 12' }).kind).toBe('none')
  })
  it('CU-SEEN-09 no evidence at all reads "none" and is never stale [REQ-03]', () => {
    expect(lastSeen(base)).toEqual({ kind: 'none', stale: false })
  })
  it('CU-SEEN-10 a date with an unrecognised source is "none", but its age still counts, as on the website [REQ-03]', () => {
    expect(lastSeen({ ...base, seen: '2001-01-01', seenBy: 'carrier pigeon' })).toEqual({ kind: 'none', stale: true })
    expect(lastSeen({ ...base, seen: '2024-01-01', seenBy: null })).toEqual({ kind: 'none', stale: false })
  })
  it('CU-SEEN-11 more than ten years old is stale: in 2026 a 2015 date is, a 2016 date is not [REQ-03]', () => {
    const photo = (seen: string) => lastSeen({ ...base, seen, seenBy: 'photo', photos: [] })
    expect(photo('2015-12-31').stale).toBe(true)
    expect(photo('2016-01-01').stale).toBe(false)
    expect(photo('2015').stale).toBe(true)
    expect(photo('2016').stale).toBe(false)
    expect(lastSeen({ ...base, seen: '2015-01-01', seenBy: 'osm node 1' }).stale).toBe(true)
    expect(lastSeen({ ...base, seen: '2015-01-01', seenBy: 'osm node 1', currentYear: 2025 }).stale).toBe(false)
  })
  it('CU-SEEN-12 your own recent visit is never stale even when the data is old [REQ-03][REQ-09]', () => {
    expect(lastSeen({ ...base, seen: '2001-01-01', seenBy: 'photo', visitedOn: '2026-12-05' })).toMatchObject({ kind: 'you', stale: false })
  })
  it('CU-SEEN-13 a visit older than the data does not hide the data, and an old visit can itself be stale [REQ-03][REQ-09]', () => {
    expect(lastSeen({ ...base, visitedOn: '2010-05-05' })).toMatchObject({ kind: 'you', stale: true })
  })
  it('CU-SEEN-14 a visit with a time on the end uses only its first ten characters, as the website does [REQ-09]', () => {
    expect(lastSeen({ ...base, visitedOn: '2026-12-05T10:00:00Z' })).toMatchObject({ kind: 'you', date: '2026-12-05' })
  })
})
