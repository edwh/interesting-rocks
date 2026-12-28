import { describe, expect, it } from 'vitest'
import { t } from '@rocks/core/text'
import type { CardModel } from './card-model'
import { SHARE_ABOUT_MAX, cutText, visitShare, withLink } from './shareVisit'
import type { ShareVisitInput } from './shareVisit'

const model = (o: Partial<CardModel> = {}): ShareVisitInput['model'] => ({
  id: 'mss-zz_test01', name: 'Milestone, A56', placeLine: 'Chester, Cheshire', about: 'On the verge opposite the inn.', facts: [],
  society: { record: 'ZZ_TEST01', revised: '' }, visited: { on: '2026-12-28', text: 'Visited 28 Dec 2026' }, ...o,
})
const share = (o: Partial<ShareVisitInput> = {}) =>
  visitShare({ model: model(), at: { lat5: 5445421, lon5: -321153, approx: false }, today: '2026-12-28', comment: null, websiteUrl: 'https://interesting-rocks.org/', ...o })

describe('the words of a shared visit (ux.md S-29)', () => {
  it('AU-SHARE-01 today: the name, where it is with the grid reference, what is known, the Society\'s record, and where it was found; the place\'s page is kept apart, for the end [REQ-09][REQ-13]', () => {
    const s = share()
    expect(s.placeUrl).toBe('https://interesting-rocks.org/place/mss-zz_test01')
    expect(s.title).toBe('Visited today: Milestone, A56')
    expect(s.text.split('\n\n')).toEqual([
      'Visited today: Milestone, A56\nChester, Cheshire. Grid reference NY 2154 0721',
      'On the verge opposite the inn.',
      'Details: The Milestone Society, record ZZ_TEST01.',
      t('share.found'),
    ])
    expect(s.text).not.toContain('https://')
  })

  it('AU-SHARE-02 on a later day it gives the date of the visit [REQ-09]', () => {
    expect(share({ today: '2027-01-03' }).title).toBe('Visited on 28 December 2026: Milestone, A56')
  })

  it('AU-SHARE-03 the person\'s own comment goes in as they wrote it; the artist and the date when known; no credit line for a place that is not the Society\'s [REQ-09]', () => {
    const text = { type: 'text' as const }
    const s = share({
      comment: ' Best from the south.\nMuddy path. ',
      model: model({ society: null, facts: [{ key: 'artist', label: 'Artist', value: { ...text, text: 'Antony Gormley' } }, { key: 'date', label: 'Date', value: { ...text, text: '1998' } }] }),
    })
    expect(s.text).toContain('\nAntony Gormley, 1998\n\nOn the verge')
    expect(s.text).toContain('\n\nBest from the south.\nMuddy path.\n\n')
    expect(s.text).not.toContain('Milestone Society')
  })

  it('AU-SHARE-04 nothing empty is left behind: no place, no position known exactly, nothing about it [REQ-09]', () => {
    const bare = model({ placeLine: null, about: null, society: null })
    expect(share({ model: bare }).text).toBe(`Visited today: Milestone, A56\nGrid reference NY 2154 0721\n\n${t('share.found')}`)
    expect(share({ model: bare, at: { lat5: 5445421, lon5: -321153, approx: true } }).text).toBe(`Visited today: Milestone, A56\n\n${t('share.found')}`)
    expect(share({ model: model({ about: null, society: null }), at: null }).text).toContain('Milestone, A56\nChester, Cheshire\n\nFound')
  })

  it('AU-SHARE-06 the address goes after the words: on the same line after a colon, on a line of its own otherwise, alone when there are none [REQ-09]', () => {
    const u = 'https://interesting-rocks.org/visit/AAAAAAAAAAAAAAAAAAAAAA'
    expect(withLink('Come and see: ', u)).toBe(`Come and see: ${u}`)
    expect(withLink('My own words.\n', u)).toBe(`My own words.\n\n${u}`)
    expect(withLink('  ', u)).toBe(u)
  })

  it('AU-SHARE-05 long words about a place end at a sentence, or at a word with an ellipsis [REQ-09]', () => {
    const long = `${'A sentence of the usual length about it. '.repeat(30)}`
    const cut = cutText(long, SHARE_ABOUT_MAX)
    expect(cut.length).toBeLessThanOrEqual(SHARE_ABOUT_MAX)
    expect(cut.endsWith('about it.')).toBe(true)
    expect(cutText('stone '.repeat(200), 50)).toBe(`${'stone '.repeat(8).trim()}…`)
    expect(cutText('  Short.  ', 50)).toBe('Short.')
  })
})
