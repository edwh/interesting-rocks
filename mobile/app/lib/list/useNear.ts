// "Places near" for the page (ux.md S-06): the typed text, the places offered while typing, the explicit lookup, the
// start point chosen and its distance. It turns the FromBar's events into filters-store calls and map moves. Nothing
// is sent while typing; the lookup goes out only when asked for (D-UX-25).
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { outsideMapArea } from '~/lib/map/rules'
import type { LatLon } from '@rocks/core/geo'
import type { GeoHit } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import type { LocalPlace } from '~/components/near/suggest'
import type { LookupRequest, StartPoint } from '~/components/near/FromBar.vue'
import { useServices } from '~/composables/useServices'
import { useFiltersStore } from '~/stores/filters'
import { useBrowseStore } from './browse'
import { findLocalPlaces, LookupFlow } from './lookup'
import type { LookupState } from './lookup'
import { moveForNear } from './view'
import type { ViewMove } from './view'

export interface NearDeps {
  /** Makes sure the phone's position is being read, asking first if it must (the explainer), and says whether it is. */
  ensureLocation: () => Promise<boolean>
  onMove: (m: ViewMove) => void
  /**
   * Ends following the person. A start point other than My location must leave the map on it: while the map follows,
   * the next fix would bring it back to the person and the circle would be off screen.
   */
  stopFollowing: () => void
  /** The person is outside the map's area (ux.md S-04): the note `loc.far`, and the whole country shown. */
  farAway: () => void
}

const isFar = (p: LatLon | null): boolean => p !== null && outsideMapArea(p[0], p[1])

export function useNear(d: NearDeps) {
  const { geocoder, log } = useServices()
  const browse = useBrowseStore()
  const filters = useFiltersStore()

  const text = ref('')
  const local = shallowRef<LocalPlace[]>([])
  const lookupState = shallowRef<LookupState>({ hits: null, status: 'idle' })
  let typing = 0

  const flow = new LookupFlow(
    geocoder,
    (s) => {
      lookupState.value = s
    },
    (hit) => pick({ kind: 'hit', label: hit.label, lat: hit.lat, lon: hit.lon }),
  )

  const units = computed(() => browse.source?.units() ?? 'mi')
  const position = computed(() => browse.source?.position() ?? null)
  const online = computed(() => browse.source?.online() ?? false)

  /** The distance card's words: where from, and whether My location has no fix yet. Null when no start point. */
  const near = computed(() => {
    const n = filters.filters.near
    if (n.mode === 'off') return null
    if (n.mode === 'me') return { name: t('near.yours'), waiting: position.value === null }
    return { name: n.placeLabel ?? '', waiting: false }
  })
  const area = computed(() => filters.nearArea(units.value, position.value))

  async function onInput(value: string): Promise<void> {
    flow.typed()
    const mine = ++typing
    const store = browse.source?.places() ?? null
    if (store === null) {
      local.value = []
      return
    }
    try {
      const found = await findLocalPlaces(store, browse.source?.layers() ?? [], value)
      if (mine === typing) local.value = found
    } catch (e) {
      log.warn('near', 'places could not be offered while typing', { error: String(e) })
      if (mine === typing) local.value = []
    }
  }

  function fitCircle(): void {
    if (isFar(position.value)) return
    const a = area.value
    if (a !== null) d.onMove(moveForNear(a.centre, a.radiusM))
  }

  // My location chosen before the position was known, and the position is outside the map's area: the same as choosing
  // it there (S-06).
  watch(
    () => filters.filters.near.mode === 'me' && isFar(position.value),
    (far) => {
      if (!far) return
      filters.clearNear()
      d.farAway()
    },
  )

  function pick(p: StartPoint): void {
    if (p.kind === 'mine') {
      text.value = ''
      if (isFar(position.value)) {
        // A circle round a person the map cannot show would be empty and out of reach: say where the places are instead.
        d.farAway()
      } else {
        filters.setNearMe()
        void d.ensureLocation().then(() => fitCircle())
        fitCircle()
      }
    } else if (p.kind === 'place') {
      const ll: LatLon = [p.lat5 / 100_000, p.lon5 / 100_000]
      text.value = p.label
      filters.setNearPlace({ label: p.label, placeId: p.id, ll })
      d.stopFollowing()
      fitCircle()
    } else {
      text.value = p.label
      filters.setNearPlace({ label: p.label, ll: [p.lat, p.lon] })
      d.stopFollowing()
      fitCircle()
    }
    flow.typed()
    local.value = []
  }

  function onLookup(r: LookupRequest): void {
    void flow.lookup(r.text, r.pickFirst)
  }

  function onClear(): void {
    text.value = ''
    local.value = []
    flow.typed()
    filters.clearNear()
  }

  /** While the slider moves the list follows; the map refits when it is let go (S-06). */
  function onStep(index: number): void {
    filters.setStep(index)
  }
  function onCommit(index: number): void {
    filters.setStep(index)
    fitCircle()
  }

  /** A start point restored from storage shows its name in the field. */
  function showRestored(): void {
    const n = filters.filters.near
    if (n.mode === 'place' && text.value === '') text.value = n.placeLabel ?? ''
  }

  onBeforeUnmount(() => {
    typing++
  })

  const hits = computed<readonly GeoHit[] | null>(() => lookupState.value.hits)
  return { text, local, hits, status: computed(() => lookupState.value.status), near, units, online, onInput, pick, onLookup, onClear, onStep, onCommit, showRestored, fitCircle }
}
