import { describe, expect, it } from 'vitest'
import { t } from '@rocks/core/text'
import { emptyDraft, reasonWords, type ReportDraft } from '@rocks/core/reports'
import { afterSubmit, farLine, issueText, positionMode, proposePosition, setPositionMode } from './logFlow'

const PLACE: readonly [number, number] = [54.45123, -2.99871]
/** A point `m` metres due north of the place. */
const north = (m: number): { lat: number; lon: number } => ({ lat: PLACE[0] + m / 111195, lon: PLACE[1] })
const draft = (over: Partial<ReportDraft> = {}): ReportDraft => ({ ...emptyDraft(), outcome: 'found', ...over })
const yes = async (): Promise<boolean> => true
const no = async (): Promise<boolean> => false

describe('the position row', () => {
  it('AU-LOGFLOW-01 the mode follows the draft: a new position is "fixed", the pin-wrong detail is "wrong", else "ok" [REQ-08]', () => {
    expect(positionMode(draft(), false)).toBe('ok')
    expect(positionMode(draft(), true)).toBe('fixed')
    expect(positionMode(draft({ details: [{ field: 'position', text: '' }] }), false)).toBe('wrong')
    expect(positionMode(draft({ position: { ...north(40), method: 'map' } }), false)).toBe('fixed')
  })

  it('AU-LOGFLOW-02 choosing a mode keeps only what that mode means: wrong drops a new position, ok drops both [REQ-08]', () => {
    const fixed = draft({ position: { ...north(40), method: 'map' } })
    const wrong = setPositionMode(fixed, 'wrong')
    expect(wrong.position).toBeUndefined()
    expect(wrong.details).toEqual([{ field: 'position', text: '' }])
    expect(setPositionMode(wrong, 'fixed').details).toEqual([])
    const ok = setPositionMode({ ...wrong, position: { ...north(40), method: 'map' } }, 'ok')
    expect(ok.position).toBeUndefined()
    expect(ok.details).toEqual([])
  })
})

describe('proposePosition', () => {
  it('AU-LOGFLOW-03 my position needs GPS of 50 m or better, and is kept with its accuracy [REQ-08][REQ-14]', async () => {
    const rough = await proposePosition(draft(), PLACE, { ...north(40), method: 'gps', accuracyM: 63.2 }, { units: 'km', confirmFar: yes })
    expect(rough).toEqual({ kind: 'refused', message: t('log.position.rough', { n: 64 }) })
    const good = await proposePosition(draft(), PLACE, { ...north(40), method: 'gps', accuracyM: 7.4 }, { units: 'km', confirmFar: yes })
    expect(good.kind).toBe('set')
    if (good.kind === 'set') expect(good.draft.position).toEqual({ ...north(40), method: 'gps', accuracyM: 8 })
  })

  it('AU-LOGFLOW-04 under 5 m and over 50 km are refused with their words; a map position carries no accuracy [REQ-08]', async () => {
    const small = await proposePosition(draft(), PLACE, { ...north(2), method: 'map' }, { units: 'km', confirmFar: yes })
    expect(small).toEqual({ kind: 'refused', message: t('log.position.too_small') })
    const far = await proposePosition(draft(), PLACE, { ...north(60_000), method: 'map' }, { units: 'km', confirmFar: yes })
    expect(far).toEqual({ kind: 'refused', message: t('log.position.too_far') })
    const ok = await proposePosition(draft(), PLACE, { ...north(100), method: 'map', accuracyM: 9 }, { units: 'km', confirmFar: yes })
    expect(ok.kind === 'set' && ok.draft.position).toEqual({ ...north(100), method: 'map' })
  })

  it('AU-LOGFLOW-05 over 5 km asks first; "Choose again" keeps the draft as it was [REQ-08]', async () => {
    const asked: string[] = []
    const d = draft({ details: [{ field: 'position', text: '' }] })
    const r = await proposePosition(d, PLACE, { ...north(8_000), method: 'map' }, { units: 'km', confirmFar: async (x) => (asked.push(x), false) })
    expect(r).toEqual({ kind: 'cancelled' })
    expect(asked).toHaveLength(1)
    const r2 = await proposePosition(d, PLACE, { ...north(8_000), method: 'map' }, { units: 'km', confirmFar: yes })
    expect(r2.kind).toBe('set')
    if (r2.kind === 'set') expect(r2.draft.details).toEqual([])
    const r3 = await proposePosition(d, PLACE, { ...north(800), method: 'map' }, { units: 'km', confirmFar: no })
    expect(r3.kind).toBe('set')
  })

  it('AU-LOGFLOW-06 the line under a new position: plain under 500 m, a warning above it, nothing without one [REQ-08]', () => {
    expect(farLine(PLACE, draft(), 'km')).toBeNull()
    const near = farLine(PLACE, draft({ position: { ...north(100), method: 'map' } }), 'km')
    expect(near?.key).toBe('log.position.set_far')
    const warn = farLine(PLACE, draft({ position: { ...north(900), method: 'map' } }), 'km')
    expect(warn?.key).toBe('log.position.far_warn')
  })
})

describe('words for a report that cannot be sent as written', () => {
  it('AU-LOGFLOW-07 each draft issue has plain words, a refusal reason uses the reason words [REQ-08]', () => {
    expect(issueText('no_outcome')).toBe(t('log.outcome.required'))
    expect(issueText('not_looked_needs_text')).toBe(t('log.outcome.not_looked_needs'))
    expect(issueText('position_not_moved')).toBe(t('log.position.too_small'))
    expect(issueText('position_too_far')).toBe(t('log.position.too_far'))
    expect(issueText('too_many_details')).toBe(t('log.details.max'))
    expect(issueText('rejected', 'bad_length')).toBe(t('log.err.invalid', { reason: reasonWords('bad_length') }))
    for (const i of ['gps_position_needs_accuracy', 'position_outside_area', 'note_too_long', 'note_too_many_lines', 'detail_too_long'] as const) {
      expect(issueText(i)).toMatch(/^This report could not be sent: .+\.$/)
    }
  })
})

describe('afterSubmit', () => {
  it('AU-LOGFLOW-08 sent and saved close with their snackbar; signed out asks to sign in; a refusal stays open with its words [REQ-08]', () => {
    expect(afterSubmit({ kind: 'sent' })).toEqual({ close: true, toast: t('log.sent'), signIn: false, error: null, focusOutcome: false })
    for (const why of ['offline', 'retry', 'noserver'] as const) {
      expect(afterSubmit({ kind: 'saved', why })).toMatchObject({ close: true, toast: t('log.saved'), signIn: false })
    }
    expect(afterSubmit({ kind: 'saved', why: 'signedout' })).toMatchObject({ close: true, toast: null, signIn: true })
    expect(afterSubmit({ kind: 'refused', text: 'No.', code: 'too_many_for_place' })).toMatchObject({ close: false, error: 'No.' })
    expect(afterSubmit({ kind: 'gone_locked' })).toMatchObject({ close: false, error: t('log.gone.locked') })
    // I-25: signed out nothing was written; the sheet stays and says so.
    expect(afterSubmit({ kind: 'needs_signin' })).toMatchObject({ close: false, toast: null, error: t('log.signin_needed') })
    expect(afterSubmit({ kind: 'invalid', issue: 'no_outcome' })).toMatchObject({ close: false, error: t('log.outcome.required'), focusOutcome: true })
    expect(afterSubmit({ kind: 'unavailable' })).toMatchObject({ close: false, error: t('error.unknown') })
  })

  it('AU-LOGFLOW-09 photos that could not go with the report are kept and the person is told: the snackbar says so in place of the report\'s own, and a report kept for an update says it too (review 4, A1) [REQ-22][REQ-08]', () => {
    expect(afterSubmit({ kind: 'sent', photosKept: 2 })).toEqual({ close: true, toast: t('log.photos_kept'), signIn: false, error: null, focusOutcome: false })
    expect(afterSubmit({ kind: 'saved', why: 'offline', photosKept: 1 })).toMatchObject({ close: true, toast: t('log.photos_kept') })
    expect(afterSubmit({ kind: 'saved', why: 'signedout', photosKept: 1 })).toMatchObject({ close: true, toast: t('log.photos_kept'), signIn: true })
    expect(afterSubmit({ kind: 'refused', text: 'Update the app.', code: 'upgrade_required', photosKept: 1 })).toMatchObject({ close: false, error: `Update the app. ${t('log.photos_kept')}` })
    expect(t('log.photos_kept')).not.toBe('log.photos_kept')
  })
})
