<script setup lang="ts">
// A bottom sheet over the map (ux.md D-UX-11, section 1.2). Closing by the close button, a tap on the dimmed map
// above it, a swipe down on its handle and the Back button all raise the same `close` event.
import { onBeforeUnmount, onMounted, ref, useId } from 'vue'
import { t } from '@rocks/core/text'
import { useModalFocus } from '~/composables/useModalFocus'
import { useUiStore } from '~/stores/ui'
import Icon from './Icon.vue'

export type SheetSnap = 'peek' | 'half' | 'full'

const props = withDefaults(defineProps<{ title: string; snap?: SheetSnap; testid?: string }>(), {
  snap: 'half',
  testid: 'sheet',
})
const emit = defineEmits<{ close: []; snap: [state: SheetSnap] }>()

const ui = useUiStore()
const root = ref<HTMLElement | null>(null)
const heading = ref<HTMLElement | null>(null)
const footer = ref<HTMLElement | null>(null)
const titleId = `sheet-title-${useId()}`
useModalFocus(root, heading)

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

// The snackbar sits above this sheet's footer through --bottom-clear (ux.md 1.3).
function measure(): void {
  ui.setBottomClear(footer.value?.offsetHeight ?? 0)
}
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
  <div class="sheet-host" :data-testid="`layer-${testid}`">
    <div class="sheet-scrim" data-testid="sheet-scrim" @click="emit('close')" />
    <section
      ref="root"
      class="sheet"
      :class="`sheet-${snap}`"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      :data-snap="snap"
    >
      <div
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
@media (prefers-reduced-motion: reduce) { .sheet { animation: none; } }
</style>
