import { describe, expect, it } from 'vitest'
import { derivePresence, emptyDraft, fixWillSend, type ReportDraft } from '@rocks/core/reports'
import {
  addDetail,
  dateBounds,
  fixLine,
  glossKind,
  goneState,
  helpFor,
  isEntered,
  presenceLine,
  proposalCheck,
  removeDetail,
  sendHint,
  setDetailText,
  setPositionWrong,
  showPublicWarning,
  toggleNeed,
  visibleRows,
} from './logModel'

describe('visibleRows: the part matrix drawn as the sheet\'s rows (ux.md S-12, api.md D-API-30)', () => {
  const rows = (o: Parameters<typeof visibleRows>[0]) => visibleRows(o)

  it('AU-LOGMODEL-01 before an outcome is chosen only the outcome and the date and position check show [REQ-08]', () => {
    expect(rows(null)).toEqual(['when'])
  })

  it('AU-LOGMODEL-02 found shows condition, needs, access, position, details and note, and the also-visited tick [REQ-08]', () => {
    expect(rows('found')).toEqual(['when', 'condition', 'needs', 'access', 'position', 'details', 'note', 'alsoVisited'])
  })

  it('AU-LOGMODEL-03 could not find shows gone and access, but no condition, needs or also-visited [REQ-08]', () => {
    expect(rows('not_found')).toEqual(['when', 'gone', 'access', 'position', 'details', 'note'])
  })

  it('AU-LOGMODEL-04 did not look shows only the date, the pin being wrong, details and a note [REQ-08]', () => {
    expect(rows('not_looked')).toEqual(['when', 'position', 'details', 'note'])
  })
})

describe('glossKind: the wording of the condition scale depends on the layer (D-UX-30)', () => {
  it('AU-LOGMODEL-05 Goldsworthy and land art use the weathering words, every other layer the default ones [REQ-08]', () => {
    expect(glossKind('goldsworthy')).toBe('art')
    expect(glossKind('landart')).toBe('art')
    for (const k of ['plaques', 'wells', 'artwork', 'gormley', '']) expect(glossKind(k)).toBe('default')
  })
})

describe('sendHint: the button word and the line under it', () => {
  it('AU-LOGMODEL-06 signed in, online, with a server: Send report and no hint [REQ-08]', () => {
    expect(sendHint({ configured: true, signedIn: true, online: true })).toEqual({ button: 'log.send', hint: null })
  })
  it('AU-LOGMODEL-07 offline: Save report and the offline line [REQ-08]', () => {
    expect(sendHint({ configured: true, signedIn: true, online: false })).toEqual({ button: 'log.save', hint: 'log.hint_offline' })
  })
  it('AU-LOGMODEL-08 signed out: Save report and the signed-out line, online or not [REQ-08]', () => {
    expect(sendHint({ configured: true, signedIn: false, online: true })).toEqual({ button: 'log.save', hint: 'log.hint_signedout' })
    expect(sendHint({ configured: true, signedIn: false, online: false })).toEqual({ button: 'log.save', hint: 'log.hint_signedout' })
  })
  it('AU-LOGMODEL-09 no server address: Save report and the no-server line whatever else is true [REQ-08]', () => {
    for (const s of [true, false]) for (const o of [true, false]) expect(sendHint({ configured: false, signedIn: s, online: o })).toEqual({ button: 'log.save', hint: 'log.hint_noserver' })
  })
})

describe('proposalCheck: a new position for the pin (ux.md S-12 rules)', () => {
  const place: [number, number] = [54.45123, -2.99871]
  const north = (m: number): [number, number] => [place[0] + m / 111195, place[1]]

  it('AU-LOGMODEL-10 under 5 metres is the same spot and is refused [REQ-08]', () => {
    expect(proposalCheck(place, north(2))).toMatchObject({ verdict: 'too_small' })
    expect(proposalCheck(place, place)).toMatchObject({ verdict: 'too_small' })
  })
  it('AU-LOGMODEL-11 over 50 kilometres is refused [REQ-08]', () => {
    expect(proposalCheck(place, north(51000))).toMatchObject({ verdict: 'too_far' })
  })
  it('AU-LOGMODEL-12 5 m to 500 m is fine, over 500 m warns, over 5 km asks first [REQ-08]', () => {
    expect(proposalCheck(place, north(30))).toMatchObject({ verdict: 'ok' })
    expect(proposalCheck(place, north(499))).toMatchObject({ verdict: 'ok' })
    expect(proposalCheck(place, north(900))).toMatchObject({ verdict: 'warn' })
    expect(proposalCheck(place, north(4900))).toMatchObject({ verdict: 'warn' })
    expect(proposalCheck(place, north(6000))).toMatchObject({ verdict: 'confirm' })
    expect(proposalCheck(place, north(49000))).toMatchObject({ verdict: 'confirm' })
  })
  it('AU-LOGMODEL-13 the distance is given for the words [REQ-08]', () => {
    const c = proposalCheck(place, north(900))
    expect(c.distanceM).toBeGreaterThan(890)
    expect(c.distanceM).toBeLessThan(910)
  })
})

describe('presenceLine: what the position check says (ux.md S-12 rules)', () => {
  it('AU-LOGMODEL-14 at and near say how far and how good the GPS is [REQ-14]', () => {
    expect(presenceLine({ band: 'at', distanceM: 50, accuracyM: 10 }, { units: 'mi', dayIsToday: true })).toEqual({
      key: 'log.pos.at',
      params: { about: 'about 50 yards', n: 10 },
    })
    expect(presenceLine({ band: 'near', distanceM: 300, accuracyM: 20 }, { units: 'km', dayIsToday: true })).toEqual({
      key: 'log.pos.near',
      params: { about: 'about 300 m', n: 20 },
    })
  })
  it('AU-LOGMODEL-27 a phone standing on the place\'s own position reads right here, not the first step rounded up to 25 m ("about 30 yards") [REQ-14]', () => {
    // The emulator's position at the place's listed point is a few centimetres off after its own rounding: the
    // presence rule rounds that up to the first step of 25 m, which only says "within 25 m".
    const presence = derivePresence(
      { lat: 54.914120001, lon: -1.589260001, accuracyM: 5, atMs: 1_000 },
      { lat: 54.91412, lon: -1.58926, approximate: false },
      { nowMs: 2_000, dayIsToday: true, permission: 'granted' },
    )
    expect(presence).toEqual({ band: 'at', distanceM: 25, accuracyM: 5 })
    expect(presenceLine(presence, { units: 'mi', dayIsToday: true }).params.about).toBe('right here')
    expect(presenceLine(presence, { units: 'km', dayIsToday: true }).params.about).toBe('right here')
    // The next step is still a distance.
    expect(presenceLine({ band: 'at', distanceM: 50, accuracyM: 5 }, { units: 'km', dayIsToday: true }).params.about).toBe('about 50 m')
  })
  it('AU-LOGMODEL-15 away and unknown have their own lines, and a visit on another day says only today\'s position is used [REQ-14]', () => {
    expect(presenceLine({ band: 'away' }, { units: 'mi', dayIsToday: true })).toEqual({ key: 'log.pos.away', params: {} })
    expect(presenceLine({ band: 'unknown' }, { units: 'mi', dayIsToday: true })).toEqual({ key: 'log.pos.none', params: {} })
    expect(presenceLine({ band: 'at', distanceM: 25, accuracyM: 5 }, { units: 'mi', dayIsToday: false })).toEqual({ key: 'log.pos.past', params: {} })
  })
})

describe('fixLine: what the sheet says about sending the phone\'s position (decision I-31)', () => {
  const fix = { lat: 51.50741, lon: -0.12771, accuracyM: 8 }
  it('AU-LOGMODEL-17 found and not found say it is sent with its accuracy, or that there is none, or that it is off, with the box [REQ-14]', () => {
    for (const o of ['found', 'not_found'] as const) {
      expect(fixLine(o, fix, true)).toEqual({ box: true, line: { key: 'log.fix.on', params: { n: 8 } } })
      expect(fixLine(o, null, true)).toEqual({ box: true, line: { key: 'log.fix.none', params: {} } })
      expect(fixLine(o, fix, false)).toEqual({ box: true, line: { key: 'log.fix.off', params: {} } })
      expect(fixLine(o, null, false)).toEqual({ box: true, line: { key: 'log.fix.off', params: {} } })
    }
  })
  it('AU-LOGMODEL-18 did not look says it never carries one and has no box; nothing before an outcome [REQ-14]', () => {
    expect(fixLine('not_looked', fix, true)).toEqual({ box: false, line: { key: 'log.fix.not_looked', params: {} } })
    expect(fixLine(null, fix, true)).toBeNull()
  })
  it('AU-LOGMODEL-19 the line says "sent" exactly when core\'s fixWillSend would carry it [REQ-14]', () => {
    for (const o of ['found', 'not_found', 'not_looked', null] as const) {
      for (const f of [fix, null]) {
        for (const on of [true, false]) expect(fixLine(o, f, on)?.line.key === 'log.fix.on', `${o} ${f === null} ${on}`).toBe(fixWillSend(o, f, on))
      }
    }
  })
})

describe('goneState: "It has gone" is only for someone who was there (ux.md S-12)', () => {
  it('AU-LOGMODEL-16 enabled at the place, locked elsewhere, waiting with no fix yet [REQ-14]', () => {
    expect(goneState('at', false)).toBe('enabled')
    expect(goneState('near', false)).toBe('locked')
    expect(goneState('away', false)).toBe('locked')
    expect(goneState('unknown', false)).toBe('locked')
    expect(goneState('unknown', true)).toBe('waiting')
  })
})

describe('draft edits', () => {
  const base = (): ReportDraft => ({ ...emptyDraft(), outcome: 'found' })

  it('AU-LOGMODEL-20 ticking a need adds it once and unticking removes it [REQ-08]', () => {
    let d = toggleNeed(base(), 'clean', true)
    d = toggleNeed(d, 'clean', true)
    d = toggleNeed(d, 'path', true)
    expect(d.needs).toEqual(['clean', 'path'])
    expect(toggleNeed(d, 'clean', false).needs).toEqual(['path'])
  })

  it('AU-LOGMODEL-21 help sentences follow the ticked needs, in the order the screen lists them [REQ-08]', () => {
    expect(helpFor(['safety', 'repair', 'signage'])).toEqual(['log.needs.help_repair', 'log.needs.help_safety'])
    expect(helpFor(['path', 'clean'])).toEqual(['log.needs.help_clean', 'log.needs.help_path'])
    expect(helpFor([])).toEqual([])
  })

  it('AU-LOGMODEL-22 a detail is added with an empty box, once per field, "something else" once, five at most [REQ-08]', () => {
    let d = base()
    d = addDetail(d, 'name')
    d = addDetail(d, 'name')
    expect(d.details).toEqual([{ field: 'name', text: '' }])
    d = addDetail(d, 'other')
    d = addDetail(d, 'other')
    expect(d.details.map((x) => x.field)).toEqual(['name', 'other'])
    for (const f of ['kind', 'year', 'artist', 'description'] as const) d = addDetail(d, f)
    expect(d.details).toHaveLength(5)
    expect(addDetail(d, 'layer').details).toHaveLength(5)
  })

  it('AU-LOGMODEL-23 the text of a detail is set by field and removed with the tick [REQ-08]', () => {
    let d = addDetail(base(), 'year')
    d = setDetailText(d, 'year', 'It says 1902')
    expect(d.details).toEqual([{ field: 'year', text: 'It says 1902' }])
    expect(removeDetail(d, 'year').details).toEqual([])
  })

  it('AU-LOGMODEL-24 "the pin is in the wrong place" is the position detail with no text, and it counts towards the five [REQ-08]', () => {
    let d = setPositionWrong(base(), true)
    expect(d.details).toEqual([{ field: 'position', text: '' }])
    d = setPositionWrong(d, true)
    expect(d.details).toHaveLength(1)
    expect(setPositionWrong(d, false).details).toEqual([])
    let full = base()
    for (const f of ['name', 'kind', 'year', 'artist', 'description'] as const) full = addDetail(full, f)
    expect(setPositionWrong(full, true).details).toHaveLength(5)
  })

  it('AU-LOGMODEL-25 the public warning shows when a note, a new position or a detail is present [REQ-14]', () => {
    expect(showPublicWarning(base())).toBe(false)
    expect(showPublicWarning({ ...base(), condition: 'good', needs: ['clean'], access: 'open' })).toBe(false)
    expect(showPublicWarning({ ...base(), note: ' hello ' })).toBe(true)
    expect(showPublicWarning({ ...base(), note: '   ' })).toBe(false)
    expect(showPublicWarning({ ...base(), position: { lat: 1, lon: 1, method: 'map' } })).toBe(true)
    expect(showPublicWarning(setPositionWrong(base(), true))).toBe(true)
    expect(showPublicWarning(addDetail(base(), 'name'))).toBe(true)
  })

  it('AU-LOGMODEL-26 something has been entered once anything but the outcome is set, or the outcome itself [REQ-08]', () => {
    expect(isEntered(emptyDraft())).toBe(false)
    expect(isEntered(base())).toBe(true)
    expect(isEntered({ ...emptyDraft(), note: '   ' })).toBe(false)
    expect(isEntered({ ...emptyDraft(), note: 'x' })).toBe(true)
  })
})

describe('dateBounds', () => {
  it('AU-LOGMODEL-30 a visit is not after today and not more than a year back [REQ-08]', () => {
    expect(dateBounds('2026-12-08')).toEqual({ min: '2025-12-08', max: '2026-12-08' })
  })
})
