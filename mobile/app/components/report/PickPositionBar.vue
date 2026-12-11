<script setup lang="ts">
// Pick mode (ux.md S-12 "Corrected position", LAYER.PICK): a fixed cross at the centre of the map, the map moves under it, and
// a bar says how far the cross is from where the map has the place, with Use this position, Use my position and Cancel. A move
// under 5 m or over 50 km is refused here before the layer is asked; anything else goes back to Log a visit (onPicked), which
// asks about a move over 5 km. Log a visit hides itself while this is open; the card sheet does too. Every layer open under
// this one steps aside meanwhile (useModalFocus): the map is not inert, so it moves under the cross (review 7).
// For a new place (mode 'new', new-places.md section 2 step 4, ux.md S-26): the bar says pick.new_text and nothing about a
// distance; the map starts on a fix of the last two minutes at zoom 17 (or on `start`, the place being changed); with the cross
// outside the map's box it says pick.out_of_area and Use this position is refused; Use my position places it at the phone's
// own position when the fix is 50 m or better (else log.position.rough). Either answer goes to onPlaced.
import { computed, onMounted, ref, watch } from 'vue'
import { fmtDistance } from '@rocks/core/format'
import { inMapBox, proposalPos, type ProposalPos } from '@rocks/core/proposals'
import { t } from '@rocks/core/text'
import { useServices } from '~/composables/useServices'
import type { Proposed } from '~/lib/reports/logFlow'
import { proposalCheck } from '~/lib/reports/logModel'
import { useLocationStore } from '~/stores/location'
import { useMapStore } from '~/stores/map'
import { useSettingsStore } from '~/stores/settings'

const props = defineProps<{
  placeId?: string
  layerKey?: string
  name?: string
  placePos?: readonly [number, number]
  onPicked?: (p: Proposed) => void
  /** 'new': placing a new place (Add a place) rather than correcting where a place is. */
  mode?: 'correct' | 'new'
  /** For a new place: where the map starts (the place being changed), else the latest fix. */
  start?: readonly [number, number]
  onPlaced?: (p: ProposalPos) => void
}>()
const emit = defineEmits<{ close: [] }>()

const map = useMapStore()
const location = useLocationStore()
const settings = useSettingsStore()
const { clock } = useServices()

/** Close enough to see a single wall or stone. */
const PICK_ZOOM = 18
/** A new place: the map starts here on the person's last fix (new-places.md 2.4). */
const NEW_ZOOM = 17
/** A fix at most this old counts as where the person is now. */
const RECENT_FIX_MS = 120_000

const isNew = computed(() => props.mode === 'new')
/** Use my position was refused: the words why (new place only). */
const mineRefused = ref<string | null>(null)
// once the cross is moved, the refusal of the phone's position is old news
watch(() => map.centre, () => (mineRefused.value = null))

// For people who do not see the screen (ux.md section B, review 7): the layer that opened pick mode has stepped aside, so
// focus goes to the bar's words, which say what to do; the map before it and the buttons after it are reachable by Tab
// and by a screen reader's swipes. When pick mode closes, the layer that stepped aside gives focus back to the control that
// opened it (useModalFocus).
const textEl = ref<HTMLElement | null>(null)
onMounted(() => textEl.value?.focus())

onMounted(() => {
  if (!isNew.value) {
    if (props.placePos) map.flyTo([props.placePos[0], props.placePos[1]], PICK_ZOOM)
    return
  }
  const f = location.fix
  if (props.start) map.flyTo([props.start[0], props.start[1]], NEW_ZOOM)
  else if (f !== null && clock.now() - f.atMs <= RECENT_FIX_MS) map.flyTo([f.lat, f.lon], NEW_ZOOM)
})

const check = computed(() => {
  const c = map.centre
  return c === null || isNew.value || !props.placePos ? null : proposalCheck(props.placePos, c)
})
// Under 5 m the spot counts as the same as the current pin (proposalCheck), and the warning says so: a distance line
// beside it would read "10 yd" (the formatter's least), contradicting it (release check of 0.7.2), so there is none.
const moved = computed(() =>
  check.value === null || check.value.verdict === 'too_small' ? '' : t('pick.moved', { distance: fmtDistance(check.value.distanceM, settings.units) }),
)
const outside = computed(() => {
  const c = map.centre
  return isNew.value && c !== null && !inMapBox(c[0], c[1])
})
const warning = computed(() => {
  if (isNew.value) return outside.value ? t('pick.out_of_area') : mineRefused.value
  const v = check.value?.verdict
  if (v === 'too_small') return t('log.position.too_small')
  if (v === 'too_far') return t('log.position.too_far')
  if (v === 'warn' || v === 'confirm') return t('log.position.far_warn', { distance: fmtDistance(check.value!.distanceM, settings.units) })
  return null
})
const refused = computed(() =>
  isNew.value ? map.centre === null || outside.value : check.value === null || check.value.verdict === 'too_small' || check.value.verdict === 'too_far',
)
const text = computed(() => (isNew.value ? t('pick.new_text') : t('pick.text', { name: props.name ?? '' })))
const mineLabel = computed(() => {
  const f = location.fix
  return isNew.value && f !== null ? t('log.position.use_mine', { n: Math.ceil(f.accuracyM) }) : t('pick.mine')
})

function use(): void {
  const c = map.centre
  if (c === null || refused.value) return
  if (isNew.value) {
    const r = proposalPos({ method: 'map', lat: c[0], lon: c[1] })
    if (!r.ok) return
    props.onPlaced?.(r.pos)
  } else {
    props.onPicked?.({ lat: c[0], lon: c[1], method: 'map' })
  }
  emit('close')
}
function mine(): void {
  const f = location.fix
  if (f === null) return
  if (!isNew.value) {
    map.flyTo([f.lat, f.lon], PICK_ZOOM)
    return
  }
  const r = proposalPos({ method: 'gps', lat: f.lat, lon: f.lon, accuracyM: f.accuracyM })
  if (!r.ok) {
    mineRefused.value = r.why === 'rough' ? t('log.position.rough', { n: Math.ceil(f.accuracyM) }) : t('pick.out_of_area')
    return
  }
  props.onPlaced?.(r.pos)
  emit('close')
}
</script>

<template>
  <div class="pick" data-testid="layer-pick" :data-mode="isNew ? 'new' : 'correct'">
    <div class="cross" role="img" :aria-label="t('pick.cross')" data-testid="pick-cross">
      <span class="h" /><span class="v" />
    </div>
    <div class="bar" role="region" :aria-label="t('log.position.pick')">
      <p ref="textEl" class="text" tabindex="-1" data-testid="pick-text">{{ text }}</p>
      <p v-if="moved" class="moved" role="status" data-testid="pick-moved">{{ moved }}</p>
      <p v-if="warning" class="warn" role="status" data-testid="pick-warning">{{ warning }}</p>
      <div class="btns">
        <button type="button" class="btn" data-testid="pick-cancel" @click="emit('close')">{{ t('pick.cancel') }}</button>
        <button type="button" class="btn" data-testid="pick-mine" :disabled="location.fix === null" @click="mine">{{ mineLabel }}</button>
        <button type="button" class="primary" data-testid="pick-use" :disabled="refused" @click="use">{{ t('pick.use') }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pick { position: fixed; inset: 0; z-index: 45; pointer-events: none; }
.cross { position: absolute; left: 50%; top: 50%; width: 44px; height: 44px; transform: translate(-50%, -50%); }
.cross .h, .cross .v { position: absolute; background: var(--ink); box-shadow: 0 0 0 1px var(--panel); }
.cross .h { left: 0; right: 0; top: 50%; height: 2px; transform: translateY(-50%); }
.cross .v { top: 0; bottom: 0; left: 50%; width: 2px; transform: translateX(-50%); }
.bar {
  position: absolute; left: 0; right: 0; bottom: 0; pointer-events: auto; background: var(--panel); color: var(--ink);
  padding: var(--s-5) var(--page-pad) calc(var(--s-5) + var(--safe-bottom)); box-shadow: var(--shadow-sheet);
  border-radius: var(--r-sheet) var(--r-sheet) 0 0;
}
/* A wide window (ux.md 1.5): the bar is a column of readable width under the cross, not stretched across the screen. */
.is-wide .bar { left: 50%; right: auto; width: min(100%, 34rem); transform: translateX(-50%); }
.text, .moved, .warn { margin: 0 0 var(--s-2); }
.moved { color: var(--muted); font-size: var(--fs-small); }
.warn { color: var(--limited-text); font-size: var(--fs-small); }
/* Each button's words stay on one line (release check of 0.7.2: "Use this / position" beside "Use my position (±5 m)" at
   360 px): what does not fit beside the others goes to a row of its own, Use this position the last and full width. */
.btns { display: flex; flex-wrap: wrap; gap: var(--s-3); margin-top: var(--s-3); }
.btn, .primary {
  min-height: var(--target); max-width: 100%; padding: 0 var(--s-5); border-radius: var(--r-ctl); font: inherit; white-space: nowrap;
  overflow: hidden; text-overflow: ellipsis;
}
/* None shrinks below its words (a row of its own instead); Use this position takes what is left of its row. Only a label
   wider than the whole bar would be cut, with an ellipsis. */
.btn { flex: none; border: 1px solid var(--edge); background: var(--panel); color: var(--ink); }
.primary { flex: 1 0 auto; border: 0; background: var(--ink); color: var(--panel); font-weight: 600; }
.btn:disabled, .primary:disabled { opacity: 0.55; }
</style>
