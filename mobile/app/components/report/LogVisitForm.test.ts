import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import type { Presence } from '@rocks/core/api'
import { fmtDate } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import { newDraftState, type DraftState } from '~/lib/reports/drafts'
import LogVisitForm from './LogVisitForm.vue'

const TODAY = '2026-12-08'
const PLACE = { id: 'wd-q123', layer: 'sheepfolds', name: 'Sheepfold at Rydal', pos: [54.45123, -2.99871] as const }
const AT: Presence = { band: 'at', distanceM: 25, accuracyM: 10 }
const SIGNED_IN = { configured: true, signedIn: true, online: true }

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

type Props = InstanceType<typeof LogVisitForm>['$props']

/** Mounts the form and plays the parent: each `change` becomes the next state. */
function show(over: Partial<Props> = {}, state?: DraftState) {
  const s = state ?? newDraftState({ id: 'r1', place: { ...PLACE }, day: TODAY, nowMs: 0 })
  let w: VueWrapper | null = null
  const onChange = (next: DraftState): void => void w?.setProps({ state: next })
  w = mount(LogVisitForm, {
    props: { name: PLACE.name, layerKey: 'sheepfolds', placePos: PLACE.pos, state: s, today: TODAY, presence: AT, units: 'mi', send: SIGNED_IN, onChange, ...over },
    attachTo: document.body,
  })
  wrappers.push(w)
  return w
}
const lastState = (w: VueWrapper): DraftState => (w.props() as { state: DraftState }).state
const rowsShown = (w: VueWrapper): string[] =>
  w.findAll('[data-testid^="log-row-"]').map((x) => (x.attributes('data-testid') ?? '').replace('log-row-', ''))

describe('LogVisitForm', () => {
  it('CT-LOG-01 shows exactly the rows of the part matrix for each outcome [REQ-08]', async () => {
    const w = show()
    expect(rowsShown(w)).toEqual([])
    await w.get('[data-testid="log-outcome-found"]').setValue(true)
    expect(rowsShown(w)).toEqual(['condition', 'needs', 'access', 'position', 'details', 'note', 'also-visited'])
    await w.get('[data-testid="log-outcome-not_found"]').setValue(true)
    expect(rowsShown(w)).toEqual(['gone', 'access', 'position', 'details', 'note'])
    await w.get('[data-testid="log-outcome-not_looked"]').setValue(true)
    expect(rowsShown(w)).toEqual(['position', 'details', 'note'])
    // "I can show where it is" is offered for a find only.
    expect(w.find('[data-testid="log-position-fixed"]').exists()).toBe(false)
    expect(w.find('[data-testid="log-position-wrong"]').exists()).toBe(true)
  })

  it('CT-LOG-02 changing the outcome clears what no longer fits and says so with log.cleared [REQ-08]', async () => {
    const w = show()
    await w.get('[data-testid="log-outcome-found"]').setValue(true)
    expect(w.find('[data-testid="log-cleared"]').exists()).toBe(false)
    await w.get('[data-testid="log-cond-fair"]').setValue(true)
    await w.get('[data-testid="log-need-repair"]').setValue(true)
    await w.get('[data-testid="log-access-open"]').setValue(true)
    await w.get('[data-testid="log-outcome-not_looked"]').setValue(true)
    expect(w.get('[data-testid="log-cleared"]').text()).toBe(t('log.cleared'))
    const d = lastState(w).draft
    expect([d.outcome, d.condition, d.needs, d.access]).toEqual(['not_looked', undefined, [], undefined])
  })

  it('CT-LOG-03 the button word and the hint follow signed in, signed out, offline and no server [REQ-08][REQ-07]', () => {
    const cases = [
      [SIGNED_IN, 'log.send', null],
      [{ configured: true, signedIn: false, online: true }, 'log.save', 'log.hint_signedout'],
      [{ configured: true, signedIn: true, online: false }, 'log.save', 'log.hint_offline'],
      [{ configured: false, signedIn: false, online: true }, 'log.save', 'log.hint_noserver'],
    ] as const
    for (const [send, button, hint] of cases) {
      const w = show({ send })
      expect(w.get('[data-testid="log-send"]').text()).toBe(t(button))
      if (hint === null) expect(w.find('[data-testid="log-hint"]').exists()).toBe(false)
      else expect(w.get('[data-testid="log-hint"]').text()).toBe(t(hint))
    }
  })

  it('CT-LOG-04 the condition glosses are the weathering set on Goldsworthy and land art and the default elsewhere [REQ-08]', async () => {
    for (const [layerKey, set] of [['goldsworthy', 'gloss_art'], ['landart', 'gloss_art'], ['sheepfolds', 'gloss']] as const) {
      const w = show({ layerKey })
      await w.get('[data-testid="log-outcome-found"]').setValue(true)
      expect(w.get('[data-testid="log-gloss-fair"]').text()).toBe(t(`log.cond.${set}.fair`))
      expect(w.get('[data-testid="log-gloss-very_poor"]').text()).toBe(t(`log.cond.${set}.very_poor`))
    }
  })

  it('CT-LOG-05 "It has gone" is enabled only at the place; near it is locked with gone.locked, with no fix it waits [REQ-08][REQ-14]', async () => {
    const at = show()
    await at.get('[data-testid="log-outcome-not_found"]').setValue(true)
    expect(at.get('[data-testid="log-gone"]').attributes('disabled')).toBeUndefined()
    await at.get('[data-testid="log-gone"]').setValue(true)
    expect(lastState(at).draft.gone).toBe(true)

    const near = show({ presence: { band: 'near', distanceM: 200, accuracyM: 10 } })
    await near.get('[data-testid="log-outcome-not_found"]').setValue(true)
    expect(near.get('[data-testid="log-gone"]').attributes('disabled')).toBeDefined()
    expect(near.get('[data-testid="log-gone-locked"]').text()).toBe(t('log.gone.locked'))

    const finding = show({ presence: { band: 'unknown' }, finding: true })
    await finding.get('[data-testid="log-outcome-not_found"]').setValue(true)
    expect(finding.get('[data-testid="log-gone-waiting"]').text()).toBe(t('log.gone.waiting'))
    expect(finding.get('[data-testid="log-presence"]').text()).toBe(t('log.pos.finding'))
  })

  it('CT-LOG-06 the public warning shows only when a note, a position, the pin-wrong detail or a detail is present [REQ-08]', async () => {
    const w = show()
    await w.get('[data-testid="log-outcome-found"]').setValue(true)
    await w.get('[data-testid="log-cond-good"]').setValue(true)
    expect(w.find('[data-testid="log-public-warn"]').exists()).toBe(false)
    await w.get('[data-testid="log-position-wrong"]').setValue(true)
    expect(w.get('[data-testid="log-public-warn"]').text()).toBe(t('log.public_warn'))
    await w.get('[data-testid="log-position-ok"]').setValue(true)
    expect(w.find('[data-testid="log-public-warn"]').exists()).toBe(false)
    await w.get('[data-testid="log-note"]').setValue('Moss on the wall.')
    expect(w.find('[data-testid="log-public-warn"]').exists()).toBe(true)
  })

  it('CT-LOG-07 Send with nothing chosen shows outcome.required and moves focus to the group; nothing is emitted [REQ-08]', async () => {
    const w = show()
    await w.get('[data-testid="log-send"]').trigger('click')
    await w.vm.$nextTick()
    expect(w.get('[data-testid="log-outcome-required"]').text()).toBe(t('log.outcome.required'))
    expect(document.activeElement).toBe(w.get('[data-testid="log-outcome"]').element)
    expect(w.emitted('send')).toBeUndefined()
    await w.get('[data-testid="log-outcome-found"]').setValue(true)
    await w.get('[data-testid="log-send"]').trigger('click')
    expect(w.emitted('send')).toHaveLength(1)
  })

  it('CT-LOG-08 the note counts down under 100 left, says how many too many and disables Send when over [REQ-08]', async () => {
    const w = show()
    await w.get('[data-testid="log-outcome-found"]').setValue(true)
    await w.get('[data-testid="log-note"]').setValue('a'.repeat(450))
    expect(w.get('[data-testid="log-note-count"]').text()).toBe(t('log.note.left', { n: 50 }))
    await w.get('[data-testid="log-note"]').setValue('a'.repeat(503))
    expect(w.get('[data-testid="log-note-count"]').text()).toBe(t('log.note.over', { n: 3 }))
    expect(w.get('[data-testid="log-send"]').attributes('disabled')).toBeDefined()
  })

  it('CT-LOG-09 a ticked detail opens its box; an empty box says details.need_text on Send; five is the most [REQ-08]', async () => {
    const w = show()
    await w.get('[data-testid="log-outcome-found"]').setValue(true)
    await w.get('[data-testid="log-detail-name"]').setValue(true)
    expect(w.get('[data-testid="log-row-details"]').text()).toContain(t('log.details.text', { field: t('log.details.name') }))
    await w.get('[data-testid="log-send"]').trigger('click')
    expect(w.get('[data-testid="log-detail-need-name"]').text()).toBe(t('log.details.need_text'))
    expect(w.emitted('send')).toBeUndefined()
    await w.get('[data-testid="log-detail-text-name"]').setValue('It is called Rydal Fold.')
    for (const f of ['kind', 'year', 'artist', 'description']) await w.get(`[data-testid="log-detail-${f}"]`).setValue(true)
    expect(w.get('[data-testid="log-detail-layer"]').attributes('disabled')).toBeDefined()
    expect(w.get('[data-testid="log-details-max"]').text()).toBe(t('log.details.max'))
  })

  it('CT-LOG-10 ticking a need shows its hand-off sentence [REQ-08]', async () => {
    const w = show()
    await w.get('[data-testid="log-outcome-found"]').setValue(true)
    await w.get('[data-testid="log-need-safety"]').setValue(true)
    await w.get('[data-testid="log-need-clean"]').setValue(true)
    const helps = w.findAll('.help').map((x) => x.text())
    expect(helps).toEqual([t('log.needs.help_clean'), t('log.needs.help_safety')])
  })

  it('CT-LOG-11 the position check: today in words without coordinates, a past day says it is not used, no fix offers Check my position [REQ-14]', async () => {
    const w = show()
    // the presence here is the first 25 m step, which is the place itself: "right here" (AU-LOGMODEL-27)
    expect(w.get('[data-testid="log-presence"]').text()).toBe(t('log.pos.at', { about: t('notify.phrase.here'), n: 10 }))
    expect(w.text()).toContain(t('log.pos.note'))
    expect(w.text()).not.toMatch(/54\.45|2\.998/)
    expect(w.get('[data-testid="log-day"]').text()).toBe(t('log.when.today', { date: fmtDate(TODAY, 'long') }))

    const past = show({}, { ...newDraftState({ id: 'r2', place: { ...PLACE }, day: '2026-12-01', nowMs: 0 }) })
    expect(past.get('[data-testid="log-presence"]').text()).toBe(t('log.pos.past'))
    expect(past.get('[data-testid="log-day"]').text()).toBe(t('log.when.on', { date: fmtDate('2026-12-01', 'long') }))

    const none = show({ presence: { band: 'unknown' } })
    expect(none.get('[data-testid="log-presence"]').text()).toBe(t('log.pos.none'))
    await none.get('[data-testid="log-check-position"]').trigger('click')
    expect(none.emitted('check-position')).toHaveLength(1)
  })

  it('CT-LOG-12 the date is changed with the native picker, never after today nor more than a year back [REQ-08]', async () => {
    const w = show()
    await w.get('[data-testid="log-day-change"]').trigger('click')
    const input = w.get('[data-testid="log-day-input"]')
    expect([input.attributes('min'), input.attributes('max')]).toEqual(['2025-12-08', TODAY])
    await input.setValue('2026-12-09')
    expect(lastState(w).day).toBe(TODAY)
    await input.setValue('2026-11-30')
    expect(lastState(w).day).toBe('2026-11-30')
  })

  it('CT-LOG-13 "I can show where it is" offers my position with its accuracy and the map; a chosen one shows with its distance and Clear [REQ-08]', async () => {
    const w = show({ fixAccuracy: 7.2 })
    await w.get('[data-testid="log-outcome-found"]').setValue(true)
    await w.get('[data-testid="log-position-fixed"]').setValue(true)
    expect(w.get('[data-testid="log-position-mine"]').text()).toBe(t('log.position.use_mine', { n: 8 }))
    await w.get('[data-testid="log-position-pick"]').trigger('click')
    expect(w.emitted('pick')).toHaveLength(1)
    await w.setProps({ state: { ...lastState(w), draft: { ...lastState(w).draft, position: { lat: 54.45943, lon: -2.99871, method: 'map' } } } })
    expect(w.get('[data-testid="log-position-set"]').text()).toBe(t('log.position.set', { lat: '54.45943', lon: '-2.99871' }))
    expect(w.get('[data-testid="log-position-far"]').text()).toMatch(/Check it before you send/)
    await w.get('[data-testid="log-position-clear"]').trigger('click')
    expect(lastState(w).draft.position).toBeUndefined()
    expect(w.find('[data-testid="log-position-fix"]').exists()).toBe(true)
  })

  it('CT-LOG-14 "Also mark it visited" is offered for a find of a place not yet visited, ticked by default [REQ-08][REQ-09]', async () => {
    const w = show()
    await w.get('[data-testid="log-outcome-found"]').setValue(true)
    expect((w.get('[data-testid="log-also-visited"]').element as HTMLInputElement).checked).toBe(true)
    const visited = show({ alreadyVisited: true })
    await visited.get('[data-testid="log-outcome-found"]').setValue(true)
    expect(visited.find('[data-testid="log-also-visited"]').exists()).toBe(false)
  })

  it('CT-LOG-15 while sending the button says Sending and cannot be pressed; an error shows above it [REQ-08]', async () => {
    const w = show({ busy: true, error: 'You have already sent five reports about this place today.' })
    const b = w.get('[data-testid="log-send"]')
    expect(b.text()).toBe(t('log.sending'))
    expect(b.attributes('disabled')).toBeDefined()
    expect(w.get('[data-testid="log-error"]').text()).toBe(t('log.err.too_many_for_place'))
  })

  it('CT-LOG-16 found and not found say the phone\'s position is sent with its accuracy, or none, or off, and the box emits the choice; did not look has no box (I-31) [REQ-14]', async () => {
    const fix = { lat: 54.45141, lon: -2.99871, accuracyM: 8 }
    const w = show({ fix, sendFix: true })
    expect(w.find('[data-testid="log-fix-line"]').exists()).toBe(false)
    for (const o of ['found', 'not_found'] as const) {
      await w.get(`[data-testid="log-outcome-${o}"]`).setValue(true)
      expect(w.get('[data-testid="log-fix-line"]').text()).toBe(t('log.fix.on', { n: 8 }))
      expect((w.get('[data-testid="log-fix-send"]').element as HTMLInputElement).checked).toBe(true)
    }
    expect(w.text()).not.toMatch(/54\.4514|2\.9987/)
    await w.get('[data-testid="log-fix-send"]').setValue(false)
    expect(w.emitted('send-fix')).toEqual([[false]])
    await w.setProps({ sendFix: false })
    expect(w.get('[data-testid="log-fix-line"]').text()).toBe(t('log.fix.off'))
    await w.setProps({ sendFix: true, fix: null })
    expect(w.get('[data-testid="log-fix-line"]').text()).toBe(t('log.fix.none'))
    await w.get('[data-testid="log-outcome-not_looked"]').setValue(true)
    expect(w.get('[data-testid="log-fix-line"]').text()).toBe(t('log.fix.not_looked'))
    expect(w.find('[data-testid="log-fix-send"]').exists()).toBe(false)
  })
})
