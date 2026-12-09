<script setup lang="ts">
// Snackbars (ux.md S-24): one at a time, queued, polite to screen readers. 5 seconds, or 12 when there is an
// action. A swipe sideways dismisses early. Time comes from the injected clock, never from setTimeout.
import { onBeforeUnmount, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useServices } from '~/composables/useServices'
import { delays } from '~/lib/testhooks'
import { useUiStore } from '~/stores/ui'

const ui = useUiStore()
const { currentToast, bottomClear } = storeToRefs(ui)
const { clock } = useServices()

let cancelTimer: (() => void) | null = null
function stopTimer(): void {
  cancelTimer?.()
  cancelTimer = null
}

watch(
  currentToast,
  (toast) => {
    stopTimer()
    if (!toast) return
    const d = delays()
    const id = toast.id
    cancelTimer = clock.after(toast.actionLabel ? d.toastActionMs : d.toastMs, () => ui.dismissToast(id))
  },
  { immediate: true },
)

// --bottom-clear: the room the controls or the open sheet's footer take at the bottom (ux.md 1.3).
watch(
  bottomClear,
  (px) => {
    if (typeof document !== 'undefined') document.documentElement.style.setProperty('--bottom-clear', `${px}px`)
  },
  { immediate: true },
)

onBeforeUnmount(stopTimer)

let startX: number | null = null
function down(e: PointerEvent): void {
  startX = e.clientX
}
function up(e: PointerEvent): void {
  if (startX === null || !currentToast.value) return
  const dx = e.clientX - startX
  startX = null
  if (Math.abs(dx) >= 48) ui.dismissToast(currentToast.value.id)
}
function act(): void {
  const toast = currentToast.value
  if (!toast) return
  ui.dismissToast(toast.id)
  toast.onAction?.()
}
</script>

<template>
  <div class="toasts" role="status" aria-live="polite">
    <div
      v-if="currentToast"
      :key="currentToast.id"
      class="toast"
      data-testid="snackbar"
      @pointerdown="down"
      @pointerup="up"
    >
      <span class="toast-text">{{ currentToast.text }}</span>
      <button v-if="currentToast.actionLabel" type="button" class="toast-action" data-testid="snackbar-action" @click="act">
        {{ currentToast.actionLabel }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.toasts {
  /* Over the map beside an open side panel on a wide window (--cover-left, ux.md 1.5; 0 on a phone). */
  position: fixed; left: calc(var(--page-pad) + var(--cover-left, 0px)); right: var(--page-pad); z-index: 50; pointer-events: none;
  bottom: calc(var(--bottom-clear, 0px) + var(--s-6) + var(--safe-bottom));
  display: flex; justify-content: center;
}
.toast {
  pointer-events: auto; display: flex; align-items: center; gap: var(--s-5); max-width: 480px; width: 100%; box-sizing: border-box;
  min-height: var(--target); padding: var(--s-3) var(--s-5);
  background: var(--snack-bg); color: var(--snack-ink); border-radius: var(--r-panel); box-shadow: var(--shadow-float);
  font-size: var(--fs-body); line-height: var(--lh-body-strong); touch-action: pan-y;
}
.toast-text { flex: 1; }
.toast-action {
  min-height: var(--target); min-width: var(--target); border: 0; background: transparent; color: var(--snack-action);
  font: inherit; font-weight: 600; padding: 0 var(--s-3);
}
</style>
