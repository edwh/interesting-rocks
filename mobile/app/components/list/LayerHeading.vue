<script setup lang="ts">
// A sticky layer heading with its switch (ux.md S-07): "Andy Goldsworthy · 3" and a switch that turns the layer off.
// The "Nearest first" section has no switch. The row of the switch is the 48 px target.
import type { HeadingView } from '~/lib/list/model'
import SwitchPill from '~/components/filters/SwitchPill.vue'

defineProps<{ heading: HeadingView }>()
const emit = defineEmits<{ toggle: [key: string, on: boolean] }>()
</script>

<template>
  <div class="heading" data-testid="layer-heading" role="group" :aria-label="heading.label">
    <h3 class="label">{{ heading.label }}</h3>
    <button
      v-if="heading.on !== null && heading.layerKey" type="button" role="switch" class="switch" :aria-checked="heading.on"
      :aria-label="heading.switchLabel" :data-testid="`layer-switch-${heading.layerKey}`" @click="emit('toggle', heading.layerKey, !heading.on)"
    >
      <SwitchPill :on="heading.on" />
    </button>
  </div>
</template>

<style scoped>
.heading {
  display: flex; align-items: center; gap: var(--s-3); height: 2.75rem; padding: 0 var(--page-pad); box-sizing: border-box;
  background: var(--bg); border-bottom: 1px solid var(--rule); color: var(--ink);
}
.label { flex: 1; margin: 0; font-family: var(--serif); font-size: var(--fs-body); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.switch { flex: none; min-width: var(--target); min-height: var(--target); display: inline-flex; align-items: center; justify-content: flex-end; border: 0; background: transparent; padding: 0; }
</style>
