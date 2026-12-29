// The map (architecture.md 9.1): owns the Leaflet map, the base layers, the pin layers and the position layers, asks
// the cluster client for what is in view, switches between DOM markers and a canvas, and turns taps into events.
// MapView.vue is the only Vue file that touches it. The decisions are in rules.ts, hit.ts, position.ts and the
// files they sit beside; this class wires them to Leaflet, so it is thin on rules and is exercised in the browser
// tests as well as in MapController.test.ts.
import L from 'leaflet'
import type { Cancel, Clock, Fix } from '@rocks/core/ports'
import { tn } from '@rocks/core/text'
import { t } from '@rocks/core/text'
import { PIN_HIT_TARGET_PX } from '@rocks/core/icons'
import type { NearArea } from '@rocks/core/filters'
import type { ClusterClient } from './clusterClient'
import { hitTest } from './hit'
import type { HitItem } from './hit'
import type { BaseLayerManager } from './baseLayers/manager'
import type { AttributionItem } from './baseLayers/BaseLayer'
import { LabelCache } from './LabelCache'
import { PinCanvasLayer } from './PinCanvasLayer'
import { PinDomLayer } from './PinDomLayer'
import { OWN_PANE_Z, OwnPinLayer } from './OwnPinLayer'
import type { OwnPin } from './OwnPinLayer'
import { NearLayer, PositionLayer } from './PositionLayer'
import { FOLLOW_ZOOM, Throttled, followStep } from './position'
import type { FollowEvent, FollowMode } from './position'
import { layerLooks } from './pinLook'
import type { LayerLook } from './pinLook'
import { LIGHT_PALETTE, readPalette } from './pinSprites'
import type { Palette } from './pinSprites'
import { itemCount, unpackItems } from './protocol'
import type { MapItem, PinFilter } from './protocol'
import { MAX_PAN_BOUNDS, ViewSaver, outsideMapArea, clusterZoom, drawOrder, liftPan, nextDrawMode, paddedBbox, sidePan, startView, withSelected } from './rules'
import type { DrawMode, SavedView, SelectedPin } from './rules'

export type ClusterPort = Pick<ClusterClient, 'filter' | 'clusters' | 'expand' | 'dispose'>

/** What a move end tells the page: the view in degrees and in integers of 1e-5 degree (the places store's box). */
export interface MapMove {
  centre: [number, number]
  zoom: number
  box: { la0: number; la1: number; lo0: number; lo1: number }
}

export interface MapEvents {
  /** After every move or zoom has finished. */
  move(view: MapMove): void
  /** One place was tapped (or activated from the keyboard). */
  select(row: number): void
  /** Several places lie under the tap: the "Which place?" chooser, nearest to the touch first. */
  choose(rows: number[]): void
  /** One of the person's own places (a square pin) was tapped or activated from the keyboard: its client id. */
  selectOwn?(clientId: string): void
  /** A tap on empty map. */
  emptyTap(): void
  /** What is drawn after each answer: items, places they stand for, and the mode. */
  shown(s: { items: number; places: number; mode: DrawMode; indexed: boolean }): void
  /** True when an answer is taking longer than `mapBusyAfterMs`. */
  busy(on: boolean): void
  /** Follow mode changed by the person (a drag or a zoom by hand). */
  follow(mode: FollowMode): void
  /** The person moved the map (a drag or a zoom by hand), following or not (decision I-26 reads it). */
  handMove?(): void
  /** The base layers changed: what is drawn, and the credit to show. */
  base(s: { overviewOff: boolean; attribution: AttributionItem[] }): void
}

export interface ControllerDeps {
  clock: Clock
  delays: { mapMoveDebounceMs: number; mapFilterDebounceMs: number; mapBusyAfterMs: number; viewSaveDebounceMs: number }
  client: ClusterPort
  bases: BaseLayerManager
  labels: LabelCache | null
  saveView: (v: SavedView) => void
  log: (level: 'info' | 'warn', msg: string) => void
  reducedMotion: () => boolean
  events: MapEvents
  /**
   * How many px at the left of the map a side panel covers on a wide window (ux.md 1.5), 0 when none does (and when
   * not given). Read at the moment of each move, so a panel opened or closed just before counts. A place flown to,
   * fitted or revealed then shows in the middle of the part beside the panel, not under it.
   */
  coverLeft?: () => number
}

/** The pane names: pins below the position layers, the start point's circle below the pins. */
const PANE = { near: 'ir-near', canvas: 'ir-pins-canvas', dom: 'ir-pins-dom', own: 'ir-pins-own', position: 'ir-position' } as const
/** A fly to a point this close to the fix is a move to the person's own position. */
const AT_FIX_M = 50

export class MapController {
  private map: L.Map | null = null
  private canvas: PinCanvasLayer | null = null
  private dom: PinDomLayer | null = null
  private own: OwnPinLayer | null = null
  private ownPins: readonly OwnPin[] = []
  private position: PositionLayer | null = null
  private near: NearLayer | null = null
  private root: HTMLElement | null = null

  private mode: DrawMode | null = null
  /** True once the engine has built an index for a filter, so an empty answer means nothing is there. */
  private indexed = false
  private raw: MapItem[] = []
  private looks: ReadonlyMap<number, LayerLook> = new Map()
  private layerNames: ReadonlyMap<number, string> = new Map()
  private visited: ReadonlySet<number> = new Set()
  private wanted: ReadonlySet<number> = new Set()
  private selected: SelectedPin | null = null
  private palette: Palette = LIGHT_PALETTE

  private followMode: FollowMode = 'off'
  /** The app moved the map to the person's position and the person has not moved it since (decision I-18). */
  private atFix = false
  /** What the base layers were last told about holding tiles back. */
  private tilesHeld = false
  private fix: Fix | null = null
  private heading: number | null = null
  /** True while a move we started is under way, so it is not mistaken for the person's own. */
  private programmatic = false
  private moving = false
  private zoomTarget: number | null = null
  private zoomTargetTimer: Cancel | null = null
  private dotGate: Throttled<Fix> | null = null
  private coneGate: Throttled<{ fix: Fix | null; heading: number | null }> | null = null

  private pendingFilter: PinFilter | null = null
  private filterTimer: Cancel | null = null
  private moveTimer: Cancel | null = null
  private busyTimer: Cancel | null = null
  private busyOn = false
  private replies = 0
  private work = 0
  private idleWaiters: Array<() => void> = []
  private readonly viewSaver: ViewSaver
  private disposed = false

  constructor(private readonly d: ControllerDeps) {
    this.viewSaver = new ViewSaver({ clock: d.clock, delayMs: d.delays.viewSaveDebounceMs, save: d.saveView })
  }

  /** Creates the map in `el` at the start view and puts the base layers and the pin layers on it. */
  mount(el: HTMLElement, saved: SavedView | null): L.Map {
    const animate = !this.d.reducedMotion()
    const map = L.map(el, { zoomControl: false, attributionControl: false, minZoom: 4, maxZoom: 19, zoomAnimation: animate, fadeAnimation: animate, markerZoomAnimation: animate, maxBounds: MAX_PAN_BOUNDS, maxBoundsViscosity: 0.7 })
    this.map = map
    this.root = el
    const pane = (name: string, z: number, noEvents: boolean): void => {
      const p = map.createPane(name)
      p.style.zIndex = String(z)
      if (noEvents) p.style.pointerEvents = 'none'
    }
    pane(PANE.near, 560, true)
    pane(PANE.canvas, 600, true)
    pane(PANE.dom, 601, false)
    pane(PANE.own, OWN_PANE_Z, false)
    pane(PANE.position, 650, true)

    this.palette = readPalette(el)
    this.canvas = new PinCanvasLayer(map, PANE.canvas)
    this.dom = new PinDomLayer(map, PANE.dom, { onActivate: (item, point) => this.activate(item, point) })
    this.own = new OwnPinLayer(map, PANE.own, (clientId) => this.d.events.selectOwn?.(clientId))
    this.own.set(this.ownPins)
    this.position = new PositionLayer(map, PANE.position)
    this.near = new NearLayer(map, PANE.near)
    const clock = this.d.clock
    this.dotGate = new Throttled<Fix>(clock, 1000, (f) => this.position?.setFix(f))
    this.coneGate = new Throttled(clock, 100, (v) => this.position?.setHeading(v.fix, v.heading))

    const start = startView(saved)
    if (start.kind === 'view') map.setView(start.centre, start.zoom, { animate: false })
    else map.fitBounds(start.bounds, { padding: [start.padding, start.padding], animate: false })

    map.on('movestart', () => {
      this.moving = true
    })
    map.on('moveend', () => {
      this.moving = false
      this.onMoveEnd()
    })
    map.on('zoomend', () => {
      this.position?.refreshCircle(this.fix)
      this.continueZoom(map)
      // While the map follows the person a zoom ends with the map on them: a pinch zooms about the fingers, and a
      // position that came while the zoom was being drawn could not move the map (the move was lost with the zoom).
      if (this.followMode === 'centre' && this.fix !== null) this.centreOn(this.fix, false)
    })
    map.on('click', (e: L.LeafletMouseEvent) => this.tap(e.containerPoint))
    map.on('dragstart', () => this.followEvent('drag'))
    map.on('zoomstart', () => {
      if (!this.programmatic) this.followEvent('zoom-by-hand')
    })
    el.setAttribute('role', 'group')
    el.setAttribute('aria-label', t('map.label'))
    void this.d.bases.attach(map).then(() => this.announceBase())
    this.onMoveEnd()
    return map
  }

  // ---- what the page tells the map ---------------------------------------------------------------------------

  /** The layers' colours, glyphs and names, for the pins and their labels. */
  setLayers(rows: ReadonlyArray<{ idx: number; color: string; ink: string; icon: string; name: string }>): void {
    this.looks = layerLooks(rows)
    this.layerNames = new Map(rows.map((r) => [r.idx, r.name]))
    this.canvas?.invalidate()
    this.render()
  }

  /** The person's own places not yet in the public data: square pins on their own pane (new-places.md 2.6). */
  setOwnPins(pins: readonly OwnPin[]): void {
    this.ownPins = pins
    this.own?.set(pins)
  }

  /** Visited and wanted rows: a badge changes without any rebuild of the index. */
  setMarks(visited: ReadonlySet<number>, wanted: ReadonlySet<number>): void {
    this.visited = visited
    this.wanted = wanted
    this.render()
  }

  /** Which places to show. Changes within the debounce are coalesced; only the latest is sent. */
  setFilter(spec: PinFilter): void {
    this.pendingFilter = spec
    if (this.filterTimer !== null) {
      // The earlier wait is replaced by this one: it no longer counts as outstanding work.
      this.filterTimer()
      this.filterTimer = null
      this.end()
    }
    this.begin()
    this.filterTimer = this.d.clock.after(this.d.delays.mapFilterDebounceMs, () => {
      this.filterTimer = null
      const s = this.pendingFilter
      this.pendingFilter = null
      if (s === null) return this.end()
      void this.d.client.filter(s).then((r) => {
        if (r !== null) {
          this.indexed = true
          this.requestNow()
        }
        this.end()
      })
    })
  }

  /** The place whose card is open: drawn larger, on top, even when a filter would hide it. */
  setSelected(sel: SelectedPin | null): void {
    this.selected = sel
    this.render()
  }

  /** The start point of Places near, with its circle, or null for none. */
  setNear(area: NearArea | null): void {
    this.near?.set(area === null ? null : { centre: [area.centre[0], area.centre[1]], radiusM: area.radiusM })
  }

  /** My position and heading. While following, the map re-centres on each fix. */
  setFix(fix: Fix | null, heading: number | null): void {
    this.fix = fix
    this.heading = heading
    if (fix === null) {
      this.dotGate?.cancel()
      this.coneGate?.cancel()
      this.position?.clear()
      return
    }
    this.dotGate?.push(fix)
    this.coneGate?.push({ fix, heading })
    const step = followStep(this.followMode, 'fix')
    if (step.recentre) this.centreOn(fix, false)
  }

  /** Follow mode set from outside (the Locate button). `centre` pans to my position now, at FOLLOW_ZOOM. */
  setFollow(mode: FollowMode): void {
    const step = followStep(this.followMode, mode === 'centre' ? 'locate' : 'stop')
    this.followMode = step.mode
    if (step.mode === 'off') this.atFix = false
    // Before the map moves to the person: the tiles asked for there must already be the coarse ones.
    this.holdTiles()
    if (step.recentre && this.fix !== null) this.centreOn(this.fix, true)
  }

  /** Centres on a point at this zoom or closer, keeping the zoom if it is already closer; or at just this zoom (`exact`). */
  flyTo(point: readonly [number, number], minZoom: number, exact = false): void {
    const map = this.map
    if (map === null) return
    // A move to the person's own position (Locate flies there before it starts following; My location flies there
    // without following) is held to the coarse tiles before it starts (decision I-18), until the person moves the map.
    // A move anywhere else is the person sending the map to look at something: it no longer follows them.
    if (this.fix !== null && L.latLng(point[0], point[1]).distanceTo([this.fix.lat, this.fix.lon]) <= AT_FIX_M) {
      this.atFix = true
      this.holdTiles()
    } else {
      this.leaveFollow()
    }
    this.programmatic = true
    const zoom = exact ? minZoom : Math.max(map.getZoom(), minZoom)
    map.setView(this.besidePanel(point, zoom), zoom, { animate: !this.d.reducedMotion() })
  }

  fit(b: { minLat: number; maxLat: number; minLon: number; maxLon: number }, o: { padding: number; maxZoom?: number }): void {
    const map = this.map
    if (map === null) return
    // Places somewhere else end the following; a fit that holds the person (the circle of Places near me) does not.
    const me = this.fix
    if (me === null || me.lat < b.minLat || me.lat > b.maxLat || me.lon < b.minLon || me.lon > b.maxLon) this.leaveFollow()
    this.programmatic = true
    const cover = this.coverLeft()
    if (cover > 0) {
      // A side panel covers the left of the map (ux.md 1.5): the places are fitted into the part beside it.
      const p = o.padding
      map.fitBounds([[b.minLat, b.minLon], [b.maxLat, b.maxLon]], { paddingTopLeft: [p + cover, p], paddingBottomRight: [p, p], maxZoom: o.maxZoom, animate: !this.d.reducedMotion() })
      return
    }
    map.fitBounds([[b.minLat, b.minLon], [b.maxLat, b.maxLon]], { padding: [o.padding, o.padding], maxZoom: o.maxZoom, animate: !this.d.reducedMotion() })
  }

  /** The px at the left of the map an open side panel covers now (ControllerDeps.coverLeft). */
  private coverLeft(): number {
    return Math.max(0, this.d.coverLeft?.() ?? 0)
  }

  /** The centre that puts `point` in the middle of the part of the map beside the side panel (the point itself when none). */
  private besidePanel(point: readonly [number, number], zoom: number): L.LatLngExpression {
    const map = this.map
    const cover = this.coverLeft()
    if (map === null || cover <= 0) return [point[0], point[1]]
    const at = map.project([point[0], point[1]], zoom)
    return map.unproject(at.subtract([cover / 2, 0]), zoom)
  }

  /**
   * A place card has opened over the lower part of the screen: if the pin of the place is under it, or too near its edge,
   * pan the map so the pin shows in the middle of the part above (D-UX-27). A pin that is already visible does not move
   * the map. Waits for a move that is still running (the list's fly to the row) so it works from where the map ends.
   */
  reveal(point: readonly [number, number]): void {
    const map = this.map
    if (map === null) return
    if (this.moving) {
      map.once('moveend', () => this.reveal(point))
      return
    }
    const size = map.getSize()
    const pin = map.latLngToContainerPoint([point[0], point[1]])
    const cover = this.coverLeft()
    const pan = cover > 0
      ? sidePan({ x: pin.x, y: pin.y }, { x: size.x, y: size.y }, cover)
      : liftPan({ x: pin.x, y: pin.y }, { x: size.x, y: size.y })
    if (pan === null) return
    this.programmatic = true
    map.panBy([pan.dx, pan.dy], { animate: !this.d.reducedMotion() })
  }

  /**
   * A zoom button. Leaflet does nothing with a zoom asked for while a zoom animation runs, and its zoom is the old one
   * until the animation ends, so a second tap would be lost (or ask for the same level again). The level asked for is
   * kept: the next tap starts from it, and the map goes on to it when the animation ends. It is forgotten after a second.
   */
  zoomBy(delta: 1 | -1): void {
    const map = this.map
    if (map === null) return
    const from = this.zoomTarget ?? map.getZoom()
    const next = Math.max(4, Math.min(19, from + delta))
    if (next === from) return
    this.zoomTarget = next
    this.zoomTargetTimer?.()
    this.zoomTargetTimer = this.d.clock.after(1000, () => {
      this.zoomTarget = null
      this.zoomTargetTimer = null
    })
    map.setZoom(next)
  }

  /** The animation ended: go on to the level the last tap asked for, if the map is not there yet. */
  private continueZoom(map: L.Map): void {
    const want = this.zoomTarget
    if (want === null) return
    if (map.getZoom() === want) {
      this.zoomTarget = null
      this.zoomTargetTimer?.()
      this.zoomTargetTimer = null
    } else map.setZoom(want)
  }

  /** The online tiles over the overview, or off. */
  setOsm(wanted: boolean): void {
    void this.d.bases.setOsm(wanted).then(() => this.announceBase())
  }

  /** The theme changed: the drawings take the colours of the tokens again. */
  refreshTheme(): void {
    if (this.root !== null) this.palette = readPalette(this.root)
    this.render()
  }

  /** The container changed size. */
  resized(): void {
    this.map?.invalidateSize()
  }

  /** The app is going to the background: the view is saved now. */
  flush(): void {
    this.viewSaver.flush()
  }

  view(): MapMove | null {
    return this.map === null ? null : this.currentMove(this.map)
  }

  dispose(): void {
    this.disposed = true
    this.viewSaver.flush()
    this.filterTimer?.()
    this.moveTimer?.()
    this.busyTimer?.()
    this.zoomTargetTimer?.()
    this.dotGate?.cancel()
    this.coneGate?.cancel()
    this.canvas?.hide()
    this.dom?.hide()
    this.own?.clear()
    this.position?.clear()
    this.near?.clear()
    this.d.bases.dispose()
    this.d.client.dispose()
    this.map?.remove()
    this.map = null
    for (const w of this.idleWaiters.splice(0)) w()
  }

  // ---- the test seam (window.__IR_TEST__.api.map) ------------------------------------------------------------

  /** Resolves when no request or debounce is outstanding. */
  idle(): Promise<void> {
    if (this.work === 0) return Promise.resolve()
    return new Promise((resolve) => this.idleWaiters.push(resolve))
  }

  testApi(): {
    view(): { lat: number; lon: number; zoom: number }
    drawn(): { mode: DrawMode | null; items: MapItem[] }
    hit(x: number, y: number): unknown
    setView(lat: number, lon: number, zoom: number): Promise<void>
    idle(): Promise<void>
    ownPins(): { clientId: string; lat: number; lon: number; label: string; look: string | null }[]
  } {
    return {
      ownPins: () =>
        (this.own?.pins() ?? []).map((p) => ({ clientId: p.clientId, lat: p.lat, lon: p.lon, label: p.label, look: /data-look="(\w+)"/.exec(p.html)?.[1] ?? null })),
      view: () => {
        const m = this.view()
        return { lat: m?.centre[0] ?? 0, lon: m?.centre[1] ?? 0, zoom: m?.zoom ?? 0 }
      },
      drawn: () => ({ mode: this.mode, items: this.shownItems() }),
      hit: (x, y) => this.hitAt({ x, y }),
      setView: async (lat, lon, zoom) => {
        this.programmatic = true
        this.map?.setView([lat, lon], zoom, { animate: false })
        await this.idle()
      },
      idle: () => this.idle(),
    }
  }

  // ---- inside --------------------------------------------------------------------------------------------------

  private begin(): void {
    this.work++
  }

  private end(): void {
    this.work = Math.max(0, this.work - 1)
    if (this.work === 0) for (const w of this.idleWaiters.splice(0)) w()
  }

  private currentMove(m: L.Map): MapMove {
    const b = m.getBounds()
    const c = m.getCenter()
    return {
      centre: [c.lat, c.lng],
      zoom: m.getZoom(),
      box: {
        la0: Math.round(b.getSouth() * 1e5),
        la1: Math.round(b.getNorth() * 1e5),
        lo0: Math.round(b.getWest() * 1e5),
        lo1: Math.round(b.getEast() * 1e5),
      },
    }
  }

  private onMoveEnd(): void {
    const map = this.map
    if (map === null || this.disposed) return
    this.programmatic = false
    const move = this.currentMove(map)
    this.d.events.move(move)
    this.viewSaver.changed({ lat: move.centre[0], lon: move.centre[1], zoom: move.zoom })
    if (this.moveTimer !== null) {
      this.moveTimer()
      this.moveTimer = null
      this.end()
    }
    this.begin()
    this.moveTimer =this.d.clock.after(this.d.delays.mapMoveDebounceMs, () => {
      this.moveTimer = null
      this.requestNow()
      this.end()
    })
  }

  /** Asks for the clusters of the padded view at the nearest whole zoom; the previous items stay drawn until it answers. */
  private requestNow(): void {
    const map = this.map
    if (map === null || this.disposed) return
    const b = map.getBounds()
    const bbox = paddedBbox({ west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() }, 0.1)
    this.begin()
    this.replies++
    if (this.busyTimer === null && !this.busyOn) {
      this.busyTimer = this.d.clock.after(this.d.delays.mapBusyAfterMs, () => {
        this.busyTimer = null
        this.busyOn = true
        this.d.events.busy(true)
      })
    }
    void this.d.client.clusters(bbox, clusterZoom(map.getZoom())).then((r) => {
      if (r !== null && !this.disposed) this.apply(unpackItems(r.items), itemCount(r.items))
      this.replies--
      if (this.replies === 0) {
        this.busyTimer?.()
        this.busyTimer = null
        if (this.busyOn) {
          this.busyOn = false
          this.d.events.busy(false)
        }
      }
      this.end()
    })
  }

  private apply(items: MapItem[], n: number): void {
    this.raw = items
    this.mode = nextDrawMode(this.mode, n)
    const places = items.reduce((s, i) => s + (i.kind === 'cluster' ? i.count : 1), 0)
    if (this.root !== null) {
      if (this.mode === 'canvas') {
        this.root.setAttribute('role', 'img')
        this.root.setAttribute('aria-label', tn('map.label_count', places))
      } else {
        this.root.setAttribute('role', 'group')
        this.root.setAttribute('aria-label', t('map.label'))
      }
    }
    this.render()
    this.d.events.shown({ items: n, places, mode: this.mode, indexed: this.indexed })
  }

  /** Items as drawn: the reply plus the selected place when the reply does not hold it. */
  private shownItems(): MapItem[] {
    return withSelected(this.raw, this.selected)
  }

  private render(): void {
    if (this.map === null || this.mode === null || this.disposed) return
    const items = this.shownItems()
    const selectedRow = this.selected?.row ?? null
    if (this.mode === 'canvas') {
      this.dom?.hide()
      this.canvas?.show()
      this.canvas?.set(items, { looks: this.looks, visited: this.visited, wanted: this.wanted, selectedRow, palette: this.palette })
      return
    }
    this.canvas?.hide()
    this.dom?.show()
    const labels = this.d.labels
    this.dom?.set(items, {
      looks: this.looks,
      layerNames: this.layerNames,
      visited: this.visited,
      wanted: this.wanted,
      selectedRow,
      nameOf: (row) => labels?.get(row),
    })
    if (labels !== null) {
      const rows = items.flatMap((i) => (i.kind === 'place' ? [i.row] : []))
      void labels.ensure(rows).then((loaded) => {
        if (loaded.length > 0) this.dom?.refreshLabels(loaded)
      })
    }
  }

  /** The items in container pixels in draw order, for hit-testing. */
  private hitItems(): HitItem[] {
    const map = this.map
    if (map === null) return []
    return drawOrder(this.shownItems(), this.selected?.row ?? null).map((i): HitItem => {
      const p = map.latLngToContainerPoint([i.lat, i.lon])
      return i.kind === 'cluster' ? { kind: 'cluster', id: i.id, x: p.x, y: p.y } : { kind: 'place', row: i.row, x: p.x, y: p.y }
    })
  }

  private hitAt(point: { x: number; y: number }) {
    return hitTest(this.hitItems(), point, { radiusPx: PIN_HIT_TARGET_PX / 2, stackPx: 6 })
  }

  private tap(point: L.Point): void {
    const hit = this.hitAt(point)
    if (hit === null) return this.d.events.emptyTap()
    if (hit.kind === 'cluster') return this.expandCluster(hit.clusterId, this.map?.containerPointToLatLng(point) ?? null)
    if (hit.rows.length === 1) return this.d.events.select(hit.rows[0] as number)
    this.d.events.choose(hit.rows)
  }

  /** A marker was activated: by touch it is a tap there; by keyboard it is exactly that item. */
  private activate(item: MapItem, point: L.Point | null): void {
    if (point !== null) return this.tap(point)
    if (item.kind === 'place') return this.d.events.select(item.row)
    this.expandCluster(item.id, L.latLng(item.lat, item.lon))
  }

  private expandCluster(clusterId: number, at: L.LatLng | null): void {
    const map = this.map
    if (map === null) return
    void this.d.client.expand(clusterId).then((z) => {
      if (z === null || this.map === null) return
      this.leaveFollow() // the person has sent the map to look at the cluster
      this.programmatic = true
      const target = at ?? this.map.getCenter()
      this.map.setView(target, Math.min(Math.max(z, this.map.getZoom() + 1), this.map.getMaxZoom()), { animate: !this.d.reducedMotion() })
    })
  }

  private centreOn(fix: Fix, start: boolean): void {
    const map = this.map
    if (map === null) return
    // A position the map cannot show (far from the places, S-04): the map's limit would pull it back to its nearest
    // corner, at every position. It stays where it is; the app says why and shows the whole country (LocateFlow).
    if (outsideMapArea(fix.lat, fix.lon)) return
    this.programmatic = true
    const zoom = start ? FOLLOW_ZOOM : map.getZoom()
    map.setView(this.besidePanel([fix.lat, fix.lon], zoom), zoom, { animate: !this.d.reducedMotion() })
  }

  /**
   * The person has sent the map somewhere other than their own position (a place, a cluster, a set of places): it no
   * longer follows them, or the next position, a second or two later, would pull the map straight back.
   */
  private leaveFollow(): void {
    if (this.followMode === 'off') return
    this.followMode = 'off'
    this.atFix = false
    this.holdTiles()
    this.d.events.follow('off')
  }

  private followEvent(e: FollowEvent): void {
    this.d.events.handMove?.()
    // A drag or a zoom by hand: the map is now where the person put it, so the tiles are no longer held back, unless
    // the map still follows the person (a zoom by hand does not end following): then they stay coarse (I-18).
    if (this.atFix) {
      this.atFix = false
      this.holdTiles()
    }
    if (this.followMode === 'off') return
    const step = followStep(this.followMode, e)
    if (step.mode === this.followMode) return
    this.followMode = step.mode
    this.holdTiles() // every event that reaches here ends the following
    this.d.events.follow(step.mode)
  }

  /** The online tiles are held to the coarse zoom while the map follows the person or the app has centred it on them. */
  private holdTiles(): void {
    const on = this.followMode === 'centre' || this.atFix
    if (on === this.tilesHeld) return
    this.tilesHeld = on
    this.d.bases.setFollowing(on)
  }

  private announceBase(): void {
    const s = this.d.bases.state()
    this.d.events.base({ overviewOff: s.overviewOff, attribution: this.d.bases.attribution() })
  }
}
