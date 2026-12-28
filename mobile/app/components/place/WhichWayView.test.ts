import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import { makePlaceKit } from '~/lib/place/testkit'
import type { PlaceKit } from '~/lib/place/testkit'
import { wayView } from '~/lib/place/way'
import type { WayInput } from '~/lib/place/way'
import WhichWayView from './WhichWayView.vue'

const PLACE = { lat5: 5445123, lon5: -299871, approx: false }
// About 384 m south-west of the place, which is 420 yd to the north-east of the start.
const START = { lat: 54.45123 - 271.5 / 111194.9, lon: -2.99871 - 271.5 / (111194.9 * Math.cos((54.45123 * Math.PI) / 180)) }

let kit: PlaceKit
let wrappers: VueWrapper[] = []
beforeEach(() => {
  kit = makePlaceKit()
})
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

function input(over: Partial<WayInput> = {}): WayInput {
  return { permission: 'granted', fix: { ...START, accuracyM: 8 }, heading: null, waitedMs: 0, place: PLACE, units: 'mi', ...over }
}

function show(over: Partial<WayInput> = {}, extra: { announcement?: string; visited?: boolean; canLog?: boolean; moreText?: string } = {}) {
  const i = input(over)
  const view = wayView(i)
  const w = mount(WhichWayView, {
    props: { name: 'Sheepfold at Rydal', view, heading: i.heading?.deg ?? null, announcement: extra.announcement ?? '', visited: extra.visited ?? false, canLog: extra.canLog ?? false, moreText: extra.moreText },
    attachTo: document.body,
    global: { plugins: [kit.pinia] },
  })
  wrappers.push(w)
  return w
}

describe('WhichWayView', () => {
  it('CT-WAY-01 with a fix it shows the name, the arrow, the distance in large type, the direction and the GPS accuracy [REQ-06]', () => {
    const w = show()
    expect(w.get('[data-testid=way-to]').text()).toBe(t('way.to', { name: 'Sheepfold at Rydal' }))
    expect(w.get('[data-testid=way-distance]').text()).toBe('420 yd')
    expect(w.get('[data-testid=way-direction]').text()).toBe('north-east')
    expect(w.get('[data-testid=way-gps]').text()).toBe('GPS ±8 m')
    expect(w.find('[data-testid=bearing-arrow]').exists()).toBe(true)
  })

  it('CT-WAY-02 with no compass it says north is at the top; a compass that is unsure asks for the figure of eight [REQ-06]', () => {
    expect(show().get('[data-testid=way-note-northup]').text()).toBe(t('way.northup'))
    const w = show({ heading: { deg: 10, accuracy: 'low' } })
    expect(w.find('[data-testid=way-note-northup]').exists()).toBe(false)
    expect(w.get('[data-testid=way-note-calibrate]').text()).toBe(t('way.calibrate'))
  })

  it('CT-WAY-03 no fix yet shows the waiting words and no distance; later the still-looking words [REQ-06]', () => {
    const w = show({ fix: null })
    expect(w.get('[data-testid=way-status]').text()).toBe(t('way.waiting'))
    expect(w.find('[data-testid=way-distance]').exists()).toBe(false)
    expect(w.find('[data-testid=bearing-arrow]').exists()).toBe(false)
    expect(show({ fix: null, waitedMs: 20_000 }).get('[data-testid=way-status]').text()).toBe(t('way.slow'))
  })

  it('CT-WAY-04 location off for this app says so and shows no distance, while Show on map and Directions are still there [REQ-06]', () => {
    const w = show({ permission: 'denied', fix: null })
    expect(w.get('[data-testid=way-status]').text()).toBe(t('way.denied'))
    expect(w.find('[data-testid=way-distance]').exists()).toBe(false)
    expect(w.find('[data-testid=way-map]').exists()).toBe(true)
    expect(w.find('[data-testid=way-directions]').exists()).toBe(true)
  })

  it('CT-WAY-05 poor accuracy adds the rough line with the figure [REQ-06]', () => {
    const w = show({ fix: { ...START, accuracyM: 72 } })
    expect(w.get('[data-testid=way-note-rough]').text()).toBe(t('way.rough', { n: 72 }))
    expect(show().find('[data-testid=way-note-rough]').exists()).toBe(false)
  })

  it('CT-WAY-06 on arrival it says you are here with the hint, and Mark as visited becomes the primary button; once visited it goes [REQ-06][REQ-09]', async () => {
    const at = { lat: PLACE.lat5 / 1e5, lon: PLACE.lon5 / 1e5, accuracyM: 6 }
    const w = show({ fix: at })
    expect(w.get('[data-testid=way-status]').text()).toBe(t('way.here'))
    expect(w.get('[data-testid=way-hint]').text()).toBe(t('way.here_hint'))
    await w.get('[data-testid=way-visit]').trigger('click')
    expect(w.emitted('visit')).toHaveLength(1)
    expect(show({ fix: at }, { visited: true }).find('[data-testid=way-visit]').exists()).toBe(false)
    expect(show().find('[data-testid=way-visit]').exists()).toBe(false)
    const approx = show({ fix: at, place: { ...PLACE, approx: true } })
    expect(approx.get('[data-testid=way-hint]').text()).toBe(t('way.here_approx'))
  })

  it('CT-WAY-07 Show on map, Open maps app and Back raise their events; the reader line carries the announcement politely [REQ-06]', async () => {
    const w = show({}, { announcement: 'Sheepfold at Rydal is 420 yd away, to the north-east.' })
    await w.get('[data-testid=way-map]').trigger('click')
    expect(w.get('[data-testid=way-directions]').text()).toBe('Open maps app')
    await w.get('[data-testid=way-directions]').trigger('click')
    await w.get('[data-testid=layer-back]').trigger('click')
    expect(w.emitted('show-on-map')).toHaveLength(1)
    expect(w.emitted('directions')).toHaveLength(1)
    expect(w.emitted('back')).toHaveLength(1)
    const live = w.get('[data-testid=way-live]')
    expect(live.attributes('aria-live')).toBe('polite')
    expect(live.text()).toBe('Sheepfold at Rydal is 420 yd away, to the north-east.')
  })

  it('CT-WAY-09 on arrival Mark as visited is the one primary button; once visited, the way back into the visit takes its place, in the words of the card (I-70) [REQ-08][REQ-06]', async () => {
    const at = { lat: PLACE.lat5 / 1e5, lon: PLACE.lon5 / 1e5, accuracyM: 6 }
    const w = show({ fix: at }, { canLog: true })
    expect(w.find('[data-testid=way-log]').exists()).toBe(false)
    const visit = w.get('[data-testid=way-visit]')
    expect(visit.classes()).toContain('primary')
    await visit.trigger('click')
    expect(w.emitted('visit')).toHaveLength(1)
    const done = show({ fix: at }, { canLog: true, visited: true })
    const log = done.get('[data-testid=way-log]')
    expect(log.text()).toBe(t('card.visit.more'))
    expect(log.classes()).toContain('primary')
    await log.trigger('click')
    expect(done.emitted('log')).toHaveLength(1)
    expect(show({ fix: at }, { canLog: true, visited: true, moreText: t('card.visit.more_info') }).get('[data-testid=way-log]').text()).toBe(t('card.visit.more_info'))
    expect(show({}, { canLog: true }).find('[data-testid=way-log]').exists()).toBe(false)
  })

  it('CT-WAY-08 every button has a name [REQ-06]', () => {
    const w = show({ fix: { lat: PLACE.lat5 / 1e5, lon: PLACE.lon5 / 1e5, accuracyM: 6 } })
    expect(w.findAll('button').filter((b) => (b.attributes('aria-label') ?? b.text()).trim() === '')).toHaveLength(0)
  })
})
