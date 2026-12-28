import { describe, expect, it } from 'vitest'
import { farPhrase, buildAlertModel, cut, distancePhrase, LOCK_SCREEN_PUBLIC, placePhrase, statusText, textMargin } from './texts'
import type { AlertPhoto, AlertPlace } from './types'

function place(over: Partial<AlertPlace> = {}): AlertPlace {
  return {
    placeId: 'wells-a',
    name: "St Anne's Well",
    layerKey: 'wells',
    layerName: 'Holy wells',
    kind: 'Holy well',
    distanceM: 80,
    bearingDeg: 0,
    lat5: 5120000,
    lon5: -180000,
    wanted: false,
    approx: false,
    ...over,
  }
}
const PHOTO: AlertPhoto = { src: 'https://upload.wikimedia.org/x.jpg', page: 'https://commons.wikimedia.org/wiki/File:X.jpg', licence: 'CC BY-SA 4.0', artist: 'A. Person' }

describe('distance phrases (alerts.md 6.3)', () => {
  it('CU-ALERT-50 under 15 metres is right here, with no compass word [REQ-12]', () => {
    expect(distancePhrase(0, 'mi')).toBe('right here')
    expect(distancePhrase(14, 'km')).toBe('right here')
    expect(placePhrase(14, 200, 'mi')).toBe('right here')
  })

  it('CU-ALERT-51 miles show yards rounded to ten: 15 m is 20 yards, 80 m is 90, 100 m is 110 [REQ-12]', () => {
    expect(distancePhrase(15, 'mi')).toBe('about 20 yards') // 16.4 yards
    expect(distancePhrase(80, 'mi')).toBe('about 90 yards') // 87.5
    expect(distancePhrase(100, 'mi')).toBe('about 110 yards') // 109.4
    expect(distancePhrase(135, 'mi')).toBe('about 150 yards') // 147.6
  })

  it('CU-ALERT-52 the rounding to ten goes up at five: 4.5 tens up is 5 [REQ-12]', () => {
    // 41 m is 44.84 yards: rounds to 40; 42 m is 45.93: rounds to 50
    expect(distancePhrase(41, 'mi')).toBe('about 40 yards')
    expect(distancePhrase(42, 'mi')).toBe('about 50 yards')
  })

  it('CU-ALERT-53 kilometres show metres rounded to ten, half up [REQ-12]', () => {
    expect(distancePhrase(15, 'km')).toBe('about 20 m')
    expect(distancePhrase(84, 'km')).toBe('about 80 m')
    expect(distancePhrase(85, 'km')).toBe('about 90 m')
    expect(distancePhrase(325, 'km')).toBe('about 330 m')
  })

  it('CU-ALERT-54 a place phrase adds the compass word [REQ-12]', () => {
    expect(placePhrase(80, 45, 'mi')).toBe('about 90 yards north-east')
    expect(placePhrase(80, 300, 'km')).toBe('about 80 m north-west')
  })
})

describe('the margin of a distance from a text boundary', () => {
  it('CU-ALERT-70a a distance next to a point where the shown distance changes reports how far it is, otherwise Infinity [REQ-12]', () => {
    // in yards the phrase changes between 41 m (40 yards) and 42 m (50 yards): the boundary is at 41.5 m
    expect(textMargin(41.4, 'mi')).toBeCloseTo(0.1, 6)
    expect(textMargin(41.6, 'mi')).toBeCloseTo(0.1, 6)
    // 14.5 m is where "right here" ends
    expect(textMargin(14.2, 'mi')).toBeCloseTo(0.3, 6)
    // 61 m is in the middle of a band: 60 to 63 m are all "about 70 yards"
    expect(textMargin(61.0, 'mi')).toBe(Infinity)
  })
})

describe('cutting text', () => {
  it('CU-ALERT-55 text over the limit is cut to the limit with an ellipsis as the last character; shorter text is left [REQ-12]', () => {
    expect(cut('abc', 3)).toBe('abc')
    expect(cut('abcd', 3)).toBe('ab…')
    expect(cut('x'.repeat(80), 60)).toBe('x'.repeat(59) + '…')
    expect(cut('x'.repeat(80), 80)).toBe('x'.repeat(80))
  })
})

describe('one place (alerts.md 6.3)', () => {
  it('CU-ALERT-56 the title is the name and the text is the layer, the distance and the compass word [REQ-12]', () => {
    const m = buildAlertModel([place({ bearingDeg: 45 })], 'mi', null, true)
    expect(m.kind).toBe('single')
    expect(m.title).toBe("St Anne's Well")
    expect(m.text).toBe('Holy wells, about 90 yards north-east')
    expect(m.total).toBe(1)
    expect(m.lines).toEqual([])
    expect(m.more).toBeNull()
    expect(m.photo).toBeNull()
    expect(m.credit).toBeNull()
  })

  it('CU-ALERT-57 right here has no compass word in the text [REQ-12]', () => {
    expect(buildAlertModel([place({ distanceM: 9 })], 'mi', null, true).text).toBe('Holy wells, right here')
  })

  it('CU-ALERT-58 the expanded text has the kind when it differs from the layer, the approximate note and the wish list note [REQ-12]', () => {
    const m = buildAlertModel([place({ approx: true, wanted: true })], 'mi', null, true)
    expect(m.bigText).toBe(
      ['Holy wells, about 90 yards north', 'Holy well', 'The position is approximate, so look around.', 'On your list.'].join('\n'),
    )
    expect(buildAlertModel([place({ kind: 'Holy wells' })], 'mi', null, true).bigText).toBe('Holy wells, about 90 yards north')
    expect(buildAlertModel([place({ kind: '' })], 'mi', null, true).bigText).toBe('Holy wells, about 90 yards north')
    expect(buildAlertModel([place({ kind: null })], 'mi', null, true).bigText).toBe('Holy wells, about 90 yards north')
  })

  it('CU-ALERT-59 a name of 80 characters is cut to 60 in the title [REQ-12]', () => {
    const name = 'N'.repeat(80)
    expect(buildAlertModel([place({ name })], 'mi', null, true).title).toBe('N'.repeat(59) + '…')
  })

  it('CU-ALERT-60 a picture and its credit when pictures are on and the credit is complete [REQ-13]', () => {
    const m = buildAlertModel([place()], 'mi', PHOTO, true)
    expect(m.photo).toEqual(PHOTO)
    expect(m.credit).toBe('Photo: A. Person, CC BY-SA 4.0, via Wikimedia Commons')
  })

  it('CU-ALERT-61 no picture when the setting is off, or the artist or licence is empty [REQ-13]', () => {
    expect(buildAlertModel([place()], 'mi', PHOTO, false).photo).toBeNull()
    expect(buildAlertModel([place()], 'mi', { ...PHOTO, artist: '<br>' }, true).photo).toBeNull()
    expect(buildAlertModel([place()], 'mi', { ...PHOTO, licence: ' ' }, true).credit).toBeNull()
  })

  it('CU-ALERT-62 the photo carries the cleaned artist and licence, never the raw markup [REQ-13]', () => {
    const m = buildAlertModel([place()], 'mi', { ...PHOTO, artist: '<a href="x">A.   Person</a>' }, true)
    expect(m.photo?.artist).toBe('A. Person')
  })
})

describe('several places (alerts.md 6.3)', () => {
  const names = ['Ash', 'Beech', 'Cedar', 'Dogwood', 'Elm', 'Fir', 'Gorse', 'Holly']
  const many = (n: number): AlertPlace[] =>
    Array.from({ length: n }, (_, i) => place({ placeId: `p${i}`, name: names[i % 8] + (i >= 8 ? String(i) : ''), distanceM: 20 + i * 10, bearingDeg: i * 45 }))

  it('CU-ALERT-63 two places: the title counts them, the text names both, a line each, no picture [REQ-12]', () => {
    const m = buildAlertModel(many(2), 'mi', PHOTO, true)
    expect(m.kind).toBe('cluster')
    expect(m.title).toBe('2 places near you')
    expect(m.text).toBe('Ash and Beech')
    expect(m.lines).toEqual(['Ash, Holy wells, about 20 yards north', 'Beech, Holy wells, about 30 yards north-east'])
    expect(m.more).toBeNull()
    expect(m.bigText).toBeNull()
    expect(m.photo).toBeNull()
    expect(m.credit).toBeNull()
  })

  it('CU-ALERT-64 three or more: the text names the lead and counts the rest [REQ-12]', () => {
    expect(buildAlertModel(many(3), 'mi', null, true).text).toBe('Ash and 2 more')
    expect(buildAlertModel(many(5), 'mi', null, true).more).toBeNull()
  })

  it('CU-ALERT-65 eight places: total 8, five lines, +3 more [REQ-12]', () => {
    const m = buildAlertModel(many(8), 'mi', null, true)
    expect(m.total).toBe(8)
    expect(m.places).toHaveLength(8)
    expect(m.lines).toHaveLength(5)
    expect(m.more).toBe('+3 more')
    expect(m.title).toBe('8 places near you')
  })

  it('CU-ALERT-66 twenty places: the model holds twelve, the total says twenty [REQ-12]', () => {
    const m = buildAlertModel(many(20), 'mi', null, true)
    expect(m.places).toHaveLength(12)
    expect(m.total).toBe(20)
    expect(m.more).toBe('+15 more')
    expect(m.title).toBe('20 places near you')
  })

  it('CU-ALERT-67 a cluster line is cut at 80 characters [REQ-12]', () => {
    const m = buildAlertModel([place({ name: 'L'.repeat(70) }), place({ placeId: 'q' })], 'mi', null, true)
    expect(m.lines[0]).toHaveLength(80)
    expect(m.lines[0]?.endsWith('…')).toBe(true)
  })
})

describe('other texts', () => {
  it('CU-ALERT-68 the public version of a lock-screen notice [REQ-14]', () => {
    expect(LOCK_SCREEN_PUBLIC).toEqual({ title: 'A place is near you', text: 'Unlock your phone to see which.' })
  })

  it('CU-ALERT-298 far off, yards give way to tenths of a mile at half a mile and metres to tenths of a kilometre at one, as the native text does [REQ-12]', () => {
    const mi = { 14: 'right here', 15: '20 yards north', 790: '860 yards north', 800: '870 yards north', 805: '0.5 miles north', 1530: '1 mile north', 1609: '1 mile north', 1700: '1.1 miles north' }
    for (const [m, words] of Object.entries(mi)) expect(farPhrase(Number(m), 0, 'mi'), m).toBe(words)
    const km = { 14: 'right here', 15: '20 m south', 994: '990 m south', 995: '1 km south', 1240: '1.2 km south', 2000: '2 km south' }
    for (const [m, words] of Object.entries(km)) expect(farPhrase(Number(m), 180, 'km'), m).toBe(words)
  })

  it('CU-ALERT-69 the ongoing notice text for each situation [REQ-12]', () => {
    expect(statusText({ kind: 'waiting' })).toBe('Finding your position…')
    expect(statusText({ kind: 'watching', places: 12, units: 'mi' })).toBe('Watching 12 places within 1 mile')
    expect(statusText({ kind: 'watching', places: 1, units: 'km' })).toBe('Watching 1 place within 2 km')
    expect(statusText({ kind: 'watching', places: 0, units: 'mi' })).toBe('No places to watch within 1 mile')
    const nearest = { id: 'a', name: 'Milestone, A56', distanceM: 630, bearingDeg: 315 }
    expect(statusText({ kind: 'watching', places: 1, units: 'mi', nearest })).toBe('Milestone, A56, 690 yards north-west\nThe only place within 1 mile')
    expect(statusText({ kind: 'watching', places: 12, units: 'km', nearest })).toBe('Milestone, A56, 630 m north-west\nThe nearest of 12 places within 2 km')
    expect(statusText({ kind: 'locationOff' })).toBe('Location is off. Tap to turn it on')
    expect(statusText({ kind: 'batterySaver' })).toBe('Battery Saver is limiting location while the screen is off')
  })
})
