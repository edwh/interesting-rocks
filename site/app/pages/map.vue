<template>
  <div class="mapview" data-testid="mapview">
    <aside id="mapside" class="mapside" :class="{ open: panelOpen }" aria-label="Layers and search">
      <button type="button" class="btn side-close" @click="panelOpen = false">Close the layers</button>
      <div class="side-in">
        <h1>The map</h1>
        <p class="lede">The best-known places only. The app has all {{ fmt(PLACE_TOTAL) }}.</p>
        <noscript><p class="pointer">The map needs JavaScript. The app does not.</p></noscript>

        <div class="searchrow">
          <label class="visually-hidden" for="q">Search the places on the map</label>
          <input id="q" v-model="query" type="search" placeholder="Search places, artists, writers" autocomplete="off" />
          <ul v-if="results.length" class="results" aria-label="Matching places" data-testid="results">
            <li v-for="r in results" :key="r.id">
              <button type="button" @click="pick(r)">{{ r.name }}<small>{{ layerOf(r).name }}<template v-if="r.place"> · {{ r.place }}</template></small></button>
            </li>
          </ul>
          <p v-else-if="query.trim().length >= 2" class="pointer" role="status">Nothing matches in the layers that are switched on.</p>
        </div>

        <div class="layerhead">
          <span>Layers</span><span class="lsum" data-testid="layersum">{{ shown.size }} of {{ layers.length }} on</span>
          <button type="button" class="linkbtn" :disabled="allOn" @click="setAll(true)">All on</button>
          <button type="button" class="linkbtn" :disabled="!shown.size" @click="setAll(false)">All off</button>
        </div>
        <div class="layers" data-testid="layers">
          <template v-for="g in groups" :key="g.name">
            <div class="famname">{{ g.name }}</div>
            <button v-for="l in g.layers" :key="l.key" type="button" class="layer" :aria-pressed="shown.has(l.key)" :data-layer="l.key" @click="toggle(l)">
              <span class="pin mini" :style="{ '--c': l.color, '--k': l.ink }" aria-hidden="true"><svg viewBox="0 0 12 12" aria-hidden="true" v-html="glyphInner(l.icon)" /></span>
              <span class="ln">{{ l.name }}</span>
              <span class="lc">{{ fmt(tier1Count(l)) }}</span>
              <span class="ls">{{ blurb(l) }}</span>
            </button>
          </template>
        </div>

        <div class="sidecount" aria-live="polite"><span data-testid="count">{{ fmt(total) }} places on the map</span><span v-if="big">Large layers load when switched on.</span></div>
        <p class="pointer" data-testid="pointer-side">The app adds search near a town or postcode, a visited list, a wishlist and GPX files. <a href="/#section-get">Get the app</a>.</p>

        <div class="foot" data-testid="foot">
          Positions come from OS grid references, Wikidata, OpenStreetMap and photo locations; approximate ones are marked.
          Photos are from <a href="https://commons.wikimedia.org/" rel="noopener">Wikimedia Commons</a> and <a href="https://www.geograph.org.uk/" rel="noopener">Geograph</a>, each credited with its licence.
          Place data from <a href="https://www.wikidata.org/" rel="noopener">Wikidata</a> (CC0) and <a href="https://www.openstreetmap.org/copyright" rel="noopener">OpenStreetMap</a> contributors (ODbL). Map &copy; OpenStreetMap contributors.
          <span data-testid="attrib">{{ attribution }}</span>
          <NuxtLink to="/credits/">Every source and licence</NuxtLink>.
        </div>
      </div>
    </aside>

    <div class="mapwrap">
      <!-- On a phone the side panel, and its heading, is hidden until opened: this one stands in for it. -->
      <h1 v-if="!panelOpen" class="visually-hidden phone-h1">The map</h1>
      <div id="map" ref="mapEl" role="region" aria-label="Map of places" :data-shown="total" :data-ready="ready ? 'yes' : 'no'"></div>
      <p class="mapnear" data-testid="pointer-near">To see places near a town or postcode, <a href="/#section-get">use the app</a>.</p>
      <p v-if="status" class="maploading" role="status" data-testid="status">{{ status }}</p>
      <p v-if="missing" class="maploading missing" role="status" data-testid="missing">That place is not on the web map. The app has all {{ fmt(PLACE_TOTAL) }}. <a href="/#section-get">Get the app</a>.</p>
      <button type="button" class="btn layersbtn" aria-controls="mapside" :aria-expanded="panelOpen" @click="panelOpen = true">Layers and search</button>
    </div>

    <dialog ref="dlg" aria-labelledby="m-name" tabindex="-1" :class="{ nophoto: !photo && !geoPhoto }" data-testid="card" @close="onClose" @click="onBackdrop">
      <template v-if="current">
        <div v-if="photo" class="m-photo">
          <img :src="photoSrc(photo)" :alt="`${current.name}: photo by ${photo.artist}`" data-testid="card-photo" />
          <button v-if="current.photos.length > 1" type="button" class="nav prev" aria-label="Previous photo" @click="step(-1)"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg></button>
          <button v-if="current.photos.length > 1" type="button" class="nav next" aria-label="Next photo" @click="step(1)"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg></button>
          <div v-if="current.photos.length > 1" class="m-count">{{ photoIndex + 1 }} / {{ current.photos.length }}</div>
        </div>
        <p v-if="photo" class="credit" data-testid="card-credit">
          Photo: <a v-if="httpsOnly(photo.page)" :href="photo.page" rel="noopener">{{ photo.artist }}</a><template v-else>{{ photo.artist }}</template>, <a v-if="licenceUrl(photo.license)" :href="licenceUrl(photo.license)" rel="noopener">{{ photo.license }}</a><template v-else>{{ photo.license }}</template>, via <a v-if="httpsOnly(photo.page)" :href="photo.page" rel="noopener">{{ viaName(photo) }}</a><template v-else>{{ viaName(photo) }}</template>
        </p>
        <template v-if="!photo && geoPhoto">
          <!-- From Geograph's own server, linked to its photo page, as Geograph asks (lib/map/geograph.ts) -->
          <a class="m-photo geo" :href="geoPhoto.page" target="_blank" rel="noopener" data-testid="card-geograph-photo">
            <img :src="geoPhoto.src" crossorigin="anonymous" style="image-orientation: none" :width="geoPhoto.width" :height="geoPhoto.height" :alt="`${current.name}: photo by ${geoPhoto.artist}`" data-testid="card-photo" />
          </a>
          <p class="credit" data-testid="card-credit">
            Photo: <a :href="geoPhoto.page" target="_blank" rel="noopener">{{ geoPhoto.title || 'untitled' }}</a> by {{ geoPhoto.artist }}, <a :href="GEOGRAPH_LICENCE_URL" rel="noopener">{{ GEOGRAPH_LICENCE }}</a>, via <a :href="geoPhoto.page" target="_blank" rel="noopener">Geograph</a>
          </p>
        </template>
        <div class="m-body">
          <div class="m-eyebrow" :style="{ '--c': layerOf(current).color }" data-testid="card-layer">{{ eyebrow }}</div>
          <h2 id="m-name" data-testid="card-name">{{ current.name }}</h2>
          <p v-if="current.place" class="m-place" data-testid="card-place">{{ current.place }}</p>
          <p v-if="current.about && !geoPhoto?.description" class="m-about">{{ current.about }}</p>
          <p v-if="current.note" class="m-note">{{ current.note }}</p>
          <section v-if="geoPhoto?.description" class="m-geo" aria-labelledby="m-geo-h" data-testid="card-geograph-text">
            <h3 id="m-geo-h">From the photo's description on Geograph</h3>
            <p ref="geoText" :class="{ clamp: !geoOpen }">{{ geoPhoto.description }}</p>
            <button v-if="geoClamped && !geoOpen" type="button" class="linkbtn" data-testid="card-geograph-more" @click="geoOpen = true">Show all</button>
          </section>
          <p v-if="geographPage && !geoPhoto" class="m-link" data-testid="card-geograph"><a :href="geographPage" target="_blank" rel="noopener">See a photo of it on Geograph</a></p>
          <dl class="meta">
            <template v-for="r in rows" :key="r[0]"><dt>{{ r[0] }}</dt><dd :class="{ mono: r[2] }">{{ r[1] }}</dd></template>
            <template v-if="sources.length">
              <dt>Source</dt>
              <dd data-testid="card-source">
                <template v-for="(s, i) in sources" :key="s.label"><template v-if="i">, </template><a v-if="s.href" :href="s.href" rel="noopener">{{ s.n > 1 ? `${s.label} (${s.n})` : s.label }}</a><template v-else>{{ s.n > 1 ? `${s.label} (${s.n})` : s.label }}</template></template>
              </dd>
            </template>
          </dl>
          <SocietyCredit v-if="fromSociety(current.id)" :record="societyId(current.id)" :revised="societyRevised(layerOf(current))" />
          <p v-if="dataCredit" class="m-data">Data: {{ dataCredit }}</p>
          <section class="m-app" aria-labelledby="m-app-h" data-testid="card-app">
            <h3 id="m-app-h">In the app</h3>
            <ul>
              <li>Which way? shows the distance and direction from where you stand.</li>
              <li>Mark as visited, and keep a wishlist.</li>
              <li>A buzz when you walk near it, with its picture.</li>
              <li>It all works with no signal.</li>
            </ul>
            <InstallCalls />
          </section>
        </div>
        <button type="button" class="close" aria-label="Close" @click="dlg?.close()"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" /></svg></button>
      </template>
    </dialog>
  </div>
</template>

<script setup lang="ts">
import 'leaflet/dist/leaflet.css'
import type { Layer } from '~/lib/layers'
import { FAMILIES, PLACE_TOTAL, fmt, tier1, tier1Count } from '~/lib/layers'
import { glyphInner } from '~/lib/glyphs'
import { clusterHtml, clusterSize, pinHtml, pinSize } from '~/lib/map/pins'
import { httpsOnly, licenceUrl, sourceLinks } from '~/lib/map/sources'
import { fromSociety, societyId, societyRevised, withoutSociety } from '~/lib/society'
import { ACCESS, BIG_LAYER } from '~/lib/map/types'
import { GEOGRAPH_LICENCE, GEOGRAPH_LICENCE_URL, GEOGRAPH_PAGE, lookUpGeograph } from '~/lib/map/geograph'
import type { GeographPhoto } from '~/lib/map/geograph'
import type { Photo, Place } from '~/lib/map/types'

definePageMeta({ layout: 'map' })
useHead({
  title: 'The map · Interesting Rocks',
  link: [{ rel: 'canonical', href: 'https://interesting-rocks.org/map/' }],
  bodyAttrs: { class: 'maprun' },
})
useSeoMeta({ description: `A small version of the Interesting Rocks map: the best-known places in Britain. The app has all ${fmt(PLACE_TOTAL)}.` })

const DATA = '/map/data/'
const mapEl = ref<HTMLElement | null>(null)
const dlg = ref<HTMLDialogElement | null>(null)
const layers = ref<Layer[]>([])
const shown = ref(new Set<string>())
const total = ref(0)
const ready = ref(false)
const status = ref('')
const panelOpen = ref(false)
const query = ref('')
const current = ref<Place | null>(null)
const photoIndex = ref(0)

const byKey = new Map<string, Layer>()
const loaded = new Map<string, Place[]>() // layer key -> its tier 1 places
const pending = new Map<string, Promise<Place[]>>()
const layerOf = (p: Place) => byKey.get(p.cat) as Layer

// ---- the list of layers ----
const groups = computed(() => {
  const m = new Map<string, Layer[]>()
  for (const l of layers.value) {
    const g = FAMILIES[l.family ?? ''] ?? 'More'
    if (!m.has(g)) m.set(g, [])
    m.get(g)?.push(l)
  }
  return [...m].map(([name, ls]) => ({ name, layers: ls }))
})
const allOn = computed(() => layers.value.length > 0 && layers.value.every((l) => shown.value.has(l.key)))
const big = computed(() => layers.value.some((l) => tier1Count(l) > BIG_LAYER && !shown.value.has(l.key)))
const blurb = (l: Layer) => (tier1Count(l) > BIG_LAYER && !shown.value.has(l.key) ? `${l.description} A large layer, so it loads when you switch it on.` : l.description)
const attribution = computed(() =>
  layers.value
    .filter((l) => shown.value.has(l.key) && l.attribution)
    .map((l) => `${l.name}: ${l.attribution}`)
    .join(' '),
)

// ---- loading the tier 1 files ----
function loadLayer(l: Layer): Promise<Place[]> {
  const had = loaded.get(l.key)
  if (had) return Promise.resolve(had)
  let p = pending.get(l.key)
  if (!p) {
    p = Promise.all(tier1(l).map((f) => fetch(DATA + f.file.replace(/^data\//, '')).then((r) => (r.ok ? (r.json() as Promise<Place[]>) : Promise.reject(new Error(String(r.status)))))))
      .then((parts) => {
        const places = parts.flat()
        for (const s of places) {
          s.cat = l.key
          s.access = s.access || l.defaultAccess || 'open'
          s.photos = s.photos || []
        }
        loaded.set(l.key, places)
        return places
      })
      .catch(() => {
        pending.delete(l.key)
        return [] as Place[]
      })
    pending.set(l.key, p)
  }
  return p
}

// ---- the map ----
type Leaflet = typeof import('leaflet')
let L: Leaflet
let map: import('leaflet').Map
let group: import('leaflet').LayerGroup
let index: import('supercluster').default<{ p: Place }, Record<string, never>> | null = null
const markers = new WeakMap<Place, import('leaflet').Marker>()

function textEl(text: string): HTMLElement {
  const el = document.createElement('span')
  el.textContent = text
  return el
}

function placeMarker(p: Place) {
  let m = markers.get(p)
  if (!m) {
    const size = pinSize(p)
    m = L.marker(p.ll, { icon: L.divIcon({ className: '', html: pinHtml(p, layerOf(p)), iconSize: [size, size], iconAnchor: [size / 2, size / 2] }), title: p.name, keyboard: true })
      // An element, never the name as a string: Leaflet sets a string tooltip as HTML, and names come from data anyone can
      // edit (one real name is "<dark blue plaque>"; review 3, WS-01).
      .bindTooltip(textEl(p.name), { direction: 'top', offset: [0, -10] })
      .on('click', () => openPlace(p, 14))
    markers.set(p, m)
  }
  return m
}

async function rebuild() {
  const { default: Supercluster } = await import('supercluster')
  const points: GeoJSON.Feature<GeoJSON.Point, { p: Place }>[] = []
  for (const l of layers.value) {
    if (!shown.value.has(l.key)) continue
    for (const p of loaded.get(l.key) ?? []) points.push({ type: 'Feature', properties: { p }, geometry: { type: 'Point', coordinates: [p.ll[1], p.ll[0]] } })
  }
  index = new Supercluster<{ p: Place }, Record<string, never>>({ radius: 80, extent: 512, maxZoom: 13 })
  index.load(points)
  total.value = points.length
  draw()
}

let drawQueued = false
function draw() {
  if (!map || !index) return
  if (drawQueued) return
  drawQueued = true
  requestAnimationFrame(() => {
    drawQueued = false
    if (!map || !index) return
    const b = map.getBounds()
    const bbox: [number, number, number, number] = [Math.max(-180, b.getWest()), Math.max(-85, b.getSouth()), Math.min(180, b.getEast()), Math.min(85, b.getNorth())]
    const items = index.getClusters(bbox, Math.round(map.getZoom()))
    group.clearLayers()
    for (const f of items) {
      const [lng, lat] = f.geometry.coordinates as [number, number]
      const props = f.properties as { cluster?: boolean; point_count?: number; cluster_id?: number; p?: Place }
      if (props.cluster) {
        const n = props.point_count ?? 0
        const size = clusterSize(n)
        const id = props.cluster_id as number
        L.marker([lat, lng], { icon: L.divIcon({ className: '', html: clusterHtml(n), iconSize: [size, size] }), title: `${fmt(n)} places. Zoom in.`, keyboard: true })
          .on('click', () => map.setView([lat, lng], Math.min(index?.getClusterExpansionZoom(id) ?? 14, 17)))
          .addTo(group)
      } else if (props.p) {
        placeMarker(props.p).addTo(group)
      }
    }
  })
}

async function apply() {
  const need = layers.value.filter((l) => shown.value.has(l.key) && !loaded.has(l.key))
  if (need.length) {
    let done = 0
    status.value = `Loading places… 0 of ${need.length}`
    await Promise.all(need.map((l) => loadLayer(l).then(() => { done++; status.value = `Loading places… ${done} of ${need.length}` })))
    status.value = ''
  }
  await rebuild()
}

async function toggle(l: Layer) {
  const next = new Set(shown.value)
  if (next.has(l.key)) next.delete(l.key)
  else next.add(l.key)
  shown.value = next
  await apply()
}
async function setAll(on: boolean) {
  shown.value = new Set(on ? layers.value.map((l) => l.key) : [])
  await apply()
}

// ---- search among the layers that are on ----
const results = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (q.length < 2) return []
  void total.value
  const out: Place[] = []
  for (const l of layers.value) {
    if (!shown.value.has(l.key)) continue
    for (const p of loaded.get(l.key) ?? []) {
      if ([p.name, p.place, p.artist, p.author, p.group, p.kind].some((v) => v && v.toLowerCase().includes(q))) out.push(p)
    }
  }
  return out.sort((a, b) => a.name.length - b.name.length).slice(0, 8)
})
function pick(p: Place) {
  query.value = ''
  panelOpen.value = false
  openPlace(p, 14)
}

// ---- the place card ----
const photo = computed<Photo | null>(() => current.value?.photos[photoIndex.value] ?? null)
const photoSrc = (p: Photo) => (/^https?:/.test(p.src) ? p.src : `/map/${p.src}`)
const viaName = (p: Photo) => {
  try {
    return new URL(p.page).hostname.endsWith('geograph.org.uk') ? 'Geograph' : 'Wikimedia Commons'
  } catch {
    return 'Wikimedia Commons'
  }
}
const eyebrow = computed(() => {
  const s = current.value
  if (!s) return ''
  const layer = layerOf(s)
  const same = (g: string) => [layer.name, layer.name.replace(/s$/, '')].some((n) => n.toLowerCase() === g.toLowerCase())
  return [layer.name, s.group && !same(s.group) && s.group !== s.artist ? s.group : ''].filter(Boolean).join(' · ')
})
const rows = computed<[string, string, boolean?][]>(() => {
  const s = current.value
  if (!s) return []
  const layer = layerOf(s)
  const r: [string, string, boolean?][] = []
  const add = (k: string, v: string | undefined, mono?: boolean) => { if (v) r.push([k, v, mono]) }
  add('Artist', s.artist)
  add('Writer', s.author)
  const type = s.kind || layer.kinds?.[s.grade ?? ''] || ''
  // not when the name already starts with it ("Milestone, A56")
  if (!type || !s.name.toLowerCase().startsWith(type.toLowerCase()) || (s.count ?? 1) > 1) add('Type', type + ((s.count ?? 1) > 1 ? ` (${s.count})` : ''))
  add('Date', s.year)
  add('Access', ACCESS[s.access])
  add('Grid ref', s.grid, true)
  add('Lat, long', s.ll.join(', ') + (s.approx ? ' (approx.)' : ''), true)
  return r
})
// a Society record's number is in the Society's box below, so it is not repeated as a source
const sources = computed(() => {
  const p = current.value
  if (!p) return []
  const all = sourceLinks(p)
  return fromSociety(p.id) ? all.filter((s) => !s.label.startsWith('Milestone Society record')) : all
})
// The layer's credit under a place. A Society record has the Society's own box instead; the layer's other places do not
// come from the Society, so its sentence is left out for them.
const dataCredit = computed(() => {
  if (!current.value) return ''
  if (fromSociety(current.value.id)) return ''
  return withoutSociety(layerOf(current.value).attribution ?? '')
})
// A place's link to a photo page on Geograph (the Milestone Society's records carry one). With a Geograph key set, the
// photo itself is looked up when the card opens and shown from Geograph's server (lib/map/geograph.ts); a place with
// photos of its own keeps them. Without a key, or when the lookup fails, the card keeps the plain link.
const geographPage = computed(() => {
  const u = current.value?.url ?? ''
  return GEOGRAPH_PAGE.test(u) ? u : ''
})
const geographKey = String(useRuntimeConfig().public.geographKey ?? '').trim()
const geoPhoto = ref<GeographPhoto | null>(null)
// the description is cut to 10 lines, with a button to show the rest when it is longer
const geoText = ref<HTMLElement | null>(null)
const geoOpen = ref(false)
const geoClamped = ref(false)
watch(geoPhoto, () => {
  geoOpen.value = false
  geoClamped.value = false
  nextTick(() => { const e = geoText.value; geoClamped.value = !!e && e.scrollHeight > e.clientHeight + 1 })
})
watch(current, (p) => {
  geoPhoto.value = null
  const page = geographPage.value
  if (!p || p.photos.length || !page) return
  lookUpGeograph(page, geographKey).then((g) => { if (current.value === p) geoPhoto.value = g })
})

function step(d: number) {
  const n = current.value?.photos.length ?? 0
  if (n) photoIndex.value = (photoIndex.value + d + n) % n
}
function openPlace(p: Place, zoom?: number) {
  current.value = p
  photoIndex.value = 0
  if (zoom && map) map.setView(p.ll, Math.max(map.getZoom(), zoom))
  nextTick(() => {
    if (dlg.value && !dlg.value.open) { dlg.value.showModal(); dlg.value.focus() }
    if (dlg.value) dlg.value.scrollTop = 0
    if (location.hash !== '#' + p.id) history.replaceState(null, '', '#' + p.id)
  })
}
function onClose() {
  history.replaceState(null, '', location.pathname + location.search)
}
function onBackdrop(e: MouseEvent) {
  if (e.target === dlg.value) dlg.value?.close()
}

// ---- a link to a place: /map/#place-id ----
async function openFromHash() {
  const id = decodeURIComponent(location.hash.slice(1))
  if (!id || (dlg.value?.open && current.value?.id === id)) return
  const find = () => { for (const ps of loaded.values()) { const f = ps.find((x) => x.id === id); if (f) return f } return undefined }
  let s = find()
  if (!s) {
    // look in the other layers, the likeliest first (a record id often says which layer it is in), smallest first
    const order = layers.value
      .filter((l) => !loaded.has(l.key))
      .sort((a, b) => Number(!hits(a, id)) - Number(!hits(b, id)) || tier1Count(a) - tier1Count(b))
    status.value = 'Looking for that place…'
    for (const l of order) {
      await loadLayer(l)
      s = find()
      if (s) break
    }
    status.value = ''
  }
  if (!s) {
    missing.value = id
    return
  }
  missing.value = ''
  if (!shown.value.has(s.cat)) {
    shown.value = new Set([...shown.value, s.cat])
    await rebuild()
  }
  openPlace(s, 14)
}
const hits = (l: Layer, id: string) => Object.keys(l.urls ?? {}).some((k) => id.startsWith(k))
const missing = ref('')

onMounted(async () => {
  L = (await import('leaflet')).default
  const res = await fetch(DATA + 'layers.json')
  const all = ((await res.json()) as Layer[]).filter((l) => l.files.some((f) => f.tier === 1))
  for (const l of all) byKey.set(l.key, l)
  layers.value = all
  shown.value = new Set(all.filter((l) => l.defaultOn && tier1Count(l) <= BIG_LAYER).map((l) => l.key))

  map = L.map(mapEl.value as HTMLElement, { zoomControl: true, worldCopyJump: false })
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map)
  group = L.layerGroup().addTo(map)
  map.fitBounds([[49.8, -8.4], [60.9, 1.9]])
  map.on('moveend', draw)
  addEventListener('hashchange', () => { if (location.hash.length > 1) openFromHash() })
  await apply()
  ready.value = true
  if (location.hash.length > 1) await openFromHash()
})
onBeforeUnmount(() => map?.remove())
</script>
