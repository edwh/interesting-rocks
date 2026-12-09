import { describe, expect, it } from 'vitest'
import { fold } from '../text/fold'
import { localSuggestions, matchesSearch, parseSearch, placeSearchText, searchMapAction } from './search'

const ANGEL = { name: 'Angel of the North', place: 'Gateshead', artist: 'Antony Gormley', author: null, groupName: null, kind: 'Sculpture' }

describe('parseSearch', () => {
  it('CU-SEARCH-01 text is folded and split into words (BUG-027) [REQ-04]', () => {
    expect(parseSearch('  Angel   NORTH ')?.words).toEqual(['angel', 'north'])
    expect(parseSearch('Café Ångström')?.words).toEqual(['cafe', 'angstrom'])
  })
  it('CU-SEARCH-02 nothing, one character, or only one-character words is no search at all (D-DATA-33) [REQ-04]', () => {
    expect(parseSearch('')).toBeNull()
    expect(parseSearch('   ')).toBeNull()
    expect(parseSearch('a')).toBeNull()
    expect(parseSearch('a b c')).toBeNull()
  })
  it('CU-SEARCH-03 one-character words in a longer search are ignored [REQ-04]', () => {
    expect(parseSearch('a angel')?.words).toEqual(['angel'])
  })
  it('CU-SEARCH-04 at most 8 words, each cut to 64 characters [REQ-04]', () => {
    expect(parseSearch('aa bb cc dd ee ff gg hh ii jj')?.words).toHaveLength(8)
    expect(parseSearch('x'.repeat(100))?.words[0]).toHaveLength(64)
  })
  it('CU-SEARCH-05 the apostrophe is folded away so St Marys matches St Mary\'s [REQ-04]', () => {
    expect(parseSearch("St Mary's")?.words).toEqual(['st', 'marys'])
  })
})

describe('matching', () => {
  it('CU-SEARCH-06 the text searched is the folded name, place, artist, author, group and kind, one per line (WEB-031, D-DATA-33) [REQ-04]', () => {
    expect(placeSearchText(ANGEL)).toBe('angel of the north\ngateshead\nantony gormley\nsculpture')
    expect(placeSearchText({ name: 'A', groupName: 'G', author: 'W', place: null, artist: undefined, kind: null })).toBe('a\nw\ng')
  })
  it('CU-SEARCH-07 every word must match, in any order, so "angel north" finds the Angel of the North (BUG-027) [REQ-04]', () => {
    const q = placeSearchText(ANGEL)
    expect(matchesSearch(q, parseSearch('angel north'))).toBe(true)
    expect(matchesSearch(q, parseSearch('north angel'))).toBe(true)
    expect(matchesSearch(q, parseSearch('angel south'))).toBe(false)
  })
  it('CU-SEARCH-08 words may match in different fields [REQ-04]', () => {
    expect(matchesSearch(placeSearchText(ANGEL), parseSearch('gormley gateshead'))).toBe(true)
  })
  it('CU-SEARCH-09 accents and case do not matter, on either side [REQ-04]', () => {
    const q = placeSearchText({ name: 'Café Ångström Straße' })
    expect(matchesSearch(q, parseSearch('CAFE angstrom'))).toBe(true)
    expect(matchesSearch(q, parseSearch('strasse'))).toBe(true)
    expect(matchesSearch(placeSearchText({ name: 'cafeteria' }), parseSearch('café'))).toBe(true)
  })
  it('CU-SEARCH-10 about, note, grade, year, grid and layer name are not searched (WEB-031) [REQ-04]', () => {
    const q = placeSearchText({ name: 'Plain', about: 'sandstone arch', note: 'closed', grade: 'II*', year: 'Listed 1990', grid: 'SU 61641' } as never)
    expect(matchesSearch(q, parseSearch('sandstone'))).toBe(false)
    expect(matchesSearch(q, parseSearch('1990'))).toBe(false)
    expect(matchesSearch(q, parseSearch('plain'))).toBe(true)
  })
  it('CU-SEARCH-11 percent and underscore are plain characters [REQ-04]', () => {
    expect(matchesSearch(placeSearchText({ name: '100% rock' }), parseSearch('100%'))).toBe(true)
    expect(matchesSearch(placeSearchText({ name: 'abc' }), parseSearch('a_'))).toBe(false)
  })
  it('CU-SEARCH-12 no search matches everything [REQ-04]', () => {
    expect(matchesSearch('anything', null)).toBe(true)
  })
  it('CU-SEARCH-13 the text built matches what the database builds with fold [REQ-04]', () => {
    const p = { name: 'Ynys  Môn', place: "St Mary's", kind: 'Łódź' }
    expect(placeSearchText(p)).toBe([fold(p.name), fold(p.place), fold(p.kind)].join('\n'))
  })
})

describe('what the map does with a search (WEB-032)', () => {
  it('CU-SEARCH-14 one hit zooms there at no less than 14, several fit the map with 40 px padding up to zoom 14 [REQ-04]', () => {
    const q = parseSearch('angel')
    expect(searchMapAction(q, 1)).toEqual({ kind: 'zoom', minZoom: 14 })
    expect(searchMapAction(q, 7)).toEqual({ kind: 'fit', padding: 40, maxZoom: 14 })
  })
  it('CU-SEARCH-15 no hits, or no search, leave the map where it is [REQ-04]', () => {
    expect(searchMapAction(parseSearch('angel'), 0)).toEqual({ kind: 'none' })
    expect(searchMapAction(null, 5)).toEqual({ kind: 'none' })
  })
})

describe('localSuggestions (WEB-043)', () => {
  const names = ['Angel of the North', 'Angel Court', 'Angelsea', 'The Angel', 'St Angela', 'Angel Inn Sign', 'Mangel']
  const items = names.map((name) => ({ name }))
  it('CU-SEARCH-16 suggestions need 3 characters [REQ-04]', () => {
    expect(localSuggestions(items, 'an')).toEqual([])
    expect(localSuggestions(items, ' an ')).toEqual([])
    expect(localSuggestions(items, 'ang').length).toBeGreaterThan(0)
  })
  it('CU-SEARCH-17 up to 4, shortest names first, names that contain the text anywhere [REQ-04]', () => {
    expect(localSuggestions(items, 'angel').map((i) => i.name)).toEqual(['Mangel', 'Angelsea', 'The Angel', 'St Angela'])
  })
  it('CU-SEARCH-18 equal lengths keep the order they came in [REQ-04]', () => {
    const r = localSuggestions([{ name: 'b-rock' }, { name: 'a-rock' }], 'rock')
    expect(r.map((i) => i.name)).toEqual(['b-rock', 'a-rock'])
  })
  it('CU-SEARCH-19 accents and case are folded [REQ-04]', () => {
    expect(localSuggestions([{ name: 'Ynys Môn' }], 'MON').map((i) => i.name)).toEqual(['Ynys Môn'])
  })
})
