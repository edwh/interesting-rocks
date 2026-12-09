<script setup lang="ts">
// Pick mode (ux.md S-12 "Corrected position", LAYER.PICK): a fixed cross at the centre of the map, the map moves under it, and
// a bar says how far the cross is from where the map has the place, with Use this position, Use my position and Cancel. A move
// under 5 m or over 50 km is refused here before the layer is asked; anything else goes back to Log a visit (onPicked), which
// asks about a move over 5 km. Log a visit hides itself while this is open; the card sheet does too.
import { computed, onMounted } from 'vue'
import { fmtDistance } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import type { Proposed } from '~/lib/reports/logFlow'
import { proposalCheck } from '~/lib/reports/logModel'
import { useLocationStore } from '~/stores/location'
import { useMapStore } from '~/stores/map'
import { useSettingsStore } from '~/stores/settings'

const props = defineProps<{
  placeId?: string
  layerKey?: string
  name: string
  placePos: readonly [number, number]
  onPicked?: (p: Proposed) => void
}>()
const emit = defineEmits<{ close: [] }>()

const map = useMapStore()
const location = useLocationStore()
const settings = useSettingsStore()

/** Close enough to see a single wall or stone. */
const PICK_ZOOM = 18

onMounted(() => map.flyTo([props.placePos[0], props.placePos[1]], PICK_ZOOM))

const check = computed(() => {
  const c = map.centre
  return c === null ? null : proposalCheck(props.placePos, c)
})
const moved = computed(() => (check.value === null ? '' : t('pick.moved', { distance: fmtDistance(check.value.distanceM, settings.units) })))
const warning = computed(() => {
  const v = check.value?.verdict
  if (v === 'too_small') return t('log.position.too_small')
  if (v === 'too_far') return t('log.position.too_far')
  if (v === 'warn' || v === 'confirm') return t('log.position.far_warn', { distance: fmtDistance(check.value!.distanceM, settings.units) })
  return null
})
const refused = computed(() => check.value === null || check.value.verdict === 'too_small' || check.value.verdict === 'too_far')

function use(): void {
  const c = map.centre
  if (c === null || refused.value) return
  props.onPicked?.({ lat: c[0], lon: c[1], method: 'map' })
  emit('close')
}
function mine(): void {
  const f = location.fix
  if (f !== null) map.flyTo([f.lat, f.lon], PICK_ZOOM)
}
</script>

<template>
  <div class="pick" data-testid="layer-pick">
    <div class="cross" role="img" :aria-label="t('pick.cross')" data-testid="pick-cross">
      <span class="h" /><span class="v" />
    </div>
    <div class="bar" role="region" :aria-label="t('log.position.pick')">
      <p class="text">{{ t('pick.text', { name }) }}</p>
      <p class="moved" role="status" data-testid="pick-moved">{{ moved }}</p>
      <p v-if="warning" class="warn" data-testid="pick-warning">{{ warning }}</p>
      <div class="btns">
        <button type="button" class="btn" data-testid="pick-cancel" @click="emit('close')">{{ t('pick.cancel') }}</button>
        <button type="button" class="btn" data-testid="pick-mine" :disabled="location.fix === null" @click="mine">{{ t('pick.mine') }}</button>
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
.btns { display: flex; flex-wrap: wrap; gap: var(--s-3); margin-top: var(--s-3); }
.btn, .primary { min-height: var(--target); padding: 0 var(--s-5); border-radius: var(--r-ctl); font: inherit; }
.btn { border: 1px solid var(--edge); background: var(--panel); color: var(--ink); }
.primary { flex: 1; border: 0; background: var(--ink); color: var(--panel); font-weight: 600; }
.btn:disabled, .primary:disabled { opacity: 0.55; }
</style>
