<script setup lang="ts">
// A modal question (ux.md S-24): centred, 320 px wide at most, the safe choice on the left and the destructive one
// on the right in the danger colour; three choices stand one above the other, the main one first and Cancel last.
// Back is cancel; focus starts on the title and returns to what opened it.
import { ref, useId } from 'vue'
import { useModalFocus } from '~/composables/useModalFocus'

withDefaults(
  defineProps<{
    title: string
    body?: string
    confirmLabel: string
    cancelLabel: string
    thirdLabel?: string
    destructive?: boolean
  }>(),
  { body: '', thirdLabel: '', destructive: false },
)
const emit = defineEmits<{ confirm: []; cancel: []; third: [] }>()

const root = ref<HTMLElement | null>(null)
const heading = ref<HTMLElement | null>(null)
const titleId = `dialog-title-${useId()}`
useModalFocus(root, heading, { inertMap: false })
</script>

<template>
  <div class="dialog-host">
    <div class="dialog-scrim" @click="emit('cancel')" />
    <section
      ref="root"
      class="dialog"
      role="alertdialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      data-testid="dialog"
      @keydown.esc.stop="emit('cancel')"
    >
      <h2 :id="titleId" ref="heading" class="dialog-title" tabindex="-1">{{ title }}</h2>
      <p v-if="body" class="dialog-body">{{ body }}</p>
      <!-- Three choices do not fit on one row: they stand one above the other, the main one first and Cancel last, in the
           same order for the eye and for focus. Two stay side by side, Cancel then the main one. -->
      <div v-if="thirdLabel" class="dialog-actions stacked">
        <button
          type="button"
          :class="destructive ? 'btn-danger' : 'btn-quiet btn-strong'"
          data-testid="dialog-confirm"
          @click="emit('confirm')"
        >{{ confirmLabel }}</button>
        <button type="button" class="btn-quiet" data-testid="dialog-third" @click="emit('third')">{{ thirdLabel }}</button>
        <button type="button" class="btn-quiet" data-testid="dialog-cancel" @click="emit('cancel')">{{ cancelLabel }}</button>
      </div>
      <div v-else class="dialog-actions">
        <button type="button" class="btn-quiet" data-testid="dialog-cancel" @click="emit('cancel')">{{ cancelLabel }}</button>
        <button
          type="button"
          :class="destructive ? 'btn-danger' : 'btn-quiet btn-strong'"
          data-testid="dialog-confirm"
          @click="emit('confirm')"
        >{{ confirmLabel }}</button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.dialog-host { position: fixed; inset: 0; z-index: 60; display: flex; align-items: center; justify-content: center; padding: var(--page-pad); }
.dialog-scrim { position: absolute; inset: 0; background: var(--scrim); }
.dialog {
  position: relative; width: 100%; max-width: 320px; box-sizing: border-box;
  background: var(--panel); color: var(--ink); border-radius: var(--r-dialog); box-shadow: var(--shadow-dialog);
  padding: var(--s-8) var(--s-7) var(--s-5);
}
.dialog-title { margin: 0 0 var(--s-3); font-family: var(--serif); font-size: var(--fs-page-title); line-height: var(--lh-page-title); outline: none; }
.dialog-body { margin: 0 0 var(--s-5); font-size: var(--fs-body); line-height: var(--lh-body); }
.dialog-actions { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--s-3); }
.dialog-actions.stacked { flex-direction: column; align-items: flex-end; gap: var(--s-1); }
.dialog-actions.stacked .btn-danger { margin-left: 0; }
.btn-quiet, .btn-danger {
  min-height: var(--target); padding: 0 var(--s-5); border-radius: var(--r-ctl); font: inherit; border: 0; background: transparent;
  color: var(--sand);
}
.btn-strong { font-weight: 600; }
.btn-danger { background: var(--danger); color: var(--on-danger); margin-left: auto; }
</style>
