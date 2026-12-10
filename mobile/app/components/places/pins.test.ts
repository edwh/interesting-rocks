// The square pin of a place the person added (new-places.md section 2 step 6, ux.md S-08 "The pin"): a rounded square in each
// state's look, never a circle, never a badge, on a pane of its own between the public pins and the position, named
// place_mine.pin_label; drawn only while the public data does not hold the place. CT-PLACE-04.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import L from 'leaflet'
import { FakeClock } from '@rocks/core/ports'
import { pinVariant } from '@rocks/core/icons'
import { t } from '@rocks/core/text'
import { BaseLayerManager } from '~/lib/map/baseLayers/manager'
import type { BaseLayer } from '~/lib/map/baseLayers/BaseLayer'
import { MapController } from '~/lib/map/MapController'
import type { ClusterPort, MapEvents } from '~/lib/map/MapController'
import { pinHtml } from '~/lib/map/pinLook'
import { LAYERS } from '~/lib/list/fixtures'
import { ownPins } from '~/lib/places/pins'
import { CID, myRow } from '~/lib/places/testkit'

const els: HTMLElement[] = []
afterEach(() => {
  for (const e of els.splice(0)) e.remove()
})

class Stub implements BaseLayer {
  constructor(readonly id: BaseLayer['id']) {}
  setFollowing(): void {}
  async attach(): Promise<void> {}
  detach(): void {}
  status(): 'off' {
    return 'off'
  }
  attribution() {
    return []
  }
}
const client: ClusterPort = {
  filter: async () => ({ passing: 0, ms: 0 }),
  clusters: () => new Promise(() => undefined),
  expand: async () => null,
  dispose: () => undefined,
}
function mountMap(selected: string[]) {
  const events: MapEvents = {
    move: () => undefined, select: () => undefined, choose: () => undefined, emptyTap: () => undefined, shown: () => undefined,
    busy: () => undefined, follow: () => undefined, base: () => undefined, selectOwn: (id) => selected.push(id),
  }
  const c = new MapController({
    clock: new FakeClock(), delays: { mapMoveDebounceMs: 60, mapFilterDebounceMs: 150, mapBusyAfterMs: 400, viewSaveDebounceMs: 1000 }, client,
    bases: new BaseLayerManager({ overview: new Stub('overview'), osm: new Stub('osm'), plain: new Stub('plain'), log: () => undefined, onChange: () => undefined }),
    labels: null, saveView: () => undefined, log: () => undefined, reducedMotion: () => true, events,
  })
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientWidth', { value: 400 })
  Object.defineProperty(el, 'clientHeight', { value: 700 })
  document.body.appendChild(el)
  els.push(el)
  const map = c.mount(el, { lat: 54.03, lon: -2.505, zoom: 15 })
  return { c, el, map }
}

/** One row in each state a person can see, all in the fixture layer "wells" unless said. */
const ROWS = [
  myRow({ clientId: CID.a, state: 'queued', serverState: null, attempts: 0, name: 'Waiting one' }),
  myRow({ clientId: CID.b, state: 'sent', serverState: 'pending', name: 'Checking one', layer: null }),
  myRow({ clientId: CID.c, state: 'sent', serverState: 'accepted', name: 'Accepted one' }),
  myRow({ clientId: CID.d, state: 'sent', serverState: 'rejected', reason: 'private', name: 'Refused one' }),
  myRow({ clientId: CID.e, state: 'sent', serverState: 'accepted', onMap: 1, name: 'On the map' }),
]

describe('the square pin of one\'s own place (CT-PLACE-04)', () => {
  it('CT-PLACE-04 each state has its own look: waiting and being checked ringed, accepted plain, refused faded; one in the data is not drawn [REQ-23]', () => {
    const pins = ownPins(ROWS, LAYERS, null)
    expect(pins.map((p) => [p.clientId, /data-look="(\w+)"/.exec(p.html)?.[1]])).toEqual([
      [CID.a, 'waiting'],
      [CID.b, 'waiting'],
      [CID.c, 'accepted'],
      [CID.d, 'faded'],
    ])
    expect(pins.map((p) => [p.lat, p.lon])).toEqual(pins.map(() => [54.03, -2.505]))
    // a failed one is faded too, and one being removed is gone at once
    const more = ownPins([myRow({ state: 'failed', lastError: '{"code":"place_exists"}' }), myRow({ clientId: CID.b, state: 'removing' })], LAYERS, null)
    expect(more.map((p) => /data-look="(\w+)"/.exec(p.html)?.[1])).toEqual(['faded'])
  })

  it('CT-PLACE-04 the square differs from every public pin: its own classes, no badge, no circle; "I am not sure" draws the question mark [REQ-23]', () => {
    const pins = ownPins(ROWS, LAYERS, null)
    for (const p of pins) {
      const span = new DOMParser().parseFromString(p.html, 'text/html').body.firstElementChild!
      expect(span.classList.contains('pin')).toBe(true)
      expect(span.classList.contains('own')).toBe(true)
      for (const badge of ['visited', 'wanted', 'gone', 'limited', 'multi']) expect(span.classList.contains(badge)).toBe(false)
    }
    const publicPin = pinHtml({ idx: 1, colour: '#123456', ink: '#ffffff', icon: 'well' }, pinVariant({ access: 0, visited: true, wanted: true }), false)
    expect(publicPin).not.toContain(' own')
    expect(pins[1]!.html).toContain('--c:var(--muted)')
    expect(pins[1]!.html).toContain('<path d="M12 19h.01"/>')
    const css = readFileSync(path.resolve(process.cwd(), 'app/components/map/map.css'), 'utf8')
    expect(css).toMatch(/\.ir-marker \.pin\.own \{[^}]*border-radius: 5px/)
    expect(css).toMatch(/\.ir-marker \.pin\.own-waiting \{[^}]*outline: 2px dashed var\(--ink\)/)
    expect(css).toMatch(/\.ir-marker \.pin\.own-faded \{[^}]*opacity: 0\.45/)
    expect(css).toMatch(/\.ir-marker \.pin\.own::before, \.ir-marker \.pin\.own::after \{[^}]*content: none/)
  })

  it('CT-PLACE-04 each is named with its state; the one whose card is open is drawn selected [REQ-23]', () => {
    const pins = ownPins(ROWS, LAYERS, CID.d)
    expect(pins[0]!.label).toBe(t('place_mine.pin_label', { name: 'Waiting one', state: t('place_mine.state.waiting') }))
    expect(pins[3]!.label).toBe(t('place_mine.pin_label', { name: 'Refused one', state: t('place_mine.state.rejected', { reason: t('place_mine.reason.private') }) }))
    expect(pins[3]!.html).toContain('selected')
    expect(pins[0]!.html).not.toContain('selected')
  })

  it('CT-PLACE-04 the squares are on a pane of their own at 640, above the public pins and below the position, focusable, and a tap selects one [REQ-23]', () => {
    const selected: string[] = []
    const { c, el } = mountMap(selected)
    const z = (name: string) => Number((el.querySelector(`.leaflet-${name}-pane`) as HTMLElement).style.zIndex)
    expect(z('ir-pins-own')).toBe(640)
    expect(z('ir-pins-dom')).toBeLessThan(640)
    expect(z('ir-position')).toBeGreaterThan(640)
    c.setOwnPins(ownPins(ROWS, LAYERS, null))
    const markers = [...el.querySelectorAll('.leaflet-ir-pins-own-pane .ir-marker')] as HTMLElement[]
    expect(markers).toHaveLength(4)
    expect(markers[0]!.getAttribute('role')).toBe('button')
    expect(markers[0]!.getAttribute('aria-label')).toBe(t('place_mine.pin_label', { name: 'Waiting one', state: t('place_mine.state.waiting') }))
    expect(markers[0]!.tabIndex).toBe(0)
    markers[2]!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(selected).toEqual([CID.c])
    c.setOwnPins([])
    expect(el.querySelectorAll('.leaflet-ir-pins-own-pane .ir-marker')).toHaveLength(0)
    expect(L).toBeDefined()
  })
})
