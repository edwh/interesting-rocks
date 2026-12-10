<script setup lang="ts">
// The photo viewer (ux.md S-09): a black full-height layer with the photo, pinch and double tap and drag, buttons
// for zoom and for the next and previous photo (nothing needs two fingers), and the credit always at the foot with
// its links. It takes the photos as props; PhotoViewer.vue (the layer) loads them and gives them here.
import { computed, ref, watch } from 'vue'
import { t } from '@rocks/core/text'
import { useServices } from '~/composables/useServices'
import type { CardPhoto } from '~/lib/place/card-model'
import { clampPan, clampZoom, pinchZoom, stepZoom, swipeStep, toggleZoom, ZOOM_MAX, ZOOM_MIN } from '~/lib/place/zoom'
import FullLayer from '~/components/ui/FullLayer.vue'
import Icon from '~/components/ui/Icon.vue'
import CreditLine from './CreditLine.vue'

const props = withDefaults(defineProps<{ photos: CardPhoto[]; index?: number }>(), { index: 0 })
// `report`: "Report this photo" under a person's photo (photos.md section 9), never under the data's own. The slot `foot`
// goes under the credit (one's own photo: its state and Remove, section 7).
const emit = defineEmits<{ close: []; index: [index: number]; report: [photo: CardPhoto] }>()
const { clock } = useServices()

const at = ref(Math.min(Math.max(0, props.index), Math.max(0, props.photos.length - 1)))
const zoom = ref(1)
const pan = ref({ x: 0, y: 0 })
const stage = ref<HTMLElement | null>(null)

const current = computed(() => props.photos[at.value])
const many = computed(() => props.photos.length > 1)
const title = computed(() => t('viewer.count', { i: at.value + 1, n: props.photos.length }))
const style = computed(() => ({ transform: `translate(${pan.value.x}px, ${pan.value.y}px) scale(${zoom.value})` }))

function box(): { w: number; h: number } {
  const r = stage.value?.getBoundingClientRect()
  return { w: r?.width || 0, h: r?.height || 0 }
}
function setZoom(z: number): void {
  zoom.value = clampZoom(z)
  pan.value = clampPan(pan.value, zoom.value, box())
}
function go(step: number): void {
  const n = props.photos.length
  if (n === 0) return
  at.value = (at.value + step + n) % n
  emit('index', at.value)
}
// A photo taken out of the list (reported on this phone) leaves the viewer on the next one.
watch(
  () => props.photos.length,
  (n) => {
    if (at.value > n - 1) at.value = Math.max(0, n - 1)
  },
)
// A new photo starts at 1 times, centred.
watch(at, () => {
  zoom.value = 1
  pan.value = { x: 0, y: 0 }
})

// ---- fingers: one drags (zoomed) or swipes (at 1 times); two pinch; two quick taps toggle 2 times -------------
const down = new Map<number, { x: number; y: number }>()
let start = { x: 0, y: 0, panX: 0, panY: 0 }
let pinch: { dist: number; zoom: number } | null = null
let lastTap = { at: -1e9, x: 0, y: 0 }
const DOUBLE_TAP_MS = 300
const TAP_SLOP_PX = 30

const spread = (): number => {
  const [a, b] = [...down.values()]
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
}

function onDown(e: PointerEvent): void {
  down.set(e.pointerId, { x: e.clientX, y: e.clientY })
  if (down.size === 2) pinch = { dist: spread(), zoom: zoom.value }
  else start = { x: e.clientX, y: e.clientY, panX: pan.value.x, panY: pan.value.y }
}
function onMove(e: PointerEvent): void {
  if (!down.has(e.pointerId)) return
  down.set(e.pointerId, { x: e.clientX, y: e.clientY })
  if (pinch && down.size >= 2) {
    setZoom(pinchZoom(pinch.zoom, pinch.dist, spread()))
  } else if (zoom.value > 1 && down.size === 1) {
    pan.value = clampPan({ x: start.panX + e.clientX - start.x, y: start.panY + e.clientY - start.y }, zoom.value, box())
  }
}
function onUp(e: PointerEvent): void {
  if (!down.has(e.pointerId)) return
  const wasPinch = pinch !== null
  down.delete(e.pointerId)
  if (down.size < 2) pinch = null
  if (wasPinch) return
  const dx = e.clientX - start.x
  const dy = e.clientY - start.y
  if (Math.hypot(dx, dy) <= TAP_SLOP_PX) {
    const now = clock.now()
    if (now - lastTap.at <= DOUBLE_TAP_MS && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) <= TAP_SLOP_PX) {
      setZoom(toggleZoom(zoom.value))
      lastTap = { at: -1e9, x: 0, y: 0 }
    } else lastTap = { at: now, x: e.clientX, y: e.clientY }
    return
  }
  const step = swipeStep(dx, dy, zoom.value)
  if (step !== 0) go(step)
}
function onCancel(e: PointerEvent): void {
  down.delete(e.pointerId)
  if (down.size < 2) pinch = null
}
</script>

<template>
  <FullLayer :title="title" testid="viewer" dark @close="emit('close')">
    <template #actions>
      <button type="button" class="btn close" data-testid="viewer-close" :aria-label="t('viewer.close')" @click="emit('close')">
        <Icon name="close" />
      </button>
    </template>

    <div
      ref="stage"
      class="stage"
      data-testid="viewer-stage"
      @pointerdown="onDown"
      @pointermove="onMove"
      @pointerup="onUp"
      @pointercancel="onCancel"
    >
      <img
        v-if="current?.url"
        :key="at"
        class="photo"
        data-testid="viewer-photo"
        :src="current.fullUrl ?? current.url"
        :alt="current.alt"
        draggable="false"
        :style="style"
      />
      <p v-else class="none" data-testid="viewer-none">{{ t('card.photo_offline') }}</p>
    </div>

    <template #footer>
      <div class="controls" role="group" :aria-label="title">
        <button v-if="many" type="button" class="btn" data-testid="viewer-prev" :aria-label="t('card.photo_prev')" @click="go(-1)">
          <Icon name="back" />
        </button>
        <button type="button" class="btn" data-testid="viewer-zoom-out" :disabled="zoom <= ZOOM_MIN" :aria-label="t('viewer.zoom_out')" @click="setZoom(stepZoom(zoom, -1))">
          <Icon name="minus" />
        </button>
        <button type="button" class="btn" data-testid="viewer-zoom-in" :disabled="zoom >= ZOOM_MAX" :aria-label="t('viewer.zoom_in')" @click="setZoom(stepZoom(zoom, 1))">
          <Icon name="plus" />
        </button>
        <button v-if="many" type="button" class="btn" data-testid="viewer-next" :aria-label="t('card.photo_next')" @click="go(1)">
          <Icon name="back" class="flip" />
        </button>
      </div>
      <CreditLine v-if="current && current.credit.parts.length" class="foot-credit" :credit="current.credit" />
      <div v-if="current?.people" class="report-row">
        <button type="button" class="report" data-testid="viewer-report" @click="emit('report', current)">{{ t('photo_flag.button') }}</button>
      </div>
      <slot name="foot" />
    </template>
  </FullLayer>
</template>

<style scoped>
.stage { position: relative; display: flex; align-items: center; justify-content: center; height: 100%; min-height: 40dvh; overflow: hidden; touch-action: none; }
.photo { max-width: 100%; max-height: 100%; object-fit: contain; transform-origin: center; user-select: none; -webkit-user-drag: none; }
.none { color: var(--on-visited-badge); font-size: var(--fs-small); }
.btn {
  min-width: var(--target); min-height: var(--target); display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid var(--on-visited-badge); border-radius: var(--r-pill); background: transparent; color: var(--on-visited-badge);
}
.btn:disabled { opacity: 0.5; }
.flip { transform: scaleX(-1); }
.controls { display: flex; justify-content: center; gap: var(--s-4); }
.foot-credit.credit { color: var(--on-visited-badge); text-align: center; }
.foot-credit :deep(.ext-link) { color: var(--snack-action); }
.report-row { display: flex; justify-content: center; }
.report {
  min-height: var(--target); padding: 0 var(--s-5); border: 0; background: transparent; color: var(--on-visited-badge);
  text-decoration: underline; font: inherit; font-size: var(--fs-small);
}
</style>
