<script setup lang="ts">
// A bottom sheet over the map (ux.md D-UX-11, section 1.2). Closing by the close button, a tap on the dimmed map
// above it, a swipe down on its handle and the Back button all raise the same `close` event.
//
// On a wide window (ux.md 1.5) the same sheet is drawn in its layer's wide shape, decided by the layout store from
// the layer value it is named by (`testid`): a side panel at the left, the map usable beside it (no scrim, not modal,
// no handle); the menu's drawer at the left (modal, a tap on the map closes it); or a column of readable width in the
// middle (modal). A change of window size redraws it in its new shape with nothing lost.
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { t } from '@rocks/core/text'
import { useModalFocus } from '~/composables/useModalFocus'
import { useLayoutStore } from '~/stores/layout'
import { useUiStore } from '~/stores/ui'
import Icon from './Icon.vue'

export type SheetSnap = 'peek' | 'half' | 'full'

const props = withDefaults(defineProps<{ title: string; snap?: SheetSnap; testid?: string }>(), {
  snap: 'half',
  testid: 'sheet',
})
const emit = defineEmits<{ close: []; snap: [state: SheetSnap] }>()

const ui = useUiStore()
const layout = useLayoutStore()
const root = ref<HTMLElement | null>(null)
const heading = ref<HTMLElement | null>(null)
const footer = ref<HTMLElement | null>(null)
const titleId = `sheet-title-${useId()}`
/** sheet (the phone), side, drawer or column (a wide window). */
const shape = computed(() => layout.shapeOf(props.testid))
const modal = computed(() => shape.value !== 'side')
useModalFocus(root, heading, { modal: () => modal.value })

/** How far a swipe must travel to count, in pixels. */
const SWIPE_PX = 48
let startY: number | null = null
let before = 0
let observer: ResizeObserver | null = null

function down(e: PointerEvent): void {
  startY = e.clientY
}
function up(e: PointerEvent): void {
  if (startY === null) return
  const dy = e.clientY - startY
  startY = null
  if (dy >= SWIPE_PX) {
    if (props.snap === 'full') emit('snap', 'half')
    else emit('close')
  } else if (dy <= -SWIPE_PX && props.snap !== 'full') {
    emit('snap', 'full')
  }
}
function cancel(): void {
  startY = null
}

// The snackbar sits above this sheet's footer through --bottom-clear (ux.md 1.3). Beside the map or in the middle of
// the screen the sheet does not reach the bottom edge under the snackbar, which keeps the place it had before.
function measure(): void {
  ui.setBottomClear(shape.value === 'sheet' ? (footer.value?.offsetHeight ?? 0) : before)
}
watch(shape, () => measure(), { flush: 'post' })
onMounted(() => {
  before = ui.bottomClear
  measure()
  if (footer.value !== null && typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(measure)
    observer.observe(footer.value)
  }
})
onBeforeUnmount(() => {
  observer?.disconnect()
  ui.setBottomClear(before)
})
</script>

<template>
  <div class="sheet-host" :class="`host-${shape}`" :data-testid="`layer-${testid}`" :data-shape="shape">
    <div v-if="modal" class="sheet-scrim" data-testid="sheet-scrim" @click="emit('close')" />
    <section
      ref="root"
      class="sheet"
      :class="shape === 'sheet' ? `sheet-${snap}` : `sheet-${shape}`"
      role="dialog"
      :aria-modal="modal ? 'true' : 'false'"
      :aria-labelledby="titleId"
      :data-snap="snap"
    >
      <div
        v-if="shape === 'sheet'"
        class="sheet-handle"
        data-testid="sheet-handle"
        aria-hidden="true"
        @pointerdown="down"
        @pointerup="up"
        @pointercancel="cancel"
      >
        <span class="sheet-grip" />
      </div>
      <header class="sheet-head">
        <h2 :id="titleId" ref="heading" class="sheet-title" tabindex="-1">{{ title }}</h2>
        <button type="button" class="sheet-close" data-testid="sheet-close" :aria-label="t('common.close')" @click="emit('close')">
          <Icon name="close" />
        </button>
      </header>
      <div class="sheet-body"><slot /></div>
      <footer v-if="$slots.footer" ref="footer" class="sheet-foot"><slot name="footer" /></footer>
    </section>
  </div>
</template>

<style scoped>
.sheet-host { position: fixed; inset: 0; z-index: 30; pointer-events: none; }
.sheet-scrim { position: absolute; inset: 0; background: transparent; pointer-events: auto; }
.sheet {
  position: absolute; left: 0; right: 0; bottom: 0;
  display: flex; flex-direction: column;
  background: var(--panel); color: var(--ink);
  border-radius: var(--r-sheet) var(--r-sheet) 0 0;
  box-shadow: var(--shadow-sheet);
  padding-left: var(--safe-left); padding-right: var(--safe-right);
  pointer-events: auto;
  animation: sheet-up var(--dur-sheet) ease-out;
}
.sheet-peek { max-height: 30dvh; }
.sheet-half { max-height: 62dvh; }
/* The frame ends above the advertisement slot (ux.md S-25): a full sheet is the frame's height, not the screen's. */
.sheet-full { max-height: calc(100dvh - var(--safe-top) - var(--ad-slot-h, 0px)); height: calc(100dvh - var(--safe-top) - var(--ad-slot-h, 0px)); }
.sheet-handle {
  min-height: var(--target); display: flex; align-items: center; justify-content: center;
  touch-action: none; flex: none;
}
.sheet-grip { width: 40px; height: 4px; border-radius: var(--r-pill); background: var(--edge); }
.sheet-head { display: flex; align-items: center; gap: var(--s-3); padding: 0 var(--page-pad); flex: none; }
.sheet-title {
  flex: 1; margin: 0; font-family: var(--serif); font-size: var(--fs-page-title); line-height: var(--lh-page-title);
  outline: none;
}
.sheet-close {
  min-width: var(--target); min-height: var(--target); display: inline-flex; align-items: center; justify-content: center;
  border: 0; background: transparent; color: var(--ink); border-radius: var(--r-ctl);
}
.sheet-body { flex: 1; overflow: auto; padding: var(--s-3) var(--page-pad); overscroll-behavior: contain; }
.sheet-foot {
  flex: none; padding: var(--s-3) var(--page-pad) calc(var(--s-3) + var(--safe-bottom));
  border-top: 1px solid var(--rule); background: var(--panel);
}
.sheet-body:last-child { padding-bottom: calc(var(--s-3) + var(--safe-bottom)); }
@keyframes sheet-up { from { transform: translateY(40px); opacity: 0; } to { transform: none; opacity: 1; } }

/* A wide window (ux.md 1.5). The side panel and the drawer stand at the left from the top of the frame to its bottom
   (above the advertisement slot), their own width inside the left safe area; the frame's --side-w and --drawer-w come
   from core's constants. */
.sheet-side, .sheet-drawer {
  top: 0; right: auto; width: calc(var(--side-w, 384px) + var(--safe-left));
  padding-top: var(--safe-top); padding-right: 0;
  border-radius: 0; border-right: 1px solid var(--rule);
  animation-name: sheet-in;
}
.sheet-drawer { width: calc(var(--drawer-w, 320px) + var(--safe-left)); }
/* The drawer and the column are modal: the map beside them is dimmed a little, so that what can be tapped is clear. */
.host-drawer .sheet-scrim, .host-column .sheet-scrim { background: color-mix(in srgb, var(--scrim) 55%, transparent); animation: scrim-in var(--dur-sheet) ease-out; }
@keyframes scrim-in { from { opacity: 0; } to { opacity: 1; } }
.sheet-side .sheet-head, .sheet-drawer .sheet-head, .sheet-column .sheet-head { padding-top: var(--s-3); }
/* The column: a card of readable width in the middle of the screen, inside every safe area. */
.host-column {
  display: flex; align-items: center; justify-content: center;
  padding: calc(var(--safe-top) + var(--s-8)) calc(var(--safe-right) + var(--page-pad)) calc(var(--safe-bottom) + var(--s-8)) calc(var(--safe-left) + var(--page-pad));
}
.sheet-column {
  position: relative; left: auto; right: auto; bottom: auto;
  width: min(100%, var(--col-card, 34rem)); max-height: 100%;
  padding: 0; border-radius: var(--r-sheet);
}
.sheet-column .sheet-body:last-child { padding-bottom: var(--s-5); }
.sheet-column .sheet-foot { padding-bottom: var(--s-5); border-radius: 0 0 var(--r-sheet) var(--r-sheet); }
@keyframes sheet-in { from { transform: translateX(-24px); opacity: 0; } to { transform: none; opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .sheet { animation: none; } }
</style>
