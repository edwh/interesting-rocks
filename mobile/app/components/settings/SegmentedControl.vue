<script setup lang="ts" generic="V extends string">
// A choice of two or three, drawn as joined buttons (ux.md S-20). For readers it is a native radio group with a
// fieldset and legend (ux.md section B), so arrow keys move between the choices.
import { useId } from 'vue'

defineProps<{ legend: string; options: readonly { value: V; label: string }[]; modelValue: V; testid?: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: V] }>()
const name = `seg-${useId()}`
</script>

<template>
  <fieldset class="seg" :data-testid="testid">
    <legend class="seg-legend">{{ legend }}</legend>
    <div class="seg-options">
      <label v-for="o in options" :key="o.value" class="seg-option" :class="{ 'seg-on': o.value === modelValue }">
        <input
          class="seg-input"
          type="radio"
          :name="name"
          :value="o.value"
          :checked="o.value === modelValue"
          @change="emit('update:modelValue', o.value)"
        >
        <span>{{ o.label }}</span>
      </label>
    </div>
  </fieldset>
</template>

<style scoped>
.seg { border: 0; margin: 0 0 var(--s-4); padding: 0; min-width: 0; }
.seg-legend { padding: 0; margin-bottom: var(--s-2); font-size: var(--fs-label); line-height: var(--lh-label); color: var(--muted); }
.seg-options { display: flex; flex-wrap: wrap; border: 1px solid var(--edge); border-radius: var(--r-ctl); overflow: hidden; }
.seg-option {
  position: relative; flex: 1 1 auto; display: flex; align-items: center; justify-content: center; min-height: var(--target);
  padding: var(--s-1) var(--s-3); font-size: var(--fs-body); line-height: var(--lh-body); text-align: center; cursor: pointer;
  background: var(--panel); color: var(--ink);
}
.seg-option + .seg-option { border-left: 1px solid var(--edge); }
.seg-on { background: var(--ink); color: var(--panel); }
.seg-input { position: absolute; inset: 0; opacity: 0; margin: 0; cursor: pointer; }
.seg-option:has(.seg-input:focus-visible) { outline: var(--focus-ring) solid var(--sand); outline-offset: calc(-1 * var(--focus-ring)); }
</style>
