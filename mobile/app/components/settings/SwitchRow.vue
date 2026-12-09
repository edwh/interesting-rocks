<script setup lang="ts">
// A setting that is on or off, with its hint under it (ux.md S-20). A switch for readers (role=switch, aria-checked);
// the drawing is the same pill as the Filters sheet's.
import { useId } from 'vue'
import SwitchPill from '~/components/filters/SwitchPill.vue'

defineProps<{ label: string; hint?: string; on: boolean; testid?: string }>()
const emit = defineEmits<{ toggle: [on: boolean] }>()
const hintId = `switch-hint-${useId()}`
</script>

<template>
  <div class="switch-row">
    <button
      type="button"
      role="switch"
      class="switch-button"
      :aria-checked="on"
      :aria-describedby="hint ? hintId : undefined"
      :data-testid="testid"
      @click="emit('toggle', !on)"
    >
      <span class="switch-label">{{ label }}</span><SwitchPill :on="on" />
    </button>
    <p v-if="hint" :id="hintId" class="switch-hint">{{ hint }}</p>
  </div>
</template>

<style scoped>
.switch-row { margin-bottom: var(--s-3); }
.switch-button {
  display: flex; align-items: center; justify-content: space-between; gap: var(--s-6); width: 100%; min-height: var(--target);
  padding: 0; border: 0; background: transparent; color: var(--ink); font: inherit; font-size: var(--fs-body); text-align: left;
}
.switch-hint { margin: 0; color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
</style>
